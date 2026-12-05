import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  type CaptureEngineOptions,
  type CaptureEvent,
  findResumableRun,
  PacedTransport,
  PRESETS,
  presetShape,
  RequestCapError,
  runCapture,
  UNRELIABLE_RANGE_METRICS,
} from "../../src/core/capture/index.ts";
import { COMMENTS_PATH } from "../../src/core/comments/request.ts";
import { JOIN_PATH, type Transport } from "../../src/core/query/transport.ts";
import type { Db } from "../../src/storage/db.ts";
import { dbStats } from "../../src/storage/queries.ts";
import { fakeCommentCounts } from "../../src/testing/fake-comments.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { fakeThumbnailHost } from "../../src/testing/fake-thumbnails.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { memDb } from "../support/helpers.ts";

const at = (iso: string) => () => new Date(iso);
const noSleep = async () => {};

function setup(options: { videoCount?: number; days?: number } = {}) {
  const studio = new FakeStudio({ videoCount: options.videoCount ?? 4, days: options.days ?? 40 });
  const transport = FakeTransport.fromStudio(studio);
  return { studio, transport, db: memDb() };
}

function run(
  db: Db,
  transport: Transport,
  channelId: string,
  extra: Partial<CaptureEngineOptions> = {},
  events?: CaptureEvent[],
) {
  return runCapture({
    db,
    transport,
    channelId,
    toolVersion: "test",
    delayMs: 0,
    jitterMs: 0,
    sleep: noSleep,
    now: at("2026-11-30T12:00:00"),
    ...(extra.resumeRunId === undefined ? { request: { preset: "standard", maxBackfillDays: 90 } } : {}),
    ...extra,
    ...(events ? { onEvent: (e: CaptureEvent) => events.push(e) } : {}),
  });
}

const count = (db: Db, sql: string) => db.prepare(sql).get<{ n: number }>()?.n ?? 0;

function joinBodies(t: FakeTransport) {
  return t.calls
    .filter((c) => c.path === JOIN_PATH)
    .map((c) => c.body as { nodes: { key: string; value: { query?: Record<string, unknown> } }[] });
}

