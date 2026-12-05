import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { runCapture } from "../../src/core/capture/index.ts";
import { COMMENTS_PATH } from "../../src/core/comments/request.ts";
import { decodeInsightParams } from "../../src/core/insights/request.ts";
import { BROWSE_PATH } from "../../src/core/query/transport.ts";
import { getCheck, recordCheck, sectionOfStep } from "../../src/storage/checks.ts";
import type { Db } from "../../src/storage/db.ts";
import { reparse } from "../../src/storage/ingest.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { app, get } from "../server/setup.ts";
import { memDb } from "../support/helpers.ts";

const noSleep = async () => {};

/** A Studio with no retention curve for `emptyVideo` (its insight tabs answer with nothing) and, optionally, no comments. */
function studioWith(o: { emptyVideo?: string; noComments?: boolean } = {}) {
  const studio = new FakeStudio({ videoCount: 3, days: 20 });
  const transport = new FakeTransport((path, body) => {
    const b = body as { browseId?: string; params?: string };
    if (
      path === BROWSE_PATH &&
      b.browseId?.startsWith("FEanalytics_hub_video_") &&
      b.params &&
      decodeInsightParams(b.params) === o.emptyVideo
    )
      return { status: 200, json: {} };
    if (path === COMMENTS_PATH && o.noComments) return { status: 200, json: {} };
    return studio.handle(path, body);
  });
  return { studio, transport };
}

function capture(db: Db, studio: FakeStudio, transport: FakeTransport, at: string) {
  return runCapture({
    db,
    transport,
    channelId: studio.channelId,
    toolVersion: "test",
    request: { preset: "quick", selection: { maxVideos: 20, videos: ["FakeVid0001", "FakeVid0002", "FakeVid0003"] } },
    delayMs: 0,
    jitterMs: 0,
    sleep: noSleep,
    now: () => new Date(at),
  });
}

