import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { Hono } from "hono";
import { runCapture } from "../../src/core/capture/engine.ts";
import type { Db } from "../../src/storage/db.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { memDb } from "../support/helpers.ts";
import { app, demoDb, get, studio } from "./setup.ts";

let db: Db;
let a: Hono;
before(async () => {
  db = await demoDb();
  a = app(db);
});

// biome-ignore lint/suspicious/noExplicitAny: response bodies are checked field by field
const json = async (path: string, status = 200): Promise<any> => {
  const res = await get(a, path);
  assert.equal(res.status, status, `${path}: ${res.status}`);
  assert.match(res.headers.get("content-type") ?? "", /application\/json/);
  return res.json();
};

describe("read endpoints", () => {
  test("health and meta", async () => {
    const h = await json("/api/health");
    assert.equal(h.ok, true);
    assert.deepEqual(h.capture, { available: false, dashboard: false });
    const m = await json("/api/meta");
    assert.ok(
      m.metrics.some(
        (x: { key: string; unit: string }) => x.key === "EXTERNAL_WATCH_TIME" && x.unit === "milliseconds",
      ),
    );
    assert.equal("rowCap" in m, false);
    assert.ok(m.trafficSources.find((s: { type: string }) => s.type === "YT_SEARCH"));
  });

  test("channels with video count and last run", async () => {
    const { channels } = await json("/api/channels");
    assert.equal(channels.length, 1);
    assert.equal(channels[0].alias, "demo");
    assert.equal(channels[0].videoCount, 6);
    assert.equal(channels[0].lastRun.status, "done");
  });

  test("overview: range, previous range, summary and top videos", async () => {
    const o = await json("/api/channels/demo/overview?days=7");
    assert.deepEqual(o.range, { from: "2026-11-24", to: studio.endDay });
    assert.deepEqual(o.previousRange, { from: "2026-11-17", to: "2026-11-23" });
    assert.equal(o.daily.length, 7);
    assert.equal(o.dailySource, "channel");
    const views = o.daily.reduce(
      (s: number, d: { values: Record<string, number> }) => s + (d.values.EXTERNAL_VIEWS ?? 0),
      0,
    );
    assert.equal(o.summary.values.EXTERNAL_VIEWS, views);
    assert.ok(o.summary.derived.includes("VIDEO_THUMBNAIL_IMPRESSIONS_VTR"), "CTR is weighted, not summed");
    assert.ok(o.summary.values.VIDEO_THUMBNAIL_IMPRESSIONS_VTR < 100);
    assert.equal(o.previousSummary.daysWithData, 7);
    assert.ok(o.topVideos.length > 0);
    const tv = o.topVideos.map((v: { values: Record<string, number> }) => v.values.EXTERNAL_VIEWS);
    assert.deepEqual(
      tv,
      [...tv].sort((x, y) => y - x),
    );
    const all = await json("/api/channels/UCFakeChannel00000000001/overview?days=0");
    assert.equal(all.range.from, all.span.first);
    const fixed = await json(`/api/channels/demo/overview?from=2026-11-01&to=2026-11-10`);
    assert.equal(fixed.daily.length, 10);
  });

  test("daily, videos, breakdowns and history for a channel", async () => {
    const d = await json("/api/channels/demo/daily?metrics=EXTERNAL_VIEWS&from=2026-11-29");
    assert.deepEqual(
      d.daily.map((p: { day: string; values: object }) => [p.day, Object.keys(p.values)]),
      [
        ["2026-11-29", ["EXTERNAL_VIEWS"]],
        ["2026-11-30", ["EXTERNAL_VIEWS"]],
      ],
    );
    const v = await json("/api/channels/demo/videos?sort=views&kind=video&limit=2");
    assert.equal(v.videos.length, 2);
    assert.ok(v.videos.every((x: { kind: string }) => x.kind === "video"));
    assert.ok(v.videos[0].views >= v.videos[1].views);
    const o = await json("/api/channels/demo/overview");
    assert.ok(o.viewerCards.length > 0);
    assert.ok(o.viewerCards.every((c: { metric: string }) => c.metric === "ESTIMATED_UNIQUE_VIEWERS"));
    const b = await json("/api/channels/demo/breakdowns");
    assert.ok(b.breakdowns.length >= 1);
    assert.ok(b.breakdowns.every((x: { truncated: boolean }) => x.truncated === false));
    const h = await json("/api/channels/demo/history?metric=EXTERNAL_VIEWS&days=7&limit=3");
    assert.equal(h.days.length, 7);
    assert.equal(h.videos.length, 3);
    assert.ok(h.metrics.includes("EXTERNAL_VIEWS"));
    const one = await json("/api/channels/demo/history?videos=FakeVid0002");
    assert.deepEqual(
      one.videos.map((x: { videoId: string }) => x.videoId),
      ["FakeVid0002"],
    );
  });

  test("video page with breakdowns, captures and retention snapshots", async () => {
    const p = await json("/api/videos/FakeVid0002");
    assert.equal(p.video.id, "FakeVid0002");
    assert.equal(p.channel.alias, "demo");
    assert.ok(p.totals.length >= 1);
    assert.ok(p.daily.length > 0);
    assert.deepEqual(p.breakdowns.map((x: { dimension: string }) => x.dimension).sort(), [
      "COUNTRY",
      "TRAFFIC_SOURCE_TYPE",
    ]);
    assert.equal(p.totalsHistory.length, 1);
    assert.deepEqual(
      p.viewerCards.map((c: { metric: string; timePeriod: string }) => [c.metric, c.timePeriod]),
      [["ESTIMATED_UNIQUE_VIEWERS", "since_publish"]],
    );
    assert.ok(p.viewerCards[0].points.length > 0);
    const one = await json("/api/videos/FakeVid0002/breakdowns/COUNTRY?period=lifetime");
    assert.equal(one.breakdowns.length, 1);
    assert.equal(one.breakdowns[0].dimension, "COUNTRY");
    const dd = await json("/api/videos/FakeVid0002/daily?metrics=EXTERNAL_VIEWS,RATINGS_LIKES");
    assert.ok(dd.daily.length > 0);
  });

  test("retention: newest curve, the list of captures and a comparison", async () => {
    const r = await json("/api/videos/FakeVid0001/retention");
    assert.deepEqual(
      r.snapshots.map((s: { snapshotDate: string }) => s.snapshotDate),
      [studio.endDay, "2026-11-20"],
    );
    assert.equal(r.curve.snapshotDate, studio.endDay);
    assert.equal(r.curve.points.length, 100);
    assert.equal(r.compare, null);
    const c = await json("/api/videos/FakeVid0001/retention?compare=2026-11-20");
    assert.equal(c.compare.snapshotDate, "2026-11-20");
    assert.ok(Math.abs(c.compare.points[10].pct - c.curve.points[10].pct * 0.9) < 1e-9);
    const old = await json("/api/videos/FakeVid0001/retention?snapshot=2026-11-20");
    assert.equal(old.curve.snapshotDate, "2026-11-20");
  });

  test("traffic for a video and for the whole channel", async () => {
    const t = await json("/api/videos/FakeVid0001/traffic");
    assert.equal(t.period, "lifetime");
    assert.deepEqual(t.periods, ["lifetime"]);
    assert.ok(t.sources.length >= 5);
    assert.ok(t.details.YT_SEARCH.rows.length > 0);
    assert.equal(t.details.YT_SEARCH.truncated, false);
    const c = await json("/api/channels/demo/traffic");
    assert.ok(c.sources.length > 0);
    assert.equal(c.videoSums.period, "lifetime");
    assert.equal(c.videoSums.videos, 6);
    const terms = c.videoSums.details.YT_SEARCH.rows;
    assert.ok(terms.length > 0);
    const views = terms.map((r: { views: number }) => r.views);
    assert.deepEqual(
      views,
      [...views].sort((x: number, y: number) => y - x),
    );
    assert.ok(terms.every((r: { ctr: number | null }) => r.ctr === null || (r.ctr > 0 && r.ctr < 100)));
    const perVideo = await Promise.all(
      studio.videos.map(async (v) => (await json(`/api/videos/${v.videoId}/traffic`)).details.YT_SEARCH?.rows ?? []),
    );
    const term = terms[0].detail;
    const sum = perVideo
      .flat()
      .filter((r: { detail: string }) => r.detail === term)
      .reduce((s: number, r: { views: number }) => s + r.views, 0);
    assert.equal(terms[0].views, sum, "channel rows are sums of the per-video rows");
  });

  test("suggested-video detail rows say whether the video is one of the stored ones", async () => {
    const stored = new Set(studio.videos.map((v) => v.videoId));
    const rows = (
      await Promise.all(
        studio.videos.map(async (v) => (await json(`/api/videos/${v.videoId}/traffic`)).details.YT_RELATED?.rows ?? []),
      )
    ).flat() as { detail: string; detailKind: string; videoKnown?: boolean }[];
    const videos = rows.filter((r) => r.detailKind === "video");
    assert.ok(videos.length > 0);
    for (const r of videos) assert.equal(r.videoKnown, stored.has(r.detail), r.detail);
    assert.ok(videos.some((r) => r.videoKnown));
    assert.ok(videos.some((r) => !r.videoKnown));
    const c = await json("/api/channels/demo/traffic");
    for (const r of c.videoSums.details.YT_RELATED?.rows ?? []) assert.equal(r.videoKnown, stored.has(r.detail));
  });

  test("run history and run detail", async () => {
    const { runs } = await json("/api/runs?channel=demo");
    assert.equal(runs.length, 1);
    assert.equal(runs[0].failedTasks, 0);
    assert.ok(runs[0].tasks > 0);
    assert.equal(typeof runs[0].requests, "number");
    assert.equal(runs[0].truncatedTasks, 0);
    const r = await json(`/api/runs/${runs[0].id}`);
    assert.equal(r.status, "done");
    assert.equal(r.requests, runs[0].requests);
    assert.equal(r.truncatedTasks, 0);
    assert.deepEqual(r.problems, []);
    assert.equal(r.byStatus.ok, r.tasks);
  });
});

