import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ParseError } from "../../src/core/parsers/errors.ts";
import { classifyQuery, parseJoinNode } from "../../src/core/parsers/join.ts";
import { parseResultTable } from "../../src/core/parsers/table.ts";
import { PARSER_SET_VERSION, PARSER_VERSIONS } from "../../src/core/parsers/versions.ts";
import { buildQuery, dateRange, trafficSourceRestrict, videoRestrict } from "../../src/core/query/builder.ts";
import { fixture, type JoinFixture, nodeOf } from "../support/helpers.ts";

const range = dateRange("2026-11-01", "2026-11-03");
const q = (dimensions: string[], restricts = [videoRestrict(["FakeVid0001"])]) =>
  buildQuery({ id: "x", dimensions, metrics: ["EXTERNAL_VIEWS"], range, restricts });

describe("parseResultTable", () => {
  test("reads day ids as ISO days, units per metric, undefined values as null", () => {
    const t = parseResultTable(
      {
        dimensionColumns: [{ dimension: { type: "DAY" }, dateIds: { values: [20261101, 20261102] } }],
        metricColumns: [
          {
            metric: { type: "EXTERNAL_VIEWS", includeTotal: true },
            counts: { values: [5, 0], total: 5 },
            undefinedValueIndices: [1],
          },
          { metric: { type: "AVERAGE_WATCH_PERCENTAGE" }, percentages: { values: [41.5, 38] } },
        ],
      },
      "t",
    );
    assert.equal(t.rowCount, 2);
    assert.deepEqual(t.dimensions[0], { type: "DAY", kind: "day", values: ["2026-11-01", "2026-11-02"] });
    assert.deepEqual(
      t.metrics.map((m) => [m.key, m.unit, m.values, m.total]),
      [
        ["EXTERNAL_VIEWS", "counts", [5, null], 5],
        ["AVERAGE_WATCH_PERCENTAGE", "percentages", [41.5, 38], null],
      ],
    );
  });

  test("an empty table has no rows", () => {
    const t = parseResultTable(
      {
        dimensionColumns: [{ dimension: { type: "COUNTRY" }, strings: {} }],
        metricColumns: [{ metric: { type: "EXTERNAL_VIEWS" }, counts: {} }],
      },
      "t",
    );
    assert.equal(t.rowCount, 0);
  });

  test("mismatched column lengths are a parse error with the field path", () => {
    assert.throws(
      () =>
        parseResultTable(
          {
            dimensionColumns: [{ dimension: { type: "COUNTRY" }, strings: { values: ["US", "GB"] } }],
            metricColumns: [{ metric: { type: "EXTERNAL_VIEWS" }, counts: { values: [1] } }],
          },
          "value.resultTable",
        ),
      (e: unknown) => e instanceof ParseError && /value\.resultTable/.test(e.path),
    );
  });
});

describe("classifyQuery", () => {
  test("decides the shape from dimensions and restricts", () => {
    assert.deepEqual(classifyQuery(q([])), { kind: "totals", entity: { type: "VIDEO", id: "FakeVid0001" } });
    assert.deepEqual(classifyQuery(q(["DAY"], [])), { kind: "daily", entity: { type: "CHANNEL", id: null } });
    assert.deepEqual(classifyQuery(q(["COUNTRY"])).kind, "breakdown");
    assert.deepEqual(classifyQuery(q(["DAY", "TRAFFIC_SOURCE_TYPE"])), {
      kind: "breakdown_daily",
      entity: { type: "VIDEO", id: "FakeVid0001" },
      dimension: "TRAFFIC_SOURCE_TYPE",
    });
    assert.deepEqual(classifyQuery(q(["VIDEO"], [])), { kind: "per_video_totals" });
    assert.deepEqual(classifyQuery(q(["DAY", "VIDEO"], [])), { kind: "per_video_daily" });
    assert.deepEqual(
      classifyQuery(
        q(["TRAFFIC_SOURCE_DETAIL"], [videoRestrict(["FakeVid0001"]), trafficSourceRestrict(["YT_SEARCH"])]),
      ),
      {
        kind: "traffic_details",
        entity: { type: "VIDEO", id: "FakeVid0001" },
        sourceType: "YT_SEARCH",
      },
    );
    assert.equal(classifyQuery(q([], [videoRestrict(["FakeVid0001", "FakeVid0002"])])).kind, "unsupported");
    assert.equal(classifyQuery(q(["COUNTRY", "DEVICE_PLATFORM_TYPE"])).kind, "unsupported");
  });
});

