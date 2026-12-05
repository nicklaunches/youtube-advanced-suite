import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { CAPS } from "../../src/mcp/tools.ts";
import { FIXTURE_CHANNEL_ID } from "../../src/testing/demo.ts";
import { FAKE_CHANNEL_ID } from "../../src/testing/fake-studio.ts";
import { client, demoHome } from "./support.ts";

let home: string;
let c: ReturnType<typeof client>;
before(async () => {
  home = await demoHome();
  c = client(home);
});
after(() => {
  c.close();
  rmSync(home, { recursive: true, force: true });
});

const ok = (name: string, args: Record<string, unknown> = {}) => {
  const r = c.call(name, args);
  assert.equal(r.isError, false, `${name} ${JSON.stringify(args)}: ${r.text}`);
  return r.json;
};
const fails = (name: string, args: Record<string, unknown>, message: RegExp) => {
  const r = c.call(name, args);
  assert.equal(r.isError, true, `${name} should fail: ${r.text.slice(0, 200)}`);
  assert.match(r.text, message);
};

function assertFreshness(f: Record<string, unknown>) {
  assert.equal(f.capturedAt, "2026-11-30T12:00:00.000Z");
  assert.equal(f.ageHours, 24);
  assert.ok(typeof f.dataThrough === "string");
}

