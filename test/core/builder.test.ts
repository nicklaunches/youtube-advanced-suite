import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  buildQuery,
  compileRequest,
  compileSpec,
  dateRange,
  nodeCount,
  type QuerySpec,
  QuerySpecError,
  trafficSourceRestrict,
  videoRestrict,
} from "../../src/core/query/builder.ts";

const range = dateRange("2026-11-01", "2026-11-28");

describe("dateRange", () => {
  test("turns an inclusive ISO range into day ids with an exclusive end", () => {
    assert.deepEqual(range, { inclusiveStart: 20261101, exclusiveEnd: 20261129 });
    assert.deepEqual(dateRange("2026-12-31", "2026-12-31"), { inclusiveStart: 20261231, exclusiveEnd: 20270101 });
  });
  test("refuses an empty range", () => assert.throws(() => dateRange("2026-11-02", "2026-11-01"), RangeError));
});

describe("buildQuery", () => {
  test("totals: no dimensions, no orders, no page, totals included", () => {
    const q = buildQuery({ id: "t", dimensions: [], metrics: ["EXTERNAL_VIEWS"], range });
    assert.deepEqual(q.dimensions, []);
    assert.deepEqual(q.orders, []);
    assert.equal(q.limit, undefined);
    assert.deepEqual(q.metrics, [{ type: "EXTERNAL_VIEWS", includeTotal: true }]);
    assert.equal(q.currency, "USD");
    assert.equal(q.returnDataInNewFormat, true);
    assert.deepEqual(q.timeRange, { dateIdRange: range });
  });

  test("daily series is ordered by day and pages 5000 rows", () => {
    const q = buildQuery({ id: "d", dimensions: ["DAY"], metrics: ["EXTERNAL_VIEWS"], range });
    assert.deepEqual(q.orders, [{ dimension: { type: "DAY" }, direction: "ANALYTICS_ORDER_DIRECTION_ASC" }]);
    assert.deepEqual(q.limit, { pageSize: 5000, pageOffset: 0 });
  });

  test("a breakdown is ordered by its first metric, descending, 200 rows", () => {
    const q = buildQuery({
      id: "b",
      dimensions: ["COUNTRY"],
      metrics: ["EXTERNAL_WATCH_TIME", "EXTERNAL_VIEWS"],
      range,
      restricts: [videoRestrict(["FakeVid0001"])],
    });
    assert.deepEqual(q.orders, [
      { metric: { type: "EXTERNAL_WATCH_TIME" }, direction: "ANALYTICS_ORDER_DIRECTION_DESC" },
    ]);
    assert.deepEqual(q.limit, { pageSize: 200, pageOffset: 0 });
    assert.deepEqual(q.restricts, [{ dimension: { type: "VIDEO" }, inValues: ["FakeVid0001"] }]);
  });

  test("percent-of-total metrics do not ask for a total; cumulative is passed on", () => {
    const q = buildQuery({
      id: "p",
      dimensions: ["COUNTRY"],
      metrics: [{ type: "EXTERNAL_VIEWS", asPercentagesOfTotal: true, cumulative: true }],
      range,
    });
    assert.deepEqual(q.metrics, [{ type: "EXTERNAL_VIEWS", asPercentagesOfTotal: true, cumulative: true }]);
  });

  test("explicit orders and limits", () => {
    const q = buildQuery({
      id: "o",
      dimensions: ["COUNTRY"],
      metrics: ["EXTERNAL_VIEWS"],
      range,
      orders: [{ dimension: "COUNTRY", direction: "asc" }],
      limit: 10,
    });
    assert.deepEqual(q.orders, [{ dimension: { type: "COUNTRY" }, direction: "ANALYTICS_ORDER_DIRECTION_ASC" }]);
    assert.deepEqual(q.limit, { pageSize: 10, pageOffset: 0 });
  });

  test("refuses specs Studio would refuse or that make no sense", () => {
    const base: QuerySpec = { id: "x", dimensions: [], metrics: ["EXTERNAL_VIEWS"], range };
    assert.throws(() => buildQuery({ ...base, metrics: [] }), QuerySpecError);
    assert.throws(() => buildQuery({ ...base, dimensions: ["DAY", "DAY"] }), QuerySpecError);
    assert.throws(() => buildQuery({ ...base, dimensions: ["DAY"], limit: 5001 }), QuerySpecError);
    assert.throws(() => buildQuery({ ...base, restricts: [{ dimension: "VIDEO", values: [] }] }), QuerySpecError);
    assert.throws(
      () => buildQuery({ ...base, orders: [{ metric: "EXTERNAL_VIEWS", dimension: "DAY" }] }),
      QuerySpecError,
    );
    assert.throws(
      () => buildQuery({ ...base, range: { inclusiveStart: 20261102, exclusiveEnd: 20261102 } }),
      QuerySpecError,
    );
  });
});