describe("custom date range", () => {
  const sumViews = (daily: { values: Record<string, number> }[]) =>
    daily.reduce((s, d) => s + (d.values.EXTERNAL_VIEWS ?? 0), 0);

  test("start and end pick the days of the overview and echo them as the range", async () => {
    const o = await json("/api/channels/demo/overview?start=2026-11-10&end=2026-11-16");
    assert.deepEqual(o.range, { from: "2026-11-10", to: "2026-11-16" });
    assert.deepEqual(o.previousRange, { from: "2026-11-03", to: "2026-11-09" });
    assert.deepEqual(
      o.daily.map((d: { day: string }) => d.day),
      ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15", "2026-11-16"],
    );
    assert.equal(o.summary.from, "2026-11-10");
    assert.equal(o.summary.values.EXTERNAL_VIEWS, sumViews(o.daily));
    assert.equal(o.previousSummary.daysWithData, 7);
    const same = await json("/api/channels/demo/overview?from=2026-11-10&to=2026-11-16");
    assert.deepEqual(same.summary, o.summary, "the same days as from and to");
    const one = await json("/api/channels/demo/overview?start=2026-11-12&end=2026-11-12");
    assert.equal(one.daily.length, 1);
  });

  test("a range wins over days", async () => {
    const r = await json("/api/channels/demo/overview?days=7&start=2026-11-01&end=2026-11-10");
    assert.deepEqual(r.range, { from: "2026-11-01", to: "2026-11-10" });
    assert.equal(r.daily.length, 10);
    const h = await json("/api/channels/demo/history?metric=EXTERNAL_VIEWS&days=7&start=2026-11-05&end=2026-11-08");
    assert.deepEqual(h.range, { from: "2026-11-05", to: "2026-11-08" });
    assert.deepEqual(h.days, ["2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08"]);
    const byDays = await json("/api/channels/demo/history?metric=EXTERNAL_VIEWS&days=7");
    assert.deepEqual(byDays.range, { from: "2026-11-24", to: studio.endDay });
  });

  test("video endpoints take the same range", async () => {
    const p = await json("/api/videos/FakeVid0002?start=2026-11-20&end=2026-11-22");
    assert.deepEqual(
      p.daily.map((d: { day: string }) => d.day),
      ["2026-11-20", "2026-11-21", "2026-11-22"],
    );
    const dd = await json("/api/videos/FakeVid0002/daily?metrics=EXTERNAL_VIEWS&start=2026-11-29&end=2026-11-30");
    assert.equal(dd.daily.length, 2);
    const cd = await json("/api/channels/demo/daily?metrics=EXTERNAL_VIEWS&start=2026-11-29&end=2026-11-30");
    assert.equal(cd.daily.length, 2);
  });

  test("a range outside the captured days answers with empty series, not an error", async () => {
    const o = await json("/api/channels/demo/overview?start=2020-01-01&end=2020-01-31");
    assert.deepEqual(o.range, { from: "2020-01-01", to: "2020-01-31" });
    assert.deepEqual(o.daily, []);
    assert.equal(o.summary, null);
    assert.deepEqual(o.topVideos, []);
    const h = await json("/api/channels/demo/history?start=2030-01-01&end=2030-01-02");
    assert.deepEqual(h.days, []);
    assert.deepEqual(h.videos, []);
    const p = await json("/api/videos/FakeVid0002?start=2020-01-01&end=2020-01-02");
    assert.deepEqual(p.daily, []);
  });

  test("each invalid range is a 400 naming the field", async () => {
    for (const [path, field, message] of [
      ["/api/channels/demo/overview?start=2026-11-01", "end", /end is required/],
      ["/api/channels/demo/overview?end=2026-11-01", "start", /start is required/],
      ["/api/channels/demo/overview?start=2026-11-10&end=2026-11-01", "start", /not be after end/],
      ["/api/channels/demo/overview?start=2026-02-30&end=2026-03-01", "start", /YYYY-MM-DD/],
      ["/api/channels/demo/overview?start=2026-11-01&end=30-11-2026", "end", /YYYY-MM-DD/],
      ["/api/channels/demo/overview?start=20261101&end=2026-11-30", "start", /YYYY-MM-DD/],
      ["/api/channels/demo/overview?start=2016-11-22&end=2026-11-30", "end", /at most 3660 days/],
      ["/api/channels/demo/overview?start=2026-11-01&end=2026-11-05&from=2026-11-01", "start", /not both/],
      ["/api/channels/demo/overview?days=abc&start=2026-11-01&end=2026-11-05", "days", /whole number/],
      ["/api/channels/demo/history?start=2026-11-05", "end", /end is required/],
      ["/api/videos/FakeVid0002?start=2026-11-05&end=2026-11-01", "start", /not be after end/],
      ["/api/videos/FakeVid0002/daily?end=2026-11-05", "start", /start is required/],
    ] as const) {
      const body = await json(path, 400);
      assert.equal(body.error, "bad_request", path);
      assert.equal(body.field, field, path);
      assert.match(body.message, message, path);
    }
    const longest = await json("/api/channels/demo/overview?start=2016-11-23&end=2026-11-30");
    assert.deepEqual(longest.range, { from: "2016-11-23", to: "2026-11-30" });
  });
});