describe("parseJoinNode on recorded answers", () => {
  const totalsDaily = fixture<JoinFixture>("join/video-totals-daily");

  test("totals: one record per entity with every metric and its unit", () => {
    const { query, value, lookups } = nodeOf(totalsDaily, "0__TOTALS");
    const p = parseJoinNode(query, value, lookups);
    assert.equal(p.shape.kind, "totals");
    assert.equal(p.totals.length, 1);
    assert.equal(p.totals[0]?.entity.type, "VIDEO");
    assert.match(p.totals[0]?.entity.id ?? "", /^FakeVid\d{4}$/);
    assert.equal(p.units.EXTERNAL_WATCH_TIME, "milliseconds");
    assert.equal(p.units.VIDEO_THUMBNAIL_IMPRESSIONS_VTR, "percentages");
    assert.ok((p.totals[0]?.values.find((v) => v.metric === "EXTERNAL_VIEWS")?.value ?? 0) > 0);
    assert.equal(p.parserVersion, PARSER_SET_VERSION);
  });

  test("daily: one record per day and metric, the range from the query", () => {
    const { query, value } = nodeOf(totalsDaily, "1__DAILY");
    const p = parseJoinNode(query, value);
    const days = new Set(p.daily.map((d) => d.day));
    const metrics = new Set(p.daily.map((d) => d.metric));
    assert.equal(p.daily.length, days.size * metrics.size);
    assert.ok([...days].every((d) => d >= p.range.start && d <= p.range.end));
    assert.ok(
      p.daily.some((d) => d.value === null),
      "undefined values come back as null",
    );
  });

  test("breakdowns keep Studio's row order as rank", () => {
    const f = fixture<JoinFixture>("join/video-breakdowns");
    const { query, value } = nodeOf(f, "0__BD_TRAFFIC_SOURCE_TYPE");
    const p = parseJoinNode(query, value);
    assert.equal(p.shape.kind, "breakdown");
    assert.deepEqual(
      p.breakdowns.map((b) => b.rank),
      p.breakdowns.map((_, i) => i + 1),
    );
    assert.ok(p.breakdowns.every((b) => /^[A-Z_]+$/.test(b.dimensionValue)));
    const empty = parseJoinNode(nodeOf(f, "4__BD_VIEWER_GENDER").query, nodeOf(f, "4__BD_VIEWER_GENDER").value);
    assert.equal(empty.breakdowns.length, 0);
  });

  test("per-day breakdowns land in daily records with the dimension value", () => {
    const f = fixture<JoinFixture>("join/video-traffic-daily");
    const p = parseJoinNode(nodeOf(f, "0__TSD").query, nodeOf(f, "0__TSD").value);
    assert.equal(p.shape.kind, "breakdown_daily");
    assert.ok(p.daily.length > 0 && p.daily.every((d) => d.dimension === "TRAFFIC_SOURCE_TYPE" && d.dimensionValue));
  });

  test("traffic details: search terms, and referring videos and channels labelled from side tables", () => {
    const f = fixture<JoinFixture>("join/detail-referrer-labels");
    const related = parseJoinNode(...(Object.values(nodeOf(f, "0__D")) as Parameters<typeof parseJoinNode>));
    assert.equal(related.shape.kind, "traffic_details");
    assert.ok(related.trafficDetails.length > 5);
    for (const d of related.trafficDetails) {
      assert.equal(d.sourceType, "YT_RELATED");
      assert.equal(d.detailKind, "video");
      assert.match(d.detail, /^FakeVid\d{4}$/);
      assert.ok(d.label, `label for ${d.detail}`);
    }
    assert.ok(related.videos.length > 0, "video metadata from the side table");
    const channel = parseJoinNode(...(Object.values(nodeOf(f, "1__D")) as Parameters<typeof parseJoinNode>));
    assert.equal(channel.trafficDetails[0]?.detailKind, "channel");
    assert.ok(channel.trafficDetails[0]?.label);
    const search = parseJoinNode(...(Object.values(nodeOf(f, "2__D")) as Parameters<typeof parseJoinNode>));
    assert.ok(search.trafficDetails.every((d) => d.detailKind === "search_term" && d.label === d.detail));
  });

  test("traffic details without side tables still parse, without labels", () => {
    const f = fixture<JoinFixture>("join/detail-search");
    const p = parseJoinNode(nodeOf(f, "0__DETAIL_YT_SEARCH").query, nodeOf(f, "0__DETAIL_YT_SEARCH").value);
    assert.ok(
      p.trafficDetails.length > 0 && p.trafficDetails.every((d) => d.sourceType === "YT_SEARCH" && d.label === null),
    );
  });

  test("per-video rows and place names", () => {
    const f = fixture<JoinFixture>("join/video-list-and-cities");
    const pv = parseJoinNode(...(Object.values(nodeOf(f, "0__PV")) as Parameters<typeof parseJoinNode>));
    assert.equal(pv.shape.kind, "per_video_totals");
    assert.ok(pv.totals.length > 1 && pv.totals.every((t) => t.entity.type === "VIDEO"));
    assert.ok(pv.videos.every((v) => v.title && v.publishedAt && v.durationS !== null));
    const city = parseJoinNode(...(Object.values(nodeOf(f, "1__CITY")) as Parameters<typeof parseJoinNode>));
    assert.equal(city.breakdowns.length, 0, "Studio answered the city request with an empty table");
  });

  test("city rows take their names from the places side table", () => {
    const p = parseJoinNode(
      q(["CITY"]),
      {
        resultTable: {
          dimensionColumns: [{ dimension: { type: "CITY" }, strings: { values: ["FakePlace0001"] } }],
          metricColumns: [{ metric: { type: "EXTERNAL_VIEWS" }, counts: { values: [3], total: 3 } }],
        },
      },
      { places: { getPlaces: { places: [{ placeId: "FakePlace0001", name: "Demo City" }] } } },
    );
    assert.deepEqual(
      p.breakdowns.map((b) => [b.dimensionValue, b.label]),
      [["FakePlace0001", "Demo City"]],
    );
  });

  test("a node without a result table is a parse error", () => {
    assert.throws(() => parseJoinNode(q([]), { failure: { errorCode: "INVALID_ARGUMENT" } }), ParseError);
  });

  test("every parser has a version", () => {
    assert.ok(Object.values(PARSER_VERSIONS).every((v) => Number.isInteger(v) && v >= 1));
  });
});