describe("compileSpec", () => {
  test("traffic source details get a traffic source node and referrer lookups, wired by connectors", () => {
    const spec: QuerySpec = {
      id: "d",
      dimensions: ["TRAFFIC_SOURCE_DETAIL"],
      metrics: ["EXTERNAL_VIEWS"],
      restricts: [videoRestrict(["FakeVid0001"]), trafficSourceRestrict(["YT_RELATED"])],
      range,
      lookups: ["videos"],
    };
    const c = compileSpec(spec, 3);
    assert.equal(c.mainKey, "3__N");
    assert.deepEqual(
      c.nodes.map((n) => n.key),
      ["3__N", "3__N_TS", "3__N_VIDEOS"],
    );
    assert.deepEqual(c.connectors, [
      {
        extractorParams: {
          resultKey: "3__N",
          resultTableExtractorParams: { dimension: { type: "TRAFFIC_SOURCE_DETAIL" } },
        },
        fillerParams: { targetKey: "3__N_TS", idFillerParams: {} },
      },
      {
        extractorParams: { resultKey: "3__N_TS", referrerExtractorParams: { type: "ANALYTICS_REFERRER_VIDEO" } },
        fillerParams: { targetKey: "3__N_VIDEOS", idFillerParams: {} },
      },
    ]);
    assert.equal(nodeCount(spec), 3);
  });

  test("video and city lookups read the main table", () => {
    const c = compileSpec(
      { id: "v", dimensions: ["VIDEO"], metrics: ["EXTERNAL_VIEWS"], range, lookups: ["videos"] },
      0,
    );
    assert.deepEqual(c.connectors[0]?.extractorParams, {
      resultKey: "0__N",
      resultTableExtractorParams: { dimension: { type: "VIDEO" } },
    });
    const p = compileSpec(
      { id: "c", dimensions: ["CITY"], metrics: ["EXTERNAL_VIEWS"], range, lookups: ["places"] },
      1,
    );
    assert.deepEqual(p.nodes[1], { key: "1__N_PLACES", value: { getPlaces: { placeIds: [] } } });
  });

  test("a lookup that has no source is refused, since Studio rejects the whole request for it", () => {
    assert.throws(
      () =>
        compileSpec({ id: "x", dimensions: ["COUNTRY"], metrics: ["EXTERNAL_VIEWS"], range, lookups: ["videos"] }, 0),
      QuerySpecError,
    );
  });

  test("compileRequest numbers the specs and allows per-node failures", () => {
    const r = compileRequest([
      { id: "a", dimensions: [], metrics: ["EXTERNAL_VIEWS"], range },
      { id: "b", dimensions: ["DAY"], metrics: ["EXTERNAL_VIEWS"], range },
    ]);
    assert.deepEqual(r.keys, ["0__N", "1__N"]);
    assert.equal(r.body.allowFailureResultNodes, true);
    assert.equal(r.body.nodes.length, 2);
    assert.deepEqual(r.body.connectors, []);
  });
});