describe("audience", () => {
  test("the online-times grid, its capture day and the list cards", async () => {
    const a = await json("/api/channels/demo/audience");
    assert.equal(a.channel.alias, "demo");
    assert.equal(a.activity.cells.length, 168);
    assert.equal(a.activity.days.length, 7);
    assert.equal(a.activity.utcOffsetMinutes, 0);
    assert.equal(a.activity.snapshotDate, studio.endDay);
    assert.deepEqual(a.snapshots, [studio.endDay]);
    const keys = new Set(a.lists.map((l: { cardKey: string }) => l.cardKey));
    for (const k of [
      "competition",
      "interests",
      "audience_top_geographies_all",
      "device_type",
      "content_research_grid",
    ])
      assert.ok(keys.has(k), k);
    const top = a.lists.find((l: { cardKey: string }) => l.cardKey === "top_content");
    assert.ok(
      top.rows.every((r: { own: boolean }) => r.own),
      "the channel's own videos are marked",
    );
  });

  test("a channel without channel tabs yet answers with an empty view; a bad day is a 400", async () => {
    const db2 = memDb();
    ensureChannel(db2, { id: "UCFakeChannel00000000055", alias: "empty" });
    const res = await get(app(db2), "/api/channels/empty/audience");
    assert.equal(res.status, 200);
    const body = (await res.json()) as { channel: { alias: string } };
    assert.equal(body.channel.alias, "empty");
    assert.deepEqual(
      { ...body, channel: undefined },
      { channel: undefined, snapshots: [], activity: null, lists: [], checks: { grid: null, cards: null } },
    );
    assert.equal((await get(a, "/api/channels/demo/audience?snapshot=yesterday")).status, 400);
    assert.equal((await json("/api/channels/nobody/audience", 404)).error, "not_found");
  });
});

