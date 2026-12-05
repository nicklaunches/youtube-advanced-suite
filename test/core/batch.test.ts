import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_NODES_PER_REQUEST, planBatches } from "../../src/core/query/batch.ts";
import { dateRange, type QuerySpec, QuerySpecError } from "../../src/core/query/builder.ts";

const range = dateRange("2026-11-01", "2026-11-28");
const spec = (id: string, dimensions: string[], metrics: string[], extra: Partial<QuerySpec> = {}): QuerySpec => ({
  id,
  dimensions,
  metrics,
  range,
  ...extra,
});

test("packs valid specs up to 25 nodes per request", () => {
  const specs = Array.from({ length: 60 }, (_, i) => spec(`s${i}`, ["COUNTRY"], ["EXTERNAL_VIEWS"]));
  const plan = planBatches(specs);
  assert.equal(MAX_NODES_PER_REQUEST, 25);
  assert.deepEqual(
    plan.batches.map((b) => b.specs.length),
    [25, 25, 10],
  );
  assert.equal(plan.rejected.length, 0);
});

test("counts lookup nodes against the limit", () => {
  const specs = Array.from({ length: 10 }, (_, i) =>
    spec(`d${i}`, ["TRAFFIC_SOURCE_DETAIL"], ["EXTERNAL_VIEWS"], { lookups: ["traffic_sources", "videos"] }),
  );
  const plan = planBatches(specs);
  assert.deepEqual(
    plan.batches.map((b) => b.specs.length),
    [8, 2],
  );
});

test("rejects combinations the catalog knows to be invalid", () => {
  const plan = planBatches([
    spec("ok", ["COUNTRY"], ["EXTERNAL_VIEWS"]),
    spec("bad", ["TRAFFIC_SOURCE_TYPE"], ["ESTIMATED_UNIQUE_VIEWERS"]),
  ]);
  assert.deepEqual(
    plan.batches.map((b) => b.specs.map((s) => s.id)),
    [["ok"]],
  );
  assert.equal(plan.rejected[0]?.spec.id, "bad");
  assert.equal(plan.rejected[0]?.status, "invalid");
  assert.match(plan.rejected[0]?.reasons.join() ?? "", /ESTIMATED_UNIQUE_VIEWERS with TRAFFIC_SOURCE_TYPE/);
});

test("sends unverified combinations alone, or not at all", () => {
  const specs = [
    spec("a", ["COUNTRY"], ["EXTERNAL_VIEWS"]),
    spec("u", ["NOT_A_DIMENSION"], ["EXTERNAL_VIEWS"]),
    spec("b", ["DAY"], ["EXTERNAL_VIEWS"]),
  ];
  const solo = planBatches(specs);
  assert.deepEqual(
    solo.batches.map((b) => [b.solo, b.specs.map((s) => s.id)]),
    [
      [true, ["u"]],
      [false, ["a", "b"]],
    ],
  );
  const strict = planBatches(specs, { unknown: "reject" });
  assert.deepEqual(
    strict.rejected.map((r) => [r.spec.id, r.status]),
    [["u", "unknown"]],
  );
});

test("refuses duplicate ids and specs larger than a request", () => {
  assert.throws(
    () => planBatches([spec("a", [], ["EXTERNAL_VIEWS"]), spec("a", [], ["EXTERNAL_VIEWS"])]),
    QuerySpecError,
  );
  assert.throws(
    () =>
      planBatches([spec("d", ["TRAFFIC_SOURCE_DETAIL"], ["EXTERNAL_VIEWS"], { lookups: ["traffic_sources"] })], {
        maxNodes: 1,
      }),
    QuerySpecError,
  );
});