describe("capture engine", () => {
  test("a standard run fills every table and records each task", async () => {
    const { studio, transport, db } = setup();
    const events: CaptureEvent[] = [];
    const r = await run(db, transport, studio.channelId, {}, events);
    assert.equal(r.status, "done");
    assert.equal(r.stop, null);
    assert.equal(r.tasks.failed ?? 0, 0);
    assert.equal(r.requests, transport.calls.length);
    const s = dbStats(db);
    assert.equal(s.rows.videos, 4);
    for (const t of [
      "metric_totals",
      "metric_daily",
      "breakdown_rows",
      "traffic_source_details",
      "retention_points",
      "insight_series",
      "audience_activity",
      "insight_lists",
      "channel_insight_series",
    ] as const)
      assert.ok(s.rows[t] > 0, t);
    assert.deepEqual(
      events.filter((e) => e.type === "phase").map((e) => (e as { phase: string }).phase),
      ["channel", "videos", "details"],
    );
    assert.equal(
      count(db, "SELECT requests AS n FROM capture_runs WHERE id = 1"),
      r.requests,
      "the run row counts the requests",
    );
  });

  test("no query asks for the viewer metrics that read zero on custom ranges", async () => {
    const { studio, transport, db } = setup();
    await run(db, transport, studio.channelId);
    for (const b of joinBodies(transport))
      for (const n of b.nodes) {
        const metrics = (n.value.query?.metrics as { type: string }[] | undefined) ?? [];
        for (const m of metrics) assert.ok(!UNRELIABLE_RANGE_METRICS.has(m.type), m.type);
      }
    assert.equal(
      count(
        db,
        `SELECT count(*) AS n FROM metric_totals WHERE metric_key IN ('ESTIMATED_UNIQUE_VIEWERS','NEW_VIEWERS','RETURNING_VIEWERS')`,
      ),
      0,
    );
  });

  test("a second run fetches only recent days and adds no duplicate rows", async () => {
    const { studio, transport, db } = setup();
    await run(db, transport, studio.channelId);
    const before = dbStats(db).rows;
    const firstJoins = joinBodies(transport).length;
    const r2 = await run(db, transport, studio.channelId);
    assert.equal(r2.status, "done");
    const after = dbStats(db).rows;
    for (const t of [
      "videos",
      "metric_totals",
      "metric_daily",
      "breakdown_rows",
      "traffic_source_details",
      "retention_points",
      "insight_series",
      "audience_activity",
      "insight_lists",
      "channel_insight_series",
    ] as const)
      assert.equal(after[t], before[t], `${t} grew on a same-day rerun`);
    const dailyStarts = joinBodies(transport)
      .slice(firstJoins)
      .flatMap((b) => b.nodes)
      .map((n) => n.value.query)
      .filter((q) => q && (q.dimensions as { type: string }[]).some((d) => d.type === "DAY"))
      .map((q) => JSON.stringify(q?.timeRange ?? q));
    assert.ok(dailyStarts.length > 0);
    for (const s of dailyStarts) assert.ok(s.includes("20261127"), s);
  });

  test("the request cap stops the run; --resume finishes it without repeating finished tasks", async () => {
    const { studio, transport, db } = setup();
    const events: CaptureEvent[] = [];
    const request = { preset: "standard" as const, maxBackfillDays: 90, selection: { latest: 4 } };
    const r1 = await run(db, transport, studio.channelId, { maxRequests: 2, request }, events);
    assert.equal(r1.status, "partial");
    assert.equal(r1.stop?.reason, "request_cap");
    assert.equal(r1.requests, 2);
    assert.equal(transport.calls.length, 2);
    assert.ok((r1.tasks.pending ?? 0) > 0);
    const okBefore = r1.tasks.ok ?? 0;
    assert.ok(okBefore > 0);

    const prev = findResumableRun(db, { channelId: studio.channelId });
    assert.equal(prev?.id, r1.runId);
    const r2 = await run(db, transport, studio.channelId, { resumeRunId: r1.runId });
    assert.equal(r2.runId, r1.runId);
    assert.equal(r2.status, "done");
    assert.equal(r2.tasks.pending ?? 0, 0);

    const fresh = setup();
    const full = await run(fresh.db, fresh.transport, fresh.studio.channelId, { request });
    assert.equal(r1.requests + r2.requests, full.requests, "resume sent only what was left");
    assert.equal(count(db, "SELECT count(*) AS n FROM capture_tasks"), full.tasks.ok);
  });

  test("signed out: the run stops at once, ends as needs_login and can be resumed", async () => {
    const { studio, db } = setup();
    let out = false;
    const transport = new FakeTransport((path, body, call) => {
      if (call >= 1) out = true;
      return out
        ? { status: 401, json: { error: { code: 401, status: "UNAUTHENTICATED" } } }
        : studio.handle(path, body);
    });
    const r = await run(db, transport, studio.channelId);
    assert.equal(r.status, "needs_login");
    assert.equal(r.stop?.reason, "signed_out");
    assert.ok(transport.calls.length <= 3, `kept sending after sign-out: ${transport.calls.length}`);
    assert.equal(r.tasks.failed ?? 0, 0, "signed-out tasks stay pending");
    out = false;
    const ok = await run(db, FakeTransport.fromStudio(studio), studio.channelId, { resumeRunId: r.runId });
    assert.equal(ok.status, "done");
  });

  test("repeated identical failures stop the run", async () => {
    const { studio, db } = setup();
    let joins = 0;
    const transport = new FakeTransport((path, body) =>
      path === JOIN_PATH && joins++ > 0
        ? { status: 503, json: { error: { code: 503, status: "UNAVAILABLE", message: "try later" } } }
        : studio.handle(path, body),
    );
    const events: CaptureEvent[] = [];
    const r = await run(db, transport, studio.channelId, { maxSameFailures: 2 }, events);
    assert.equal(r.status, "failed");
    assert.equal(r.stop?.reason, "repeated_failures");
    assert.ok((r.tasks.failed ?? 0) >= 2);
    assert.ok(!events.some((e) => e.type === "phase" && e.phase === "details"), "no later phase after the stop");
  });

  test("one failed request counts as one failure, however many nodes it carried", async () => {
    const { studio, db } = setup();
    let first: number | null = null;
    const transport = new FakeTransport((path, body) => {
      if (path === JOIN_PATH && first === null) first = (body as { nodes: unknown[] }).nodes.length;
      return path === JOIN_PATH && transport.calls.filter((c) => c.path === JOIN_PATH).length <= 3
        ? { status: 503, json: { error: { code: 503, status: "UNAVAILABLE", message: "try later" } } }
        : studio.handle(path, body);
    });
    const r = await run(db, transport, studio.channelId, { maxSameFailures: 2 });
    assert.ok((first ?? 0) >= 2, "the first request carries several nodes");
    assert.ok((r.tasks.failed ?? 0) >= 2, "its nodes all failed");
    assert.notEqual(r.stop?.reason, "repeated_failures");
    assert.equal(r.status, "partial");
  });

  test("a table that fills the page is flagged as truncated", async () => {
    const { studio, transport, db } = setup();
    const events: CaptureEvent[] = [];
    const r = await run(
      db,
      transport,
      studio.channelId,
      { request: { preset: "channel", maxBackfillDays: 90, pageSize: 3 } },
      events,
    );
    assert.ok(r.truncated > 0);
    const country = events.find((e) => e.type === "task" && e.step === "dim:COUNTRY:lifetime");
    assert.ok(country && country.type === "task" && country.truncated);
    assert.equal(
      count(db, "SELECT count(*) AS n FROM capture_tasks WHERE truncated = 1"),
      r.truncated,
      "the flag is stored on the task",
    );
  });

  test("the user's abort cancels the run", async () => {
    const { studio, transport, db } = setup();
    const ac = new AbortController();
    ac.abort();
    const r = await run(db, transport, studio.channelId, { signal: ac.signal });
    assert.equal(r.status, "cancelled");
    assert.equal(transport.calls.length, 0);
  });
});