describe("comments", () => {
  test("threads with replies, the summary, the videos and the period anchored to the newest comment", async () => {
    const r = await json("/api/channels/demo/comments");
    assert.equal(r.time, "estimated");
    assert.deepEqual(r.range, { from: "2026-11-03", to: studio.endDay });
    assert.ok(r.total > 0 && r.threads.length === Math.min(r.total, 50));
    assert.ok(r.threads.some((t: { replies: unknown[] }) => t.replies.length > 0));
    assert.ok(r.summary.threads > 0);
    assert.equal(r.summary.unanswered, r.summary.threads - r.summary.answered);
    assert.ok(r.videos.some((v: { known: boolean }) => v.known));
    assert.ok(r.videos.some((v: { contentKind: string }) => v.contentKind === "post"));
    const all = await json("/api/channels/demo/comments?days=0");
    assert.equal(all.range, null);
    assert.ok(all.total > r.total, "the oldest comments are older than 28 days");
  });

  test("filters and paging", async () => {
    const vid = (await json("/api/channels/demo/comments?days=0")).videos.find((v: { known: boolean }) => v.known).id;
    const one = await json(`/api/channels/demo/comments?days=0&id=${vid}`);
    assert.ok(one.threads.every((t: { videoId: string }) => t.videoId === vid));
    const open = await json("/api/channels/demo/comments?days=0&unanswered=1&questions=1");
    assert.ok(open.threads.every((t: { answered: boolean; text: string }) => !t.answered && t.text.includes("?")));
    const found = await json(`/api/channels/demo/comments?days=0&q=${encodeURIComponent("wind turbine")}`);
    assert.equal(found.total, 1);
    const page = await json("/api/channels/demo/comments?days=0&limit=3&offset=3");
    assert.equal(page.threads.length, 3);
    const seen = await json("/api/channels/demo/comments?time=seen&days=1");
    assert.equal(seen.total, (await json("/api/channels/demo/comments?days=0")).total, "all first seen on one day");
  });

  test("bad parameters are a 400 naming the field; an unknown channel is a 404", async () => {
    for (const [query, field] of [
      ["unanswered=yes", "unanswered"],
      ["questions=2", "questions"],
      ["time=published", "time"],
      ["limit=0", "limit"],
      ["limit=201", "limit"],
      ["offset=-1", "offset"],
      ["id=bad%20id", "id"],
      [`q=${"x".repeat(101)}`, "q"],
      ["q=a%00b", "q"],
      ["start=2026-11-01", "end"],
    ]) {
      const body = await json(`/api/channels/demo/comments?${query}`, 400);
      assert.equal(body.field, field, query);
    }
    assert.equal((await json("/api/channels/nobody/comments", 404)).error, "not_found");
    const res = await get(a, "/api/channels/demo/comments");
    assert.equal(res.headers.get("cache-control"), "no-store");
  });
});

