import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  BACKFILL_VIDEOS,
  buildScope,
  type CaptureScope,
  estimateRequests,
  planDryRun,
  planVideoPhase,
  type RetentionState,
  runCapture,
  selectBackfill,
} from "../../src/core/capture/index.ts";
import { INSIGHT_TABS } from "../../src/core/catalog/insights.ts";
import { decodeInsightParams } from "../../src/core/insights/request.ts";
import { BROWSE_PATH } from "../../src/core/query/transport.ts";
import { videoRetentionStates } from "../../src/storage/checks.ts";
import type { Db } from "../../src/storage/db.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { FakeStudio, fakeVideoId } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { app, get } from "../server/setup.ts";
import { memDb } from "../support/helpers.ts";

const TODAY = "2026-11-30";
const NOW = () => new Date("2026-11-30T12:00:00");

/** Video n published n days before 2026-11-01, so a lower number is newer. */
const state = (n: number, extra: Partial<RetentionState> = {}): RetentionState => ({
  id: fakeVideoId(n),
  publishedAt: `2026-${n > 31 ? "09" : "10"}-${String(n > 31 ? 62 - n : 32 - n).padStart(2, "0")}T10:00:00Z`,
  hasCurve: false,
  check: null,
  ...extra,
});
const scope = (preset: CaptureScope["preset"], selection: CaptureScope["selection"] = {}) => ({
  ...buildScope({ preset }, TODAY),
  selection,
});
const ids = (b: ReturnType<typeof selectBackfill>) => b?.videos.map((v) => v.id);

describe("backfill selection", () => {
  const states = Array.from({ length: 16 }, (_, i) => state(i + 1));
  states[1] = state(2, { hasCurve: true, check: { checkedAt: "2026-11-01T00:00:00Z", outcome: "ok" } });
  states[2] = state(3, { hasCurve: true });
  states[3] = state(4, { check: { checkedAt: "2026-11-20T00:00:00Z", outcome: "empty" } });
  states[4] = state(5, { check: { checkedAt: "2026-11-10T00:00:00Z", outcome: "empty" } });
  const selected = [{ id: fakeVideoId(1), from: "2026-10-31" }];

  test("Quick: up to 10 never asked, oldest published first, leaving out the selected, the curves and the asked", () => {
    const b = selectBackfill(states, selected, scope("quick"), 100);
    assert.equal(b?.reason, "never_asked");
    assert.equal(BACKFILL_VIDEOS, 10);
    assert.deepEqual(ids(b), [16, 15, 14, 13, 12, 11, 10, 9, 8, 7].map(fakeVideoId));
    assert.equal(b?.leftOut, 1, "video 6 waits for the next run");
  });

  test("Standard and Full: every video without a curve, the never asked first, then the oldest check first", () => {
    for (const preset of ["standard", "full"] as const) {
      const b = selectBackfill(states, selected, scope(preset), 100);
      assert.equal(b?.reason, "no_curve");
      assert.deepEqual(ids(b), [...[16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6], 5, 4].map(fakeVideoId), preset);
      assert.equal(b?.leftOut, 0);
    }
  });

  test("the room under the request cap limits it, and the rest is reported as left out", () => {
    const b = selectBackfill(states, selected, scope("standard"), 3.9);
    assert.deepEqual(ids(b), [16, 15, 14].map(fakeVideoId));
    assert.equal(b?.leftOut, 10);
    assert.deepEqual(selectBackfill(states, selected, scope("quick"), 0)?.videos, []);
  });

  test("an explicit selection keeps its meaning, and the channel preset asks for no video", () => {
    assert.equal(selectBackfill(states, selected, scope("quick", { videos: [fakeVideoId(1)] }), 100), undefined);
    assert.equal(selectBackfill(states, selected, scope("quick", { latest: 5 }), 100), undefined);
    assert.equal(selectBackfill(states, selected, scope("standard", { since: "2026-10-01" }), 100), undefined);
    assert.equal(selectBackfill(states, [], scope("channel"), 100), undefined);
  });

  test("the video phase asks the insight tabs of a backfilled video and nothing else, and counts them", () => {
    const base = scope("standard");
    const resolved = {
      channelDailyFrom: TODAY,
      videoDailyFrom: TODAY,
      videoCount: 3,
      selected: [],
    };
    const without = planVideoPhase({ ...base, resolved }, "UCFakeChannel00000000001");
    const backfill = { reason: "no_curve" as const, videos: [{ id: fakeVideoId(9), from: "2026-10-01" }], leftOut: 0 };
    const withOne = planVideoPhase({ ...base, resolved: { ...resolved, backfill } }, "UCFakeChannel00000000001");
    const added = withOne.filter((i) => i.task.entityId === fakeVideoId(9));
    assert.deepEqual(
      added.map((i) => i.task.step),
      INSIGHT_TABS.map((t) => `insight:${t}`),
    );
    assert.equal(
      estimateRequests(withOne).total - estimateRequests(without).total,
      INSIGHT_TABS.length,
      "4 requests a video",
    );
  });
});