describe("every tool against the demo seed", () => {
  test("yt_list_channels", () => {
    const r = ok("yt_list_channels");
    assert.equal(r.count, 2);
    const demo = r.channels.find((x: { alias: string }) => x.alias === "demo");
    assert.equal(demo.id, FAKE_CHANNEL_ID);
    assert.equal(demo.videoCount, 8);
    assert.equal(demo.dataThrough, "2026-11-30");
    assert.equal(demo.lastRun.status, "done");
    assert.deepEqual(Object.keys(demo).sort(), [
      "alias",
      "capturedAt",
      "dataThrough",
      "handle",
      "id",
      "lastRun",
      "title",
      "videoCount",
    ]);
  });

  test("yt_channel_overview: totals with the previous period, lifetime, top videos, units, freshness", () => {
    const r = ok("yt_channel_overview", { channel: "demo" });
    assert.deepEqual(r.period, {
      from: "2026-11-03",
      to: "2026-11-30",
      days: 28,
      previous: { from: "2026-10-06", to: "2026-11-02" },
    });
    assert.equal(r.daysWithData, 28);
    const views = r.totals.EXTERNAL_VIEWS;
    assert.ok(views.value > 0 && views.previous > 0);
    assert.equal(views.change, views.value - views.previous);
    assert.equal(r.units.EXTERNAL_WATCH_TIME, "hours");
    assert.equal(r.units.AVERAGE_WATCH_TIME, "seconds");
    assert.equal(r.units.VIDEO_THUMBNAIL_IMPRESSIONS_VTR, "percent");
    const avg = r.totals.AVERAGE_WATCH_TIME.value;
    const hours = r.totals.EXTERNAL_WATCH_TIME.value;
    assert.ok(Math.abs(avg - (hours * 3600) / views.value) < 1, "average view duration is watch time over views");
    assert.ok(r.totals.VIDEO_THUMBNAIL_IMPRESSIONS_VTR.value < 100);
    assert.equal(r.topVideos.length, 8, "8 videos, fewer than the default 10");
    assert.ok(r.topVideos[0].values.EXTERNAL_VIEWS >= r.topVideos[1].values.EXTERNAL_VIEWS);
    assert.ok(r.lifetime.values.EXTERNAL_VIEWS >= views.value);
    assertFreshness(r.freshness);

    const custom = ok("yt_channel_overview", {
      channel: FAKE_CHANNEL_ID,
      start: "2026-11-01",
      end: "2026-11-07",
      top: 2,
    });
    assert.equal(custom.period.days, 7);
    assert.deepEqual(custom.period.previous, { from: "2026-10-25", to: "2026-10-31" });
    assert.equal(custom.topVideos.length, 2);
    assert.equal(ok("yt_channel_overview", { channel: "demo", days: 7 }).period.from, "2026-11-24");
  });

  test("yt_daily_series: days, weeks, months, a video, caps", () => {
    const day = ok("yt_daily_series", { channel: "demo", days: 7, metrics: ["EXTERNAL_VIEWS", "EXTERNAL_WATCH_TIME"] });
    assert.equal(day.points.length, 7);
    assert.equal(day.points[0].day, "2026-11-24");
    assert.deepEqual(Object.keys(day.points[0].values), ["EXTERNAL_VIEWS", "EXTERNAL_WATCH_TIME"]);
    assert.equal(day.units.EXTERNAL_WATCH_TIME, "hours");
    const week = ok("yt_daily_series", { channel: "demo", days: 28, granularity: "week" });
    assert.ok(week.points.length >= 4 && week.points.length <= 5);
    const sum = week.points.reduce(
      (s: number, p: { values: { EXTERNAL_VIEWS: number } }) => s + p.values.EXTERNAL_VIEWS,
      0,
    );
    assert.equal(sum, week.periodTotals.EXTERNAL_VIEWS);
    const month = ok("yt_daily_series", {
      channel: "demo",
      start: "2026-10-01",
      end: "2026-11-30",
      granularity: "month",
    });
    assert.deepEqual(
      month.points.map((p: { start: string; end: string }) => [p.start, p.end]),
      [
        ["2026-10-01", "2026-10-31"],
        ["2026-11-01", "2026-11-30"],
      ],
    );
    const video = ok("yt_daily_series", { video: "FakeVid0001", days: 14 });
    assert.equal(video.scope.type, "video");
    assert.equal(video.scope.channelId, FAKE_CHANNEL_ID);
    fails("yt_daily_series", { channel: "demo", metrics: ["NOT_A_METRIC"] }, /yt_describe_metrics/);
    fails("yt_daily_series", { channel: "demo", metrics: ["A", "B", "C", "D", "E", "F", "G"] }, /at most 6 items/);
    fails("yt_daily_series", { video: "FakeVid0001", channel: "fixtures" }, /another channel/);
    fails("yt_daily_series", { channel: "demo", start: "2026-11-01" }, /both start and end/);
    fails("yt_daily_series", { channel: "demo", start: "2026-11-05", end: "2026-11-01" }, /not be after/);
    fails("yt_daily_series", { channel: "demo", start: "2026-02-30", end: "2026-03-01" }, /not a calendar day/);
    fails("yt_daily_series", { channel: "demo", start: "11/01/2026", end: "2026-11-02" }, /YYYY-MM-DD/);
    fails("yt_daily_series", { channel: "demo", days: 4000 }, /at most 3660/);
    fails("yt_daily_series", { channel: "demo", days: 7, start: "2026-11-01", end: "2026-11-02" }, /not both/);
  });

  test("yt_daily_series refuses more than the point cap", () => {
    const r = c.call("yt_daily_series", { channel: "fixtures", start: "2016-01-01", end: "2026-01-01" });
    assert.ok(r.isError || r.json.points.length <= CAPS.seriesPoints);
  });

  test("yt_list_videos: lifetime, a period, search, sort, kind, paging", () => {
    const life = ok("yt_list_videos", { channel: "demo" });
    assert.equal(life.basis, "lifetime_totals");
    assert.equal(life.total, 8);
    const dates = life.videos.map((v: { publishedAt: string }) => v.publishedAt);
    assert.deepEqual(dates, [...dates].sort().reverse(), "newest first");
    assert.ok(life.videos[0].asOf);
    assert.equal(life.units.VIDEO_THUMBNAIL_IMPRESSIONS_VTR, "percent");
    const period = ok("yt_list_videos", { channel: "demo", days: 28, limit: 3 });
    assert.equal(period.basis, "period_sums");
    assert.equal(period.returned, 3);
    assert.equal(period.sort, "views");
    const v = period.videos.map((x: { values: { EXTERNAL_VIEWS: number } }) => x.values.EXTERNAL_VIEWS);
    assert.deepEqual(
      v,
      [...v].sort((a, b) => b - a),
    );
    const title = life.videos[0].title as string;
    const found = ok("yt_list_videos", { channel: "demo", search: title.slice(0, 8).toUpperCase() });
    assert.ok(found.videos.some((x: { title: string }) => x.title === title));
    assert.equal(ok("yt_list_videos", { channel: "demo", search: "zzzz no such title" }).total, 0);
    const page = ok("yt_list_videos", { channel: "demo", sort: "title", limit: 2, offset: 2 });
    assert.equal(page.returned, 2);
    assert.equal(page.offset, 2);
    for (const kind of ["video", "short"]) {
      const k = ok("yt_list_videos", { channel: "demo", kind });
      assert.ok(k.videos.every((x: { kind: string }) => x.kind === kind));
    }
    fails("yt_list_videos", { channel: "demo", limit: CAPS.videos + 1 }, /at most 100/);
    fails("yt_list_videos", { channel: "demo", sort: "likes" }, /must be one of/);
  });

  test("yt_video_summary", () => {
    const r = ok("yt_video_summary", { video: "FakeVid0001" });
    assert.equal(r.video.id, "FakeVid0001");
    assert.equal(typeof r.video.durationSeconds, "number");
    assert.ok(r.lifetime.values.EXTERNAL_VIEWS > 0);
    assert.equal(r.period.days, 28);
    assert.ok(r.totals.EXTERNAL_VIEWS.value > 0);
    assert.ok(r.breakdowns.length > 0);
    for (const b of r.breakdowns) assert.ok(b.top.length <= 5);
    assert.ok(r.retention.watchingPercent.at50Percent > 0);
    assert.equal(typeof r.comments.unanswered, "number");
    assertFreshness(r.freshness);
    fails("yt_video_summary", { video: "AAAAAAAAAAA" }, /Unknown video "AAAAAAAAAAA".*yt_list_videos/);
    fails("yt_video_summary", { video: "short" }, /wrong shape/);
    fails("yt_video_summary", {}, /video is required/);
  });

  test("yt_retention_curve: downsampled, positions in seconds and percent", () => {
    const r = ok("yt_retention_curve", { video: "FakeVid0001", points: 11 });
    assert.equal(r.returnedPoints, 11);
    assert.ok(r.storedPoints >= 11);
    assert.equal(r.points[0].positionPercent, 0);
    assert.equal(r.points.at(-1).positionPercent, 100);
    for (const p of r.points) assert.ok(p.watchingPercent >= 0 && p.watchingPercent <= 200);
    assert.equal(ok("yt_retention_curve", { video: "FakeVid0001" }).returnedPoints, Math.min(50, r.storedPoints));
    fails("yt_retention_curve", { video: "FakeVid0001", points: CAPS.retentionPoints + 1 }, /at most 200/);
    fails("yt_retention_curve", { video: "FakeVid0001", snapshot: "2020-01-01" }, /No retention curve was captured/);
  });

  test("yt_traffic_sources and yt_traffic_source_details", () => {
    const r = ok("yt_traffic_sources", { channel: "demo" });
    assert.ok(r.sources.length > 0);
    const share = r.sources.reduce((s: number, x: { viewsSharePercent: number }) => s + x.viewsSharePercent, 0);
    assert.ok(Math.abs(share - 100) < 1);
    const withDetails = r.sources.find((s: { hasDetails: boolean }) => s.hasDetails);
    assert.ok(withDetails, "a source with detail rows");
    const d = ok("yt_traffic_source_details", { channel: "demo", source: withDetails.sourceType, limit: 2 });
    assert.ok(d.returned <= 2);
    assert.equal(d.source.type, withDetails.sourceType);
    assert.ok(d.total >= d.returned);
    const v = ok("yt_traffic_sources", { video: "FakeVid0001" });
    assert.equal(v.scope.id, "FakeVid0001");
    fails("yt_traffic_source_details", { channel: "demo", source: "NOT_A_SOURCE" }, /No detail rows/);
    fails("yt_traffic_source_details", { channel: "demo", source: "YT_SEARCH", limit: 101 }, /at most 100/);
    fails("yt_traffic_sources", { channel: "demo", period: "nope" }, /stored periods/);
  });

  test("yt_audience: breakdowns, lists, online times, filters and caps", () => {
    const r = ok("yt_audience", { channel: "demo", limit: 3 });
    assert.ok(r.breakdowns.length > 0);
    assert.ok(r.breakdowns.every((b: { dimension: string }) => b.dimension !== "TRAFFIC_SOURCE_TYPE"));
    for (const b of r.breakdowns) assert.ok(b.rows.length <= 3);
    assert.ok(Array.isArray(r.lists));
    const one = ok("yt_audience", { channel: "demo", section: "breakdowns", dimension: r.breakdowns[0].dimension });
    assert.ok(one.breakdowns.every((b: { dimension: string }) => b.dimension === r.breakdowns[0].dimension));
    assert.equal(one.lists, undefined);
    const times = ok("yt_audience", { channel: "demo", section: "online_times" });
    assert.ok("onlineTimes" in times);
    if (times.onlineTimes) for (const d of times.onlineTimes.days) assert.equal(d.byHour.length, 24);
    if (r.lists.length) {
      const card = ok("yt_audience", { channel: "demo", section: "lists", card: r.lists[0].card, limit: 1 });
      assert.ok(
        card.lists.every((l: { card: string; rows: unknown[] }) => l.card === r.lists[0].card && l.rows.length <= 1),
      );
    }
    fails("yt_audience", { channel: "demo", dimension: "NOT_STORED" }, /No NOT_STORED breakdown/);
    fails("yt_audience", { channel: "demo", limit: CAPS.audienceRows + 1 }, /at most 50/);
  });

  test("yt_comments: newest first, filters, names on by default and off on request, capped", () => {
    const all = ok("yt_comments", { channel: "demo", days: 0, limit: CAPS.comments });
    assert.equal(all.range, "all stored comments");
    assert.ok(all.returned > 0 && all.returned <= CAPS.comments);
    assert.ok(all.threads.some((t: { author?: string }) => typeof t.author === "string"));
    const times = all.threads.map((t: { publishedAt: string | null }) => t.publishedAt ?? "");
    assert.deepEqual(times, [...times].sort().reverse());
    const anon = ok("yt_comments", { channel: "demo", days: 0, limit: CAPS.comments, omitAuthorNames: true });
    const text = JSON.stringify(anon);
    assert.doesNotMatch(text, /"author":/, "no author on threads or replies");
    assert.equal(anon.returned, all.returned);
    const unanswered = ok("yt_comments", { channel: "demo", days: 0, unanswered: true });
    assert.ok(unanswered.threads.every((t: { answered: boolean; byChannel: boolean }) => !t.answered && !t.byChannel));
    const questions = ok("yt_comments", { channel: "demo", days: 0, questions: true });
    assert.ok(questions.threads.every((t: { text: string }) => t.text.includes("?")));
    const onVideo = all.threads.find((t: { on: { id: string | null } }) => t.on.id)?.on.id as string;
    const filtered = ok("yt_comments", { channel: "demo", days: 0, video: onVideo });
    assert.ok(filtered.threads.every((t: { on: { id: string } }) => t.on.id === onVideo));
    const noReplies = ok("yt_comments", { channel: "demo", days: 0, includeReplies: false });
    assert.ok(noReplies.threads.every((t: object) => !("replies" in t)));
    assert.equal(ok("yt_comments", { channel: "demo", days: 0, search: "zzzz-no-such-text" }).total, 0);
    fails("yt_comments", { channel: "demo", limit: CAPS.comments + 1 }, /at most 50/);
    fails("yt_comments", { channel: "demo", video: "AAAAAAAAAAA" }, /No comments are stored on "AAAAAAAAAAA"/);
    fails("yt_comments", { channel: "demo", search: "x".repeat(101) }, /at most 100 characters/);
  });

  test("yt_capture_status", () => {
    const r = ok("yt_capture_status");
    assert.equal(r.channels.length, 2);
    assert.ok(r.runs.length >= 2 && r.runs.length <= 10);
    for (const run of r.runs)
      assert.ok(["done", "partial", "failed", "cancelled", "needs_login", "running", "planned"].includes(run.status));
    const one = ok("yt_capture_status", { channel: "fixtures", limit: 1 });
    assert.equal(one.channels[0].id, FIXTURE_CHANNEL_ID);
    assert.equal(one.runs.length, 1);
    assert.equal(one.runs[0].channelId, FIXTURE_CHANNEL_ID);
    fails("yt_capture_status", { limit: CAPS.runs + 1 }, /at most 50/);
  });

  test("yt_describe_metrics", () => {
    const r = ok("yt_describe_metrics");
    const views = r.metrics.find((m: { key: string }) => m.key === "EXTERNAL_VIEWS");
    assert.deepEqual(views, { key: "EXTERNAL_VIEWS", label: "Views", unit: "count", addedUpOverPeriods: true });
    assert.equal(r.metrics.find((m: { key: string }) => m.key === "EXTERNAL_WATCH_TIME").unit, "hours");
    assert.ok(r.dimensions.some((d: { key: string }) => d.key === "COUNTRY"));
    assert.ok(r.trafficSources.some((s: { type: string }) => s.type === "YT_SEARCH"));
  });
});