describe("input validation and missing things", () => {
  test("bad parameters are a 400 naming the field", async () => {
    for (const [path, field] of [
      ["/api/channels/demo/overview?days=-1", "days"],
      ["/api/channels/demo/overview?days=abc", "days"],
      ["/api/channels/demo/overview?from=2026-02-30", "from"],
      ["/api/channels/demo/overview?from=2026-11-10&to=2026-11-01", "from"],
      ["/api/channels/demo/daily?metrics=views;drop", "metrics"],
      ["/api/channels/demo/videos?sort=random", "sort"],
      ["/api/channels/demo/videos?limit=0", "limit"],
      ["/api/channels/demo/history?videos=a,b%27c", "videos"],
      ["/api/channels/demo/traffic?period=%27or%201", "period"],
      ["/api/videos/FakeVid0001/retention?snapshot=yesterday", "snapshot"],
      ["/api/videos/FakeVid0001/breakdowns/country", "dimension"],
      ["/api/runs/abc", "run"],
      ["/api/channels/a%20b/overview", "channel"],
    ] as const) {
      const body = await json(path, 400);
      assert.equal(body.error, "bad_request", path);
      assert.equal(body.field, field, path);
    }
  });

  test("unknown things are a 404 with JSON", async () => {
    for (const path of [
      "/api/channels/nope/overview",
      "/api/videos/FakeVid0999",
      "/api/videos/FakeVid0999/retention",
      "/api/videos/FakeVid0999/traffic",
      "/api/runs/999",
      "/api/runs?channel=nope",
      "/api/nothing-here",
    ])
      assert.equal((await json(path, 404)).error, "not_found", path);
  });

  test("a video with no retention curve says so instead of failing", async () => {
    db.exec("DELETE FROM retention_points WHERE video_id = 'FakeVid0003'");
    const r = await json("/api/videos/FakeVid0003/retention");
    assert.equal(r.curve, null);
    assert.deepEqual(r.snapshots, []);
  });
});