describe("comment capture", () => {
  const commentCalls = (t: FakeTransport) => t.calls.filter((c) => c.path === COMMENTS_PATH);
  const commentTask = (db: Db) =>
    db
      .prepare("SELECT status, row_count AS rows, truncated FROM capture_tasks WHERE kind = 'read:comments'")
      .all<{ status: string; rows: number | null; truncated: number }>()
      .map((r) => ({ ...r }));

  test("pages through to the end of the list and stores every comment with its replies", async () => {
    const { studio, transport, db } = setup();
    const r = await run(db, transport, studio.channelId, { request: { preset: "quick", maxBackfillDays: 90 } });
    assert.equal(r.status, "done");
    const calls = commentCalls(transport);
    assert.equal(calls.length, 3);
    assert.deepEqual(
      calls.slice(1).map((c) => c.body),
      [{ continuation: "fake-comments-page-2" }, { continuation: "fake-comments-page-3" }],
    );
    const { threads, replies, ownerReplies } = fakeCommentCounts();
    assert.equal(count(db, "SELECT count(*) AS n FROM comments"), threads + replies);
    assert.ok(ownerReplies > 0);
    assert.equal(count(db, "SELECT count(*) AS n FROM comments WHERE answered = 1"), ownerReplies);
    assert.deepEqual(commentTask(db), [{ status: "ok", rows: threads + replies, truncated: 0 }]);
  });

  test("a later run stops at the first page that holds nothing new", async () => {
    const { studio, transport, db } = setup();
    await run(db, transport, studio.channelId);
    const second = FakeTransport.fromStudio(studio);
    await run(db, second, studio.channelId, { now: at("2026-12-01T12:00:00") });
    assert.equal(commentCalls(second).length, 1);
  });

  test("stops at the preset's page cap and flags the task as truncated", async () => {
    const { studio, db } = setup();
    let n = 0;
    const endless = new FakeTransport((path, body) => {
      if (path !== COMMENTS_PATH) return studio.handle(path, body);
      n++;
      const thread = {
        commentThreadRenderer: {
          comment: { commentRenderer: { commentId: `Endless${n}`, contentText: { simpleText: "more" } } },
        },
      };
      return {
        status: 200,
        json: {
          continuationContents: {
            itemSectionContinuation: {
              contents: [thread],
              continuations: [{ nextContinuationData: { continuation: `next-${n}` } }],
            },
          },
        },
      };
    });
    const r = await run(db, endless, studio.channelId, { request: { preset: "quick", maxBackfillDays: 90 } });
    assert.equal(commentCalls(endless).length, 5);
    assert.ok(r.truncated > 0);
    assert.deepEqual(commentTask(db), [{ status: "ok", rows: 5, truncated: 1 }]);
  });

  test("a sign-out on a comment page halts the run and leaves the task to resume", async () => {
    const { studio, db } = setup();
    const t = new FakeTransport((path, body) =>
      path === COMMENTS_PATH ? { status: 401, json: {} } : studio.handle(path, body),
    );
    const r = await run(db, t, studio.channelId, { request: { preset: "quick", maxBackfillDays: 90 } });
    assert.equal(r.status, "needs_login");
    assert.equal(commentTask(db)[0]?.status, "pending");
  });

  test("the channel preset reads no comments", async () => {
    const { studio, transport, db } = setup();
    await run(db, transport, studio.channelId, { request: { preset: "channel", maxBackfillDays: 90 } });
    assert.equal(commentCalls(transport).length, 0);
  });
});

