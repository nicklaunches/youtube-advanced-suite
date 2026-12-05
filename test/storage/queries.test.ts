import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { Db } from "../../src/storage/db.ts";
import {
  CTR,
  channelOverview,
  dailyHistory,
  dbStats,
  IMPRESSIONS,
  listChannels,
  listVideos,
  retentionCurve,
  trafficSources,
  VIEWS,
  videoPage,
} from "../../src/storage/queries.ts";
import { channelViewerCards, viewerCards } from "../../src/storage/views.ts";
import { captureDemo, ingestFixtures, loadFixtures } from "../../src/testing/demo.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { FIXTURES_DIR, memDb } from "../support/helpers.ts";

const studio = new FakeStudio({ videoCount: 6, days: 30 });
let db: Db;

before(async () => {
  db = memDb();
  const summary = await captureDemo(db, studio);
  assert.deepEqual(summary.outcomes, { ok: summary.specs });
  assert.equal(summary.parseErrors, 0);
});

describe("dashboard queries", () => {
  test("channels and videos", () => {
    assert.deepEqual(
      listChannels(db).map((c) => [c.id, c.alias]),
      [[studio.channelId, "demo"]],
    );
    const videos = listVideos(db, studio.channelId);
    assert.equal(videos.length, 6);
    assert.ok(videos.every((v) => v.title && v.views !== null && v.impressions !== null && v.ctr !== null));
    assert.deepEqual(
      videos.map((v) => v.publishedAt),
      [...videos.map((v) => v.publishedAt)].sort().reverse(),
      "newest first",
    );
  });

  test("1. channel overview: totals per period and the daily series", () => {
    const o = channelOverview(db, "demo");
    assert.ok(o);
    assert.equal(o.videoCount, 6);
    assert.equal(o.lastRun?.status, "done");
    assert.deepEqual(o.totals.map((t) => t.period).sort(), ["28d", "lifetime"]);
    assert.equal(o.daily.length, 30);
    const sum = o.daily.reduce((s, d) => s + (d.values[VIEWS] ?? 0), 0);
    assert.ok(sum > 0);
    const filtered = channelOverview(db, studio.channelId, { from: studio.endDay, metrics: [VIEWS] });
    assert.deepEqual(
      filtered?.daily.map((d) => Object.keys(d.values)),
      [[VIEWS]],
    );
    assert.equal(channelOverview(db, "nope"), null);
  });

  test("2. video page: totals, daily, breakdowns and retention", () => {
    const p = videoPage(db, "FakeVid0002");
    assert.ok(p);
    assert.equal(p.video.title, studio.video("FakeVid0002")?.title);
    assert.equal(p.totals[0]?.period, "lifetime");
    assert.ok(p.daily.length > 0);
    assert.deepEqual(p.breakdowns.map((b) => b.dimension).sort(), ["COUNTRY", "TRAFFIC_SOURCE_TYPE"]);
    assert.equal(p.retention?.points.length, 100);
    assert.equal(videoPage(db, "FakeVid0999"), null);
  });

  test("3. retention curve with the video's length", () => {
    const r = retentionCurve(db, "FakeVid0003");
    assert.ok(r);
    assert.equal(r.durationS, studio.video("FakeVid0003")?.durationS);
    assert.equal(r.points[0]?.position, 0);
    assert.ok(Math.abs((r.points.at(-1)?.position ?? 0) - (r.durationS ?? 0)) < 1);
    assert.equal(r.identifiedBy, "explore_type");
  });

  test("4. traffic sources with search terms, impressions and CTR", () => {
    const t = trafficSources(db, "VIDEO", "FakeVid0001");
    assert.equal(t.period, "lifetime");
    assert.ok(t.sources.length >= 5);
    assert.ok(t.sources.every((s) => s.views !== null && s.impressions !== null && s.ctr !== null));
    assert.ok(
      t.details.YT_SEARCH?.every(
        (d) =>
          d.detailKind === "search_term" &&
          typeof d.values[IMPRESSIONS] === "number" &&
          typeof d.values[CTR] === "number",
      ),
    );
    const related = t.details.YT_RELATED ?? [];
    assert.ok(related.length > 0);
    assert.ok(
      related.filter((d) => d.detail.startsWith("FakeVid0")).every((d) => d.label),
      "own videos are labelled",
    );
    assert.deepEqual(
      related.map((d) => d.rank),
      [...related.map((d) => d.rank)].sort((a, b) => a - b),
    );
  });

  test("5. daily history across videos for one metric", () => {
    const h = dailyHistory(db, studio.channelId, { metric: VIEWS });
    assert.equal(h.days.length, 30);
    assert.equal(h.videos.length, 6);
    assert.ok(h.videos.every((v) => v.values.length === h.days.length));
    assert.deepEqual(
      h.videos.map((v) => v.total),
      [...h.videos.map((v) => v.total)].sort((a, b) => b - a),
    );
    const top = dailyHistory(db, studio.channelId, { limit: 2, from: h.days.at(-7) });
    assert.equal(top.videos.length, 2);
    assert.equal(top.days.length, 7);
  });

  test("stats", () => {
    const s = dbStats(db);
    assert.equal(s.path, ":memory:");
    assert.equal(s.rows.videos, 6);
    assert.ok(s.rawBytes.compressed > 0 && s.rawBytes.compressed < s.rawBytes.uncompressed);
    assert.equal(s.lastRun?.trigger, "demo");
  });
});

describe("viewer metrics from insight cards", () => {
  test("the recorded insight tabs carry unique viewers, and no new or returning viewer series", () => {
    const fx = memDb();
    ingestFixtures(fx, loadFixtures(FIXTURES_DIR));
    const cards = viewerCards(fx, "FakeVid9001");
    assert.deepEqual(
      cards.map((c) => c.metric),
      ["ESTIMATED_UNIQUE_VIEWERS"],
    );
    const [card] = cards;
    assert.equal(card?.tab, "audience");
    assert.equal(card?.timePeriod, "since_publish");
    assert.equal(card?.points.length, 33);
    assert.equal(
      fx
        .prepare("SELECT count(*) AS n FROM insight_series WHERE metric IN ('NEW_VIEWERS', 'RETURNING_VIEWERS')")
        .get<{ n: number }>()?.n,
      0,
    );
  });

  test("the overview lists each video's newest card point, one row per video and metric", () => {
    const cards = viewerCards(db, "FakeVid0001");
    assert.equal(cards.length, 1);
    assert.equal(cards[0]?.metric, "ESTIMATED_UNIQUE_VIEWERS");
    const rows = channelViewerCards(db, studio.channelId);
    assert.ok(rows.length > 0);
    assert.equal(new Set(rows.map((r) => r.videoId)).size, rows.length);
    for (const r of rows) assert.ok(r.latest && r.latest.y >= 0, r.videoId);
  });
});