describe("capture checks", () => {
  test("a task step names its section", () => {
    assert.equal(sectionOfStep("CHANNEL", "videos:lifetime"), "video_list");
    assert.equal(sectionOfStep("CHANNEL", "videos:daily:2026-11-01..2026-11-30"), "video_daily");
    assert.equal(sectionOfStep("CHANNEL", "daily:2026-11-01..2026-11-30"), "daily");
    assert.equal(sectionOfStep("CHANNEL", "totals:28d"), "totals");
    assert.equal(sectionOfStep("VIDEO", "dim:TRAFFIC_SOURCE_TYPE:lifetime"), "traffic_sources");
    assert.equal(sectionOfStep("VIDEO", "dim:COUNTRY:lifetime"), "breakdowns");
    assert.equal(sectionOfStep("VIDEO", "detail:YT_SEARCH:lifetime"), "traffic_details");
    assert.equal(sectionOfStep("CHANNEL", "comments"), "comments");
    assert.equal(sectionOfStep("VIDEO", "insight:engagement"), "retention");
    assert.equal(sectionOfStep("CHANNEL", "insight:audience"), "channel_cards");
    assert.equal(sectionOfStep("CHANNEL", "something:else"), null);
  });

  test("the engine records ok where Studio had rows and empty where it answered with none", async () => {
    const { studio, transport } = studioWith({ emptyVideo: "FakeVid0002", noComments: true });
    const db = memDb();
    const r = await capture(db, studio, transport, "2026-11-30T12:00:00Z");
    assert.equal(r.status, "done");
    const at = "2026-11-30T12:00:00.000Z";
    assert.deepEqual(getCheck(db, studio.channelId, "FakeVid0001", "retention"), { checkedAt: at, outcome: "ok" });
    assert.deepEqual(getCheck(db, studio.channelId, "FakeVid0002", "retention"), { checkedAt: at, outcome: "empty" });
    assert.deepEqual(getCheck(db, studio.channelId, null, "comments"), { checkedAt: at, outcome: "empty" });
    assert.equal(getCheck(db, studio.channelId, null, "video_list")?.outcome, "ok");
    assert.equal(getCheck(db, studio.channelId, null, "channel_cards")?.outcome, "ok");
    assert.equal(getCheck(db, studio.channelId, null, "audience_grid")?.outcome, "ok");
    assert.equal(getCheck(db, studio.channelId, "FakeVid0001", "traffic_details"), null, "quick reads no details");
  });

  test("the newest check wins, a later capture moves it, and reparse leaves it alone", async () => {
    const db = memDb();
    const empty = studioWith({ emptyVideo: "FakeVid0002" });
    await capture(db, empty.studio, empty.transport, "2026-11-30T12:00:00Z");
    const later = studioWith();
    await capture(db, later.studio, later.transport, "2026-12-01T08:00:00Z");
    assert.deepEqual(getCheck(db, later.studio.channelId, "FakeVid0002", "retention"), {
      checkedAt: "2026-12-01T08:00:00.000Z",
      outcome: "ok",
    });
    const before = db.prepare("SELECT * FROM capture_checks ORDER BY section, video_id").all();
    reparse(db, {});
    assert.deepEqual(db.prepare("SELECT * FROM capture_checks ORDER BY section, video_id").all(), before);
  });

  test("within one run a section that found rows stays ok; a later run may record empty", () => {
    const db = memDb();
    db.exec("INSERT INTO channels (id, added_at) VALUES ('UCFakeChannel00000000001', '2026-11-30T00:00:00Z')");
    db.exec(`INSERT INTO capture_runs (id, channel_id, trigger, preset, status, started_at, tool_version, parser_version)
      VALUES (1, 'UCFakeChannel00000000001', 'api', 'quick', 'done', '2026-11-30T00:00:00Z', 't', 1),
             (2, 'UCFakeChannel00000000001', 'api', 'quick', 'done', '2026-12-01T00:00:00Z', 't', 1)`);
    const base = { channelId: "UCFakeChannel00000000001", videoId: "FakeVid0001", section: "retention" as const };
    recordCheck(db, { ...base, outcome: "ok", checkedAt: "2026-11-30T00:00:01Z", runId: 1 });
    recordCheck(db, { ...base, outcome: "empty", checkedAt: "2026-11-30T00:00:02Z", runId: 1 });
    assert.deepEqual(getCheck(db, base.channelId, base.videoId, "retention"), {
      checkedAt: "2026-11-30T00:00:02Z",
      outcome: "ok",
    });
    recordCheck(db, { ...base, outcome: "empty", checkedAt: "2026-12-01T00:00:01Z", runId: 2 });
    assert.equal(getCheck(db, base.channelId, base.videoId, "retention")?.outcome, "empty");
    assert.equal(getCheck(db, base.channelId, null, "retention"), null, "a channel check is apart from a video's");
  });

  test("the endpoints behind the cards return the check beside their data", async () => {
    const { studio, transport } = studioWith({ emptyVideo: "FakeVid0002", noComments: true });
    const db = memDb();
    await capture(db, studio, transport, "2026-11-30T12:00:00Z");
    const a = app(db);
    const json = async (path: string) => {
      const res = await get(a, path);
      assert.equal(res.status, 200, path);
      return (await res.json()) as Record<string, unknown> & { [k: string]: never };
    };
    const at = "2026-11-30T12:00:00.000Z";
    const retention = await json("/api/videos/FakeVid0002/retention");
    assert.equal(retention.curve, null);
    assert.deepEqual(retention.check, { checkedAt: at, outcome: "empty" });
    assert.deepEqual((await json("/api/videos/FakeVid0001/retention")).check, { checkedAt: at, outcome: "ok" });
    const video = (await json("/api/videos/FakeVid0002")) as unknown as {
      checks: Record<string, { outcome: string } | null>;
    };
    assert.equal(video.checks.retention?.outcome, "empty");
    assert.equal(video.checks.totals?.outcome, "ok");
    assert.equal(video.checks.daily?.outcome, "ok");
    const comments = await json(`/api/channels/${studio.channelId}/comments`);
    assert.equal(comments.capturedAt, null);
    assert.deepEqual(comments.check, { checkedAt: at, outcome: "empty" });
    const audience = (await json(`/api/channels/${studio.channelId}/audience`)) as unknown as {
      checks: Record<string, { outcome: string } | null>;
    };
    assert.equal(audience.checks.grid?.outcome, "ok");
    const traffic = (await json("/api/videos/FakeVid0001/traffic")) as unknown as {
      checks: Record<string, { outcome: string } | null>;
    };
    assert.equal(traffic.checks.details, null, "never asked");
    const history = await json(`/api/channels/${studio.channelId}/history?videos=FakeVid0001`);
    assert.equal((history.check as unknown as { outcome: string }).outcome, "ok");
    assert.ok("check" in (await json(`/api/channels/${studio.channelId}/overview`)));
    assert.ok("checks" in (await json(`/api/channels/${studio.channelId}/traffic`)));
  });

  test("a database never captured answers null checks", async () => {
    const db = memDb();
    db.exec(
      "INSERT INTO channels (id, alias, added_at) VALUES ('UCFakeChannel00000000077', 'none', '2026-11-30T00:00:00Z')",
    );
    const res = await get(app(db), "/api/channels/none/comments");
    assert.equal(((await res.json()) as { check: unknown }).check, null);
  });
});