describe("thumbnails after the analytics", () => {
  const quick = { request: { preset: "quick" as const, maxBackfillDays: 90 } };

  test("the preset caps them: 0 in channel, 50 in quick, 150 in standard, 400 in full", () => {
    assert.deepEqual(
      PRESETS.map((p) => presetShape(p).thumbnails),
      [0, 50, 150, 400],
    );
  });

  test("a quick run downloads at most 50, newest first, outside the transport and the request count", async () => {
    const { studio, transport, db } = setup({ videoCount: 55, days: 20 });
    const host = fakeThumbnailHost();
    const events: CaptureEvent[] = [];
    const r = await run(db, transport, studio.channelId, { ...quick, thumbnails: { fetch: host } }, events);
    assert.equal(r.status, "done");
    assert.deepEqual(r.thumbnails, { tried: 50, stored: 50, failed: 0 });
    assert.equal(r.requests, transport.calls.length, "thumbnails are not Studio requests");
    assert.ok(transport.calls.every((c) => !JSON.stringify(c).includes("ytimg")));
    assert.equal(count(db, "SELECT count(*) AS n FROM video_thumbnails WHERE bytes IS NOT NULL"), 50);
    const newest = studio.videos
      .toSorted((a, b) => b.publishedDay.localeCompare(a.publishedDay) || a.videoId.localeCompare(b.videoId))
      .slice(0, 50)
      .map((v) => `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`);
    assert.deepEqual(host.seen.toSorted(), newest.toSorted());
    assert.equal(events.filter((e) => e.type === "thumbnail").length, 50);
    assert.ok(events.findLastIndex((e) => e.type === "task") < events.findIndex((e) => e.type === "thumbnail"));
    const next = await run(db, FakeTransport.fromStudio(studio), studio.channelId, {
      ...quick,
      thumbnails: { fetch: host },
    });
    assert.deepEqual(next.thumbnails, { tried: 5, stored: 5, failed: 0 });
  });

  test("failed downloads never fail the run and are recorded", async () => {
    const { studio, transport, db } = setup();
    const r = await run(db, transport, studio.channelId, {
      ...quick,
      thumbnails: { fetch: fakeThumbnailHost({ missing: () => true }) },
    });
    assert.equal(r.status, "done");
    assert.deepEqual(r.thumbnails, { tried: 4, stored: 0, failed: 4 });
    assert.equal(count(db, "SELECT count(*) AS n FROM video_thumbnails WHERE bytes IS NULL AND error = 'status'"), 4);
  });

  test("none without the option, none in the channel preset, none after a cancel", async () => {
    const a = setup();
    assert.equal((await run(a.db, a.transport, a.studio.channelId, quick)).thumbnails, null);
    const b = setup();
    const host = fakeThumbnailHost();
    const channel = { request: { preset: "channel" as const, maxBackfillDays: 90 }, thumbnails: { fetch: host } };
    assert.equal((await run(b.db, b.transport, b.studio.channelId, channel)).thumbnails, null);
    const c = setup();
    const ac = new AbortController();
    ac.abort();
    const r = await run(c.db, c.transport, c.studio.channelId, {
      ...quick,
      thumbnails: { fetch: host },
      signal: ac.signal,
    });
    assert.equal(r.thumbnails, null);
    assert.deepEqual(host.seen, []);
  });
});

describe("paced transport", () => {
  test("spaces requests and refuses past the cap", async () => {
    const waits: number[] = [];
    let clock = 0;
    const inner = new FakeTransport(() => ({ status: 200, json: {} }));
    let capped = 0;
    const t = new PacedTransport(inner, {
      maxRequests: 3,
      delayMs: 100,
      jitterMs: 50,
      random: () => 1,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
      onCap: () => capped++,
    });
    await t.post("/x", {});
    await t.post("/x", {});
    await t.post("/x", {});
    await assert.rejects(t.post("/x", {}), RequestCapError);
    await assert.rejects(t.post("/x", {}), RequestCapError);
    assert.deepEqual(waits, [150, 150]);
    assert.equal(inner.calls.length, 3);
    assert.equal(t.sent, 3);
    assert.equal(capped, 1);
  });
});