describe("truncation", () => {
  test("tables are flagged from the capture task's own record, not from their length", async () => {
    const small = new FakeStudio({ videoCount: 3, days: 20 });
    const cdb = memDb();
    ensureChannel(cdb, { id: small.channelId, alias: "demo" });
    await runCapture({
      db: cdb,
      transport: FakeTransport.fromStudio(small),
      channelId: small.channelId,
      toolVersion: "test",
      request: { preset: "standard", maxBackfillDays: 30, pageSize: 3 },
      delayMs: 0,
      jitterMs: 0,
      sleep: async () => {},
      now: () => new Date("2026-11-30T12:00:00"),
    });
    const ca = app(cdb);
    // biome-ignore lint/suspicious/noExplicitAny: response bodies are checked field by field
    const body = async (path: string): Promise<any> => (await get(ca, path)).json();
    const flagged = (step: string) =>
      cdb
        .prepare("SELECT entity_id AS id, truncated FROM capture_tasks WHERE step = :s")
        .all<{ id: string; truncated: number }>({ s: step });

    const ch = await body("/api/channels/demo/breakdowns");
    const country = ch.breakdowns.find(
      (b: { dimension: string; period: string }) => b.dimension === "COUNTRY" && b.period === "lifetime",
    );
    const countryTask = flagged("dim:COUNTRY:lifetime").find((t) => t.id === small.channelId);
    assert.equal(countryTask?.truncated, 1);
    assert.equal(country.truncated, true);
    const gender = ch.breakdowns.find((b: { dimension: string; period: string }) => b.dimension === "VIEWER_GENDER");
    const genderTask = flagged(`dim:VIEWER_GENDER:${gender.period}`).find((t) => t.id === small.channelId);
    assert.equal(gender.truncated, genderTask?.truncated === 1);

    const vid = cdb
      .prepare("SELECT entity_id AS id FROM capture_tasks WHERE entity_type = 'VIDEO' AND step LIKE 'dim:%' LIMIT 1")
      .get<{ id: string }>()?.id as string;
    const page = await body(`/api/videos/${vid}`);
    for (const b of page.breakdowns as { dimension: string; period: string; truncated: boolean }[]) {
      const t = flagged(`dim:${b.dimension}:${b.period}`).find((x) => x.id === vid);
      assert.equal(b.truncated, t?.truncated === 1, b.dimension);
    }
    assert.ok(page.breakdowns.some((b: { truncated: boolean }) => b.truncated));

    const vt = await body(`/api/videos/${vid}/traffic`);
    const sources = Object.keys(vt.details);
    assert.ok(sources.length > 0);
    for (const src of sources) {
      const t = flagged(`detail:${src}:${vt.period}`).find((x) => x.id === vid);
      assert.equal(vt.details[src].truncated, t?.truncated === 1, src);
    }
    const ct = await body("/api/channels/demo/traffic");
    for (const src of Object.keys(ct.videoSums.details)) {
      const any = flagged(`detail:${src}:${ct.videoSums.period}`).some((x) => x.truncated === 1);
      assert.equal(ct.videoSums.details[src].truncated, any, src);
    }
  });
});
