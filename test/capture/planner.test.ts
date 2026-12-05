import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  allDetailSources,
  backfillFloor,
  buildScope,
  type CaptureScope,
  chunkRange,
  daysPerChunk,
  estimateRequests,
  fullDimensions,
  HISTORY_FLOOR,
  incrementalStart,
  type PlannedItem,
  type PlannedJoin,
  planChannelPhase,
  planDetailPhase,
  planVideoPhase,
  presetShape,
  publishStartDay,
  STANDARD_DIMENSIONS,
  selectVideos,
  UNRELIABLE_RANGE_METRICS,
} from "../../src/core/capture/index.ts";
import { checkCompatibility, DETAIL_SOURCE_TYPES } from "../../src/core/catalog/index.ts";
import { MAX_NODES_PER_REQUEST } from "../../src/core/query/batch.ts";
import { metricName } from "../../src/core/query/builder.ts";

const CH = "UCFakeChannel00000000001";
const TODAY = "2026-11-30";
const known = [
  { id: "FakeVid0001", publishedAt: "2026-06-01T10:00:00Z" },
  { id: "FakeVid0002", publishedAt: "2026-11-20T10:00:00Z" },
  { id: "FakeVid0003", publishedAt: "2026-11-25T10:00:00Z" },
];

function resolved(preset: CaptureScope["preset"], extra: Partial<CaptureScope> = {}): CaptureScope {
  const base = { ...buildScope({ preset }, TODAY), ...extra };
  return {
    ...base,
    resolved: {
      channelDailyFrom: "2026-05-31",
      videoDailyFrom: "2026-05-31",
      videoCount: known.length,
      selected: selectVideos(known, base),
    },
  };
}

function allItems(scope: CaptureScope): PlannedItem[] {
  return [
    ...planChannelPhase(scope, CH),
    ...planVideoPhase(scope, CH),
    ...planDetailPhase(scope, CH, allDetailSources(scope)),
  ];
}

const joins = (items: PlannedItem[]) => items.filter((i): i is PlannedJoin => i.type === "join");
const steps = (items: PlannedItem[]) => items.map((i) => `${i.task.entityType}:${i.task.step}`);

describe("dates", () => {
  test("the floor is the history floor unless capped", () => {
    assert.equal(backfillFloor(TODAY), HISTORY_FLOOR);
    assert.equal(backfillFloor(TODAY, 30), "2026-11-01");
  });

  test("a publish timestamp starts one day early", () => {
    assert.equal(publishStartDay("2026-11-20T23:30:00Z"), "2026-11-19");
    assert.equal(publishStartDay(null), null);
  });

  test("the first run starts at the first day, later runs at the last stored day minus the overlap", () => {
    const base = { today: TODAY, floor: "2026-01-01" };
    assert.equal(incrementalStart({ ...base, lastStored: null, firstDay: "2026-03-04" }), "2026-03-04");
    assert.equal(incrementalStart({ ...base, lastStored: null, firstDay: null }), "2026-01-01");
    assert.equal(incrementalStart({ ...base, lastStored: "2026-11-28", firstDay: "2026-03-04" }), "2026-11-25");
    assert.equal(incrementalStart({ ...base, lastStored: null, firstDay: "2025-01-01" }), "2026-01-01");
    assert.equal(incrementalStart({ ...base, lastStored: "2027-01-10", firstDay: null }), TODAY);
  });

  test("chunks cover the range without gaps and fit one page", () => {
    const c = chunkRange("2026-11-01", "2026-11-30", daysPerChunk(400));
    assert.equal(daysPerChunk(400), 12);
    assert.deepEqual(c[0], { from: "2026-11-01", to: "2026-11-12" });
    assert.deepEqual(c.at(-1), { from: "2026-11-25", to: "2026-11-30" });
    assert.equal(c.length, 3);
    assert.deepEqual(chunkRange("2026-11-02", "2026-11-01", 5), []);
    assert.equal(daysPerChunk(9000), 1);
  });
});