describe("unknown ids and missing choices", () => {
  test("an unknown channel names the tool that lists the valid ones", () => {
    for (const name of [
      "yt_channel_overview",
      "yt_daily_series",
      "yt_list_videos",
      "yt_traffic_sources",
      "yt_audience",
      "yt_comments",
      "yt_capture_status",
    ])
      fails(name, { channel: "no-such-channel" }, /Unknown channel "no-such-channel"\. Call yt_list_channels/);
  });

  test("an unknown video names yt_list_videos", () => {
    for (const name of ["yt_daily_series", "yt_video_summary", "yt_retention_curve", "yt_traffic_sources"])
      fails(name, { video: "Zz_-0123456" }, /Unknown video "Zz_-0123456"\. Call yt_list_videos/);
    fails("yt_traffic_source_details", { video: "Zz_-0123456", source: "YT_SEARCH" }, /Call yt_list_videos/);
  });

  test("with several channels stored, a tool that needs one asks for it", () => {
    fails("yt_channel_overview", {}, /Several channels are stored; pass channel \(one of demo, fixtures\)/);
  });
});

describe("one channel, no data, no database", () => {
  test("with one channel stored, channel may be left out", async () => {
    const solo = await demoHome({ fixtures: false });
    const s = client(solo);
    try {
      const r = s.call("yt_channel_overview");
      assert.equal(r.isError, false, r.text);
      assert.equal(r.json.channel.alias, "demo");
    } finally {
      s.close();
      rmSync(solo, { recursive: true, force: true });
    }
  });

  test("a home without a database is a tool error that names no path", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const empty = mkdtempSync(join(tmpdir(), "plaudo-yt-mcp-empty-"));
    const s = client(empty);
    try {
      const r = s.call("yt_list_channels");
      assert.equal(r.isError, true);
      assert.match(r.text, /No plaudo-yt database exists yet/);
      assert.ok(!r.text.includes(empty));
      const { existsSync } = await import("node:fs");
      assert.equal(existsSync(join(empty, "db.sqlite")), false, "the database is never created");
    } finally {
      s.close();
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
