import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { DEFAULT_DELAY_MS, DEFAULT_JITTER_MS, DEFAULT_MAX_REQUESTS } from "../../src/core/capture/engine.ts";
import type { CaptureSetup } from "../../src/server/capture-hook.ts";
import { planPresets } from "../../src/server/capture-info.ts";
import type { Db } from "../../src/storage/db.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { memDb } from "../support/helpers.ts";
import { app, demoDb, FakeCapture, get } from "./setup.ts";

let db: Db;
before(async () => {
  db = await demoDb();
});

const SETUP: CaptureSetup = {
  mode: "http",
  session: { savedAt: "2026-11-30T12:00:00.000Z", refreshedAt: null, hasChannel: true, canSign: true },
  maxRequests: 5,
  delayMs: 1000,
  jitterMs: 500,
};

class DescribedCapture extends FakeCapture {
  asked: string[] = [];
  async describe(channelId: string) {
    this.asked.push(channelId);
    return SETUP;
  }
}

// biome-ignore lint/suspicious/noExplicitAny: response bodies are checked field by field
async function body(a: ReturnType<typeof app>, path: string, status = 200): Promise<any> {
  const res = await get(a, path);
  assert.equal(res.status, status, `${path}: ${res.status}`);
  assert.equal(res.headers.get("cache-control"), "no-store");
  return res.json();
}