describe("video selection", () => {
  const scope = { preset: "quick" as const, today: TODAY, floor: HISTORY_FLOOR };
  test("default: videos of the last 28 days, newest first", () => {
    assert.deepEqual(
      selectVideos(known, { ...scope, selection: {} }).map((v) => v.id),
      ["FakeVid0003", "FakeVid0002"],
    );
  });
  test("--latest, --since and --video", () => {
    assert.deepEqual(
      selectVideos(known, { ...scope, selection: { latest: 1 } }).map((v) => v.id),
      ["FakeVid0003"],
    );
    assert.deepEqual(
      selectVideos(known, { ...scope, selection: { since: "2026-11-21" } }).map((v) => v.id),
      ["FakeVid0003"],
    );
    const picked = selectVideos(known, { ...scope, selection: { videos: ["FakeVid0001", "not-an-id"] } });
    assert.deepEqual(picked, [{ id: "FakeVid0001", from: "2026-05-31" }]);
  });
  test("no recent videos: the newest three; the channel preset selects none", () => {
    const old = known.map((v) => ({ ...v, publishedAt: "2025-01-01T00:00:00Z" }));
    assert.equal(selectVideos(old, { ...scope, selection: {} }).length, 3);
    assert.equal(selectVideos(known, { ...scope, preset: "channel", selection: {} }).length, 0);
  });
  test("--max-videos caps the list", () => {
    assert.equal(selectVideos(known, { ...scope, selection: { latest: 3, maxVideos: 2 } }).length, 2);
  });
});