function capture(
  db: Db,
  studio: FakeStudio,
  transport: FakeTransport,
  request: Parameters<typeof runCapture>[0]["request"],
  maxRequests?: number,
) {
  return runCapture({
    db,
    transport,
    channelId: studio.channelId,
    toolVersion: "test",
    request,
    delayMs: 0,
    jitterMs: 0,
    sleep: async () => {},
    now: NOW,
    ...(maxRequests ? { maxRequests } : {}),
  });
}

const asked = (db: Db) => videoRetentionStates(db, "UCFakeChannel00000000001").filter((v) => v.check).length;

describe("backfill in a capture", () => {
  test("repeated Quick captures ask every video once, 10 more a run, and the dry run says so beforehand", async () => {
    const studio = new FakeStudio({ videoCount: 30, days: 90 });
    const transport = FakeTransport.fromStudio(studio);
    const db = memDb();
    await capture(db, studio, transport, { preset: "quick", selection: { maxVideos: 20 } });
    const first = asked(db);
    assert.ok(first > BACKFILL_VIDEOS, `the selection plus 10 (${first})`);

    const plan = planDryRun(db, studio.channelId, { preset: "quick", selection: { maxVideos: 20 } }, TODAY, NOW());
    const b = plan.scope.resolved?.backfill;
    assert.equal(b?.videos.length, BACKFILL_VIDEOS);
    assert.equal(b?.leftOut, 30 - first - BACKFILL_VIDEOS);
    const oldestOpen = videoRetentionStates(db, studio.channelId)
      .filter((v) => !v.check)
      .sort((x, y) => (x.publishedAt ?? "").localeCompare(y.publishedAt ?? ""))
      .slice(0, BACKFILL_VIDEOS)
      .map((v) => v.id);
    assert.deepEqual(
      b?.videos.map((v) => v.id),
      oldestOpen,
    );

    const calls = transport.calls.length;
    const r = await capture(db, studio, transport, { preset: "quick", selection: { maxVideos: 20 } });
    assert.ok(r.requests <= plan.total.total, `sent ${r.requests}, planned at most ${plan.total.total}`);
    const insightVideos = new Set(
      transport.calls
        .slice(calls)
        .filter(
          (c) =>
            c.path === BROWSE_PATH && (c.body as { browseId?: string }).browseId?.startsWith("FEanalytics_hub_video_"),
        )
        .map((c) => decodeInsightParams((c.body as { params: string }).params)),
    );
    for (const id of oldestOpen) assert.ok(insightVideos.has(id), id);
    assert.equal(asked(db), first + BACKFILL_VIDEOS);

    await capture(db, studio, transport, { preset: "quick", selection: { maxVideos: 20 } });
    assert.equal(asked(db), 30, "every video asked once");
    const done = planDryRun(db, studio.channelId, { preset: "quick", selection: { maxVideos: 20 } }, TODAY, NOW());
    assert.deepEqual(done.scope.resolved?.backfill, { reason: "never_asked", videos: [], leftOut: 0 });
  });

  test("the request cap bounds the backfill, and the plan reports what it left out", () => {
    const studio = new FakeStudio({ videoCount: 30, days: 90 });
    const db = memDb();
    return capture(db, studio, FakeTransport.fromStudio(studio), { preset: "channel" }).then(() => {
      const request = { preset: "standard" as const, selection: { maxVideos: 20 } };
      const roomy = planDryRun(db, studio.channelId, request, TODAY, NOW(), 10_000);
      const all = roomy.scope.resolved?.backfill;
      assert.equal(all?.leftOut, 0);
      const wanted = all?.videos.length ?? 0;
      assert.ok(wanted > 2);
      const base = roomy.total.total - wanted * INSIGHT_TABS.length;
      const tight = planDryRun(db, studio.channelId, request, TODAY, NOW(), base + 2 * INSIGHT_TABS.length + 1);
      assert.equal(tight.scope.resolved?.backfill?.videos.length, 2);
      assert.equal(tight.scope.resolved?.backfill?.leftOut, wanted - 2);
      assert.ok(tight.total.total <= base + 2 * INSIGHT_TABS.length + 1);
    });
  });

  test("Standard asks again for a video Studio had no curve for; Quick does not", async () => {
    const studio = new FakeStudio({ videoCount: 8, days: 90 });
    const empty = fakeVideoId(1);
    const transport = new FakeTransport((path, body) => {
      const b = body as { browseId?: string; params?: string };
      if (
        path === BROWSE_PATH &&
        b.browseId?.startsWith("FEanalytics_hub_video_") &&
        b.params &&
        decodeInsightParams(b.params) === empty
      )
        return { status: 200, json: {} };
      return studio.handle(path, body);
    });
    const db = memDb();
    await capture(db, studio, transport, { preset: "quick", selection: { maxVideos: 20 } });
    const one = videoRetentionStates(db, studio.channelId).find((v) => v.id === empty);
    assert.equal(one?.check?.outcome, "empty");
    assert.equal(one?.hasCurve, false);
    const quick = planDryRun(db, studio.channelId, { preset: "quick", selection: { maxVideos: 20 } }, TODAY, NOW());
    assert.equal(
      quick.scope.resolved?.backfill?.videos.some((v) => v.id === empty),
      false,
    );
    const standard = planDryRun(
      db,
      studio.channelId,
      { preset: "standard", selection: { maxVideos: 20 } },
      TODAY,
      NOW(),
    );
    assert.equal(standard.scope.resolved?.backfill?.reason, "no_curve");
    assert.equal(
      standard.scope.resolved?.backfill?.videos.some((v) => v.id === empty),
      true,
    );
  });
});