describe("GET /api/channels/:id/capture", () => {
  test("shape without a capture engine: four presets planned from the database, no setup", async () => {
    const info = await body(app(db), "/api/channels/demo/capture");
    assert.deepEqual(Object.keys(info).sort(), [
      "activeRun",
      "auto",
      "available",
      "dashboard",
      "defaultPreset",
      "login",
      "maxRequests",
      "presets",
      "setup",
    ]);
    assert.equal(info.available, false);
    assert.equal(info.dashboard, false);
    assert.equal(info.login, false);
    assert.equal(info.defaultPreset, "quick");
    assert.equal(info.maxRequests, DEFAULT_MAX_REQUESTS);
    assert.equal(info.setup, null);
    assert.equal(info.auto, null);
    assert.equal(info.activeRun, null);
    assert.deepEqual(
      info.presets.map((p: { name: string }) => p.name),
      ["channel", "quick", "standard", "full"],
    );
    for (const p of info.presets) {
      assert.deepEqual(Object.keys(p).sort(), [
        "backfill",
        "name",
        "requests",
        "seconds",
        "specs",
        "thumbnails",
        "videoListKnown",
        "videos",
      ]);
      assert.ok(Number.isInteger(p.requests) && p.requests > 0, p.name);
      assert.ok(Number.isInteger(p.specs) && p.specs >= 0, p.name);
      assert.ok(Number.isInteger(p.videos) && p.videos >= 0, p.name);
      assert.equal(p.videoListKnown, true, p.name);
      assert.equal(p.seconds.min, Math.ceil((p.requests * DEFAULT_DELAY_MS) / 1000), p.name);
      assert.equal(p.seconds.typical, Math.ceil((p.requests * (DEFAULT_DELAY_MS + DEFAULT_JITTER_MS / 2)) / 1000));
      assert.ok(p.seconds.typical >= p.seconds.min);
    }
    const [channel, quick, standard, full] = info.presets;
    assert.equal(channel.videos, 0, "the channel preset reads no video");
    assert.equal(channel.thumbnails, 0, "nor downloads a thumbnail");
    for (const p of [quick, standard, full])
      assert.equal(p.thumbnails, 1, "only the one the demo could not download, apart from the requests");
    for (const p of [quick, standard, full]) assert.ok(p.videos > 0 && p.videos <= 6, p.name);
    assert.ok(quick.requests <= standard.requests && standard.requests <= full.requests);
    assert.equal(channel.backfill, null, "the channel preset adds no video");
    for (const [p, reason] of [
      [quick, "never_asked"],
      [standard, "no_curve"],
      [full, "no_curve"],
    ] as const)
      if (p.backfill) {
        assert.equal(p.backfill.reason, reason, p.name);
        assert.ok(p.backfill.videos + p.backfill.leftOut > 0, p.name);
      }
  });

  test("the plan counts the videos added for their retention", async () => {
    const fresh = memDb();
    ensureChannel(fresh, { id: "UCFakeChannel00000000001", alias: "fresh" });
    fresh.exec(`INSERT INTO videos (id, channel_id, published_at, first_seen_at, last_seen_at)
      VALUES ('FakeVid0001', 'UCFakeChannel00000000001', '2026-01-01T10:00:00Z', '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z'),
             ('FakeVid0002', 'UCFakeChannel00000000001', '2026-02-01T10:00:00Z', '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z'),
             ('FakeVid0003', 'UCFakeChannel00000000001', '2026-11-29T10:00:00Z', '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z')`);
    const plans = planPresets(fresh, "UCFakeChannel00000000001", { delayMs: 400, jitterMs: 400 }, "2026-11-30");
    const by = Object.fromEntries(plans.map((p) => [p.name, p]));
    assert.equal(by.quick?.videos, 1, "the video of the last 28 days");
    assert.deepEqual(by.quick?.backfill, { reason: "never_asked", videos: 2, leftOut: 0 });
    assert.deepEqual(by.standard?.backfill, { reason: "no_curve", videos: 2, leftOut: 0 });
    assert.equal(by.channel?.backfill, null);
    const tight = planPresets(fresh, "UCFakeChannel00000000001", { delayMs: 400, jitterMs: 400 }, "2026-11-30", 1);
    assert.deepEqual(
      tight.find((p) => p.name === "quick")?.backfill,
      { reason: "never_asked", videos: 0, leftOut: 2 },
      "no room under a cap of 1",
    );
  });

  test("the same answer by channel id, and a 404 for an unknown channel", async () => {
    const a = app(db);
    const byAlias = await body(a, "/api/channels/demo/capture");
    const byId = await body(a, "/api/channels/UCFakeChannel00000000001/capture");
    assert.deepEqual(byId, byAlias);
    assert.equal((await body(a, "/api/channels/nobody/capture", 404)).error, "not_found");
    assert.equal((await get(a, "/api/channels/a%20b/capture")).status, 400);
  });

  test("a hook with describe: its setup is passed through and its pacing and cap are used", async () => {
    const hook = new DescribedCapture();
    const info = await body(app(db, { capture: hook }), "/api/channels/demo/capture");
    assert.deepEqual(hook.asked, ["UCFakeChannel00000000001"]);
    assert.equal(info.available, true);
    assert.equal(info.dashboard, true);
    assert.deepEqual(info.setup, SETUP);
    assert.equal(info.maxRequests, 5);
    for (const p of info.presets) {
      assert.equal(p.seconds.min, Math.ceil(p.requests), p.name);
      assert.equal(p.seconds.typical, Math.ceil((p.requests * 1250) / 1000), p.name);
    }
    assert.ok(
      info.presets.some((p: { requests: number }) => p.requests > 5),
      "a plan over the cap still reports its planned number",
    );
    assert.equal(hook.started.length, 0, "reading the setup starts nothing");
  });

  test("dashboard false when the capture button is off; a hook without describe gives setup null", async () => {
    const info = await body(
      app(db, { capture: new FakeCapture(), dashboardCapture: false }),
      "/api/channels/demo/capture",
    );
    assert.equal(info.available, true);
    assert.equal(info.dashboard, false);
    assert.equal(info.setup, null);
  });

  test("a describe that throws gives setup null instead of an error", async () => {
    const hook = new FakeCapture() as FakeCapture & { describe(id: string): Promise<CaptureSetup | null> };
    hook.describe = async () => {
      throw new Error("boom");
    };
    const info = await body(app(db, { capture: hook }), "/api/channels/demo/capture");
    assert.equal(info.setup, null);
  });

  test("reading it writes nothing", async () => {
    const count = () =>
      db.prepare("SELECT (SELECT count(*) FROM capture_runs) + (SELECT count(*) FROM capture_tasks) AS n").get<{
        n: number;
      }>()?.n;
    const before = count();
    await body(app(db), "/api/channels/demo/capture");
    assert.equal(count(), before);
  });
});

describe("planPresets", () => {
  test("a preset whose plan fails is reported with nulls, not thrown", () => {
    const broken = {
      prepare() {
        throw new Error("no database");
      },
    } as unknown as Db;
    const plans = planPresets(broken, "UCFakeChannel00000000001", { delayMs: 400, jitterMs: 400 }, "2026-11-30");
    assert.equal(plans.length, 4);
    for (const p of plans) {
      assert.equal(p.requests, null);
      assert.equal(p.specs, null);
      assert.equal(p.seconds, null);
      assert.equal(p.thumbnails, null);
    }
  });

  test("without a stored video list the thumbnails are counted at the preset's cap", () => {
    const empty = memDb();
    ensureChannel(empty, { id: "UCFakeChannel00000000001" });
    const plans = planPresets(empty, "UCFakeChannel00000000001", { delayMs: 400, jitterMs: 400 }, "2026-11-30");
    assert.deepEqual(
      plans.map((p) => p.thumbnails),
      [0, 50, 150, 400],
    );
  });
});