describe("planner", () => {
  test("channel: totals, breakdowns, video list and daily series, nothing per video", () => {
    const items = allItems(resolved("channel"));
    const s = steps(items);
    assert.ok(s.includes("CHANNEL:videos:lifetime"));
    assert.ok(s.includes("CHANNEL:totals:lifetime"));
    assert.ok(s.includes("CHANNEL:totals:28d"));
    for (const d of STANDARD_DIMENSIONS) assert.ok(s.includes(`CHANNEL:dim:${d}:28d`), d);
    assert.ok(s.some((x) => x.startsWith("CHANNEL:daily:")));
    assert.ok(s.some((x) => x.startsWith("CHANNEL:videos:daily:")));
    assert.equal(
      items.filter((i) => i.task.entityType === "VIDEO").length,
      0,
      "no per-video steps in the channel preset",
    );
    assert.equal(items.filter((i) => i.type === "insight").length, 0);
  });

  test("quick adds the four insight tabs per selected video", () => {
    const items = allItems(resolved("quick"));
    const insights = items.filter((i) => i.type === "insight");
    assert.equal(insights.length, 2 * 4);
    assert.equal(joins(items).filter((j) => j.task.entityType === "VIDEO").length, 0);
  });

  test("standard adds per-video breakdowns and traffic details", () => {
    const items = allItems(resolved("standard"));
    const s = steps(items);
    for (const d of STANDARD_DIMENSIONS) assert.ok(s.includes(`VIDEO:dim:${d}:lifetime`), d);
    assert.ok(s.includes("VIDEO:detail:YT_SEARCH:lifetime"));
    assert.ok(s.includes("CHANNEL:detail:YT_SEARCH:28d"));
  });

  test("full asks for every probed breakdown", () => {
    const shape = presetShape("full");
    assert.deepEqual(shape.channelDimensions, fullDimensions());
    assert.ok(fullDimensions().length > STANDARD_DIMENSIONS.length);
    assert.ok(!fullDimensions().includes("DAY"));
    assert.ok(!fullDimensions().includes("VIDEO"));
  });

  test("every planned spec is compatible, and never asks for the viewer metrics that read zero on custom ranges", () => {
    for (const preset of ["channel", "quick", "standard", "full"] as const)
      for (const j of joins(allItems(resolved(preset)))) {
        const names = j.spec.metrics.map(metricName);
        const c = checkCompatibility(j.spec.dimensions, names);
        assert.equal(c.status, "valid", `${preset} ${j.spec.id}: ${c.reasons.join("; ")}`);
        for (const m of names) assert.ok(!UNRELIABLE_RANGE_METRICS.has(m), `${j.spec.id} asks for ${m}`);
        assert.ok((j.spec.limit ?? 0) <= 5000);
      }
  });

  test("spec ids are unique", () => {
    const ids = joins(allItems(resolved("full"))).map((j) => j.spec.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  test("details only for source types with views", () => {
    const scope = resolved("standard");
    const items = planDetailPhase(scope, CH, {
      channel: ["YT_SEARCH", "BROWSE"],
      videos: new Map([["FakeVid0003", ["YT_RELATED"]]]),
    });
    assert.deepEqual(steps(items), ["CHANNEL:detail:YT_SEARCH:28d", "VIDEO:detail:YT_RELATED:lifetime"]);
    const related = items[1] as PlannedJoin;
    assert.deepEqual(related.spec.lookups, ["traffic_sources", "videos"]);
    assert.equal(related.spec.restricts?.length, 2);
    assert.ok(DETAIL_SOURCE_TYPES.includes("YT_SEARCH"));
  });

  test("--from/--to replaces lifetime and 28 days with one custom period", () => {
    const scope = resolved("standard", { custom: { from: "2026-11-01", to: "2026-11-15" } });
    const s = steps(allItems(scope));
    assert.ok(s.includes("CHANNEL:totals:2026-11-01..2026-11-15"));
    assert.ok(!s.some((x) => x.includes(":28d") || (x.endsWith(":lifetime") && !x.startsWith("CHANNEL:videos:"))));
    assert.ok(s.includes("CHANNEL:daily:2026-11-01..2026-11-15"));
  });

  test("the request estimate packs light specs 25 to a request", () => {
    const items = planChannelPhase(resolved("full"), CH);
    const e = estimateRequests(items);
    assert.equal(e.specs, items.length);
    assert.ok(e.joinRequests >= Math.ceil(items.length / MAX_NODES_PER_REQUEST));
    assert.ok(e.joinRequests < items.length / 4);
    assert.equal(e.total, e.joinRequests);
  });

  test("channel analytics tabs: audience in channel, three tabs in quick, research from standard, content variants in full", () => {
    const tabs = (preset: CaptureScope["preset"]) =>
      allItems(resolved(preset))
        .filter((i) => i.type === "channel_insight")
        .map((i) => `${i.task.entityType}:${i.task.step}`);
    assert.deepEqual(tabs("channel"), ["CHANNEL:insight:audience"]);
    assert.deepEqual(tabs("quick"), [
      "CHANNEL:insight:overview",
      "CHANNEL:insight:content",
      "CHANNEL:insight:audience",
    ]);
    assert.deepEqual(tabs("standard"), [...tabs("quick"), "CHANNEL:insight:research"]);
    assert.deepEqual(tabs("full"), [
      ...tabs("standard"),
      "CHANNEL:insight:content:all",
      "CHANNEL:insight:content:videos",
    ]);
    assert.deepEqual(
      presetShape("standard").channelTabs.map((t) => t.tab),
      ["overview", "content", "audience", "research"],
    );
  });

  test("the estimate counts the research tab as two requests", () => {
    const items = allItems(resolved("standard")).filter((i) => i.type === "channel_insight");
    assert.equal(estimateRequests(items).insightRequests, 5);
    assert.equal(estimateRequests(items).joinRequests, 0);
  });

  test("comments: one paged task per run, 5 pages in quick, 15 in standard, 30 in full, none in channel", () => {
    const pages = (preset: CaptureScope["preset"]) =>
      allItems(resolved(preset))
        .filter((i) => i.type === "comments")
        .map((i) => (i.type === "comments" ? `${i.task.kind}:${i.task.entityType}:${i.maxPages}` : ""));
    assert.deepEqual(pages("channel"), []);
    assert.deepEqual(pages("quick"), ["read:comments:CHANNEL:5"]);
    assert.deepEqual(pages("standard"), ["read:comments:CHANNEL:15"]);
    assert.deepEqual(pages("full"), ["read:comments:CHANNEL:30"]);
    const e = estimateRequests(allItems(resolved("standard")).filter((i) => i.type === "comments"));
    assert.deepEqual(
      { comments: e.commentRequests, total: e.total },
      { comments: presetShape("standard").commentPages, total: 15 },
    );
  });

  test("buildScope rejects bad ranges", () => {
    assert.throws(() => buildScope({ preset: "quick", custom: { from: "2026-11-10", to: "2026-11-01" } }, TODAY));
    assert.throws(() => buildScope({ preset: "quick", custom: { from: "2026-11-10", to: "2026-12-30" } }, TODAY));
    assert.throws(() => buildScope({ preset: "quick", selection: { since: "yesterday" } }, TODAY));
  });
});