describe("GET /api/channels/:id/retention", () => {
  test("lists the videos with a curve, the others with the server's reason, and the counts", async () => {
    const studio = new FakeStudio({ videoCount: 8, days: 90 });
    const newest = fakeVideoId(8);
    const oldest = fakeVideoId(1);
    const curve = fakeVideoId(4);
    const transport = new FakeTransport((path, body) => {
      const b = body as { browseId?: string; params?: string };
      const video = b.params && b.browseId?.startsWith("FEanalytics_hub_video_") ? decodeInsightParams(b.params) : null;
      if (path === BROWSE_PATH && (video === newest || video === oldest)) return { status: 200, json: {} };
      return studio.handle(path, body);
    });
    const db = memDb();
    ensureChannel(db, { id: studio.channelId, alias: "demo" });
    await capture(db, studio, transport, { preset: "quick", selection: { videos: [newest, oldest, curve] } });
    db.prepare(
      `UPDATE videos SET published_at = (SELECT strftime('%Y-%m-%dT%H:%M:%fZ', checked_at, '-1 hour') FROM capture_checks
         WHERE video_id = :v AND section = 'retention') WHERE id = :v`,
    ).run({ v: newest });

    const res = await get(app(db), "/api/channels/demo/retention");
    assert.equal(res.status, 200);
    // biome-ignore lint/suspicious/noExplicitAny: the body is checked field by field
    const body: any = await res.json();
    assert.deepEqual(
      body.videos.map((v: { id: string }) => v.id),
      [curve],
    );
    assert.equal(body.videos[0].hasCurve, true);
    assert.equal(body.videos[0].reason, null);
    assert.equal(body.videos[0].check.outcome, "ok");
    const reasons = Object.fromEntries(body.missing.map((v: { id: string; reason: string }) => [v.id, v.reason]));
    assert.equal(reasons[newest], "too_new", "asked, empty, published under 48 hours before the check");
    assert.equal(reasons[oldest], "studio_has_none");
    for (const n of [2, 3, 5, 6, 7]) assert.equal(reasons[fakeVideoId(n)], "not_captured");
    for (const v of body.missing) {
      assert.equal(v.hasCurve, false);
      assert.ok("publishedAt" in v && "check" in v && "thumbnailVersion" in v && "kind" in v);
    }
    assert.equal(body.missing.find((v: { id: string }) => v.id === fakeVideoId(2)).check, null);
    assert.deepEqual(body.counts, { withCurve: 1, missing: 7, tooNew: 1, studioHasNone: 1, notCaptured: 5 });
    assert.equal((await get(app(db), "/api/channels/nobody/retention")).status, 404);
  });
});
