import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Db } from "../../src/storage/db.ts";
import { gunzipJson, ingestInsightExchange, ingestJoinExchange, reparse } from "../../src/storage/ingest.ts";
import { dbStats } from "../../src/storage/queries.ts";
import { createRun, ensureChannel } from "../../src/storage/runs.ts";
import {
  captureDemo,
  FIXTURE_CHANNEL_ID,
  ingestFixture,
  ingestFixtures,
  loadFixtures,
} from "../../src/testing/demo.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { FIXTURES_DIR, fixture, type InsightFixture, type JoinFixture, memDb } from "../support/helpers.ts";

const derivedCounts = (db: Db) => {
  const { capture_runs: _r, capture_tasks: _t, raw_payloads: _p, ...rest } = dbStats(db).rows;
  return rest;
};

function setup(snapshotDate = "2026-11-30") {
  const db = memDb();
  ensureChannel(db, { id: FIXTURE_CHANNEL_ID, alias: "fx" });
  const runId = createRun(db, { channelId: FIXTURE_CHANNEL_ID, trigger: "cli", preset: "test", toolVersion: "0.0.0" });
  return {
    db,
    ctx: { runId, channelId: FIXTURE_CHANNEL_ID, capturedAt: `${snapshotDate}T08:00:00.000Z`, snapshotDate },
  };
}

describe("ingest", () => {
  test("stores the raw answer gzipped, then the derived rows", () => {
    const { db, ctx } = setup();
    const f = fixture<JoinFixture>("join/video-totals-daily");
    const r = ingestJoinExchange(db, ctx, f);
    assert.equal(r.duplicate, false);
    assert.ok(r.counts.totals > 0 && r.counts.daily > 0);
    const raw = db
      .prepare("SELECT body_gz, request_gz, parser_version, parse_error, http_status FROM raw_payloads WHERE id = :id")
      .get<{
        body_gz: Uint8Array;
        request_gz: Uint8Array;
        parser_version: number;
        parse_error: string | null;
        http_status: number;
      }>({ id: r.rawId as number });
    assert.deepEqual(gunzipJson(raw?.body_gz ?? null), f.response);
    assert.deepEqual((gunzipJson(raw?.request_gz ?? null) as { nodes: unknown }).nodes, f.request.nodes);
    assert.equal(raw?.parse_error, null);
    assert.equal(raw?.http_status, 200);
  });

  test("a second run on the same day does not duplicate rows", () => {
    const { db, ctx } = setup();
    for (const f of loadFixtures(FIXTURES_DIR)) ingestFixture(db, ctx, f);
    const first = derivedCounts(db);
    const run2 = createRun(db, { channelId: FIXTURE_CHANNEL_ID, trigger: "cli", preset: "test", toolVersion: "0.0.0" });
    for (const f of loadFixtures(FIXTURES_DIR))
      ingestFixture(db, { ...ctx, runId: run2, capturedAt: "2026-11-30T20:00:00.000Z" }, f);
    assert.deepEqual(derivedCounts(db), first);
    assert.ok(first.metric_daily > 0 && first.retention_points > 0 && first.traffic_source_details > 0);
    const owner = db
      .prepare("SELECT DISTINCT run_id FROM metric_totals")
      .all<{ run_id: number }>()
      .map((r) => r.run_id);
    assert.deepEqual(owner, [run2], "the later run owns the day's snapshot");
  });

  test("the same exchange twice in one run is stored once", () => {
    const { db, ctx } = setup();
    const f = fixture<JoinFixture>("join/detail-search");
    const a = ingestJoinExchange(db, ctx, f);
    const b = ingestJoinExchange(db, ctx, f);
    assert.equal(b.duplicate, true);
    assert.equal(b.rawId, a.rawId);
    assert.equal(dbStats(db).rows.raw_payloads, 1);
  });

  test("a later day adds a snapshot; daily values are updated in place", () => {
    const { db, ctx } = setup("2026-11-29");
    const f = fixture<JoinFixture>("join/video-totals-daily");
    ingestJoinExchange(db, ctx, f);
    const before = derivedCounts(db);
    ingestJoinExchange(db, { ...ctx, capturedAt: "2026-11-30T08:00:00.000Z", snapshotDate: "2026-11-30" }, f);
    const after = derivedCounts(db);
    assert.equal(after.metric_totals, before.metric_totals * 2);
    assert.equal(after.metric_daily, before.metric_daily);
  });

  test("a breakdown that loses rows on rerun loses them in storage too", () => {
    const { db, ctx } = setup();
    const f = fixture<JoinFixture>("join/video-breakdowns");
    ingestJoinExchange(db, ctx, f);
    const full = dbStats(db).rows.breakdown_rows;
    const trimmed = structuredClone(f);
    const results = (
      trimmed.response as {
        results: {
          key: string;
          value: {
            resultTable: {
              dimensionColumns: { enumValues?: { values: string[] }; strings?: { values: string[] } }[];
              metricColumns: Record<string, { values?: number[] }>[];
            };
          };
        }[];
      }
    ).results;
    const country = results.find((r) => r.key === "1__BD_COUNTRY")?.value.resultTable;
    assert.ok(country);
    const values = country.dimensionColumns[0]?.strings?.values;
    assert.ok(values && values.length >= 2);
    values.pop();
    for (const c of country.metricColumns)
      for (const u of Object.values(c))
        if (u && Array.isArray((u as { values?: number[] }).values)) (u as { values: number[] }).values.pop();
    for (const c of country.metricColumns) delete (c as { undefinedValueIndices?: unknown }).undefinedValueIndices;
    ingestJoinExchange(db, { ...ctx, capturedAt: "2026-11-30T21:00:00.000Z" }, trimmed);
    const metricsPerRow = country.metricColumns.length;
    assert.equal(dbStats(db).rows.breakdown_rows, full - metricsPerRow);
  });

  test("answers that are errors are stored raw and parse to nothing", () => {
    const { db, ctx } = setup();
    for (const name of [
      "errors/unknown-enum-400",
      "errors/mixed-invalid-allow-failure",
      "errors/connector-without-target-400",
    ]) {
      const r = ingestJoinExchange(db, ctx, fixture<JoinFixture>(name));
      assert.ok(r.rawId);
      assert.deepEqual(
        Object.values(r.counts).reduce((a, b) => a + b, 0),
        0,
      );
      assert.deepEqual(r.errors, []);
    }
    assert.equal(dbStats(db).rows.raw_payloads, 3);
  });

  test("a parse error is recorded on the raw payload and the other nodes still land", () => {
    const { db, ctx } = setup();
    const f = structuredClone(fixture<JoinFixture>("join/video-totals-daily"));
    const daily = (
      f.response as {
        results: { key: string; value: { resultTable: { dimensionColumns: { dateIds: { values: number[] } }[] } } }[];
      }
    ).results.find((r) => r.key === "1__DAILY");
    daily?.value.resultTable.dimensionColumns[0]?.dateIds.values.pop();
    const r = ingestJoinExchange(db, ctx, f);
    assert.equal(r.errors.length, 1);
    assert.equal(r.errors[0]?.key, "1__DAILY");
    assert.ok(r.counts.totals > 0);
    const raw = db.prepare("SELECT parse_error FROM raw_payloads").get<{ parse_error: string }>();
    assert.match(raw?.parse_error ?? "", /1__DAILY/);
  });

  test("insight tabs store the retention curve apart from the other chart series", () => {
    const { db, ctx } = setup();
    const f = fixture<InsightFixture>("insights/long-engagement");
    const r = ingestInsightExchange(db, ctx, f);
    assert.equal(r.counts.retention, 100);
    assert.ok(r.counts.insightSeries > 0);
    const kinds = db
      .prepare("SELECT DISTINCT explore_type AS e FROM insight_series")
      .all<{ e: string }>()
      .map((x) => x.e);
    assert.deepEqual(kinds, ["TABLE_AND_CHART"]);
  });
});

describe("reparse", () => {
  test("rebuilding from raw payloads gives the same rows", () => {
    const db = memDb();
    ingestFixtures(db, loadFixtures(FIXTURES_DIR));
    const before = derivedCounts(db);
    const sample = db.prepare("SELECT * FROM metric_daily ORDER BY entity_id, metric_key, day LIMIT 50").all();
    db.exec(
      "DELETE FROM metric_daily; DELETE FROM metric_totals; DELETE FROM breakdown_rows; DELETE FROM traffic_source_details; DELETE FROM retention_points; DELETE FROM insight_series; DELETE FROM audience_activity; DELETE FROM insight_lists; DELETE FROM channel_insight_series;",
    );
    const r = reparse(db);
    assert.equal(r.errors.length, 0);
    assert.equal(r.payloads, dbStats(db).rows.raw_payloads);
    assert.deepEqual(derivedCounts(db), before);
    assert.deepEqual(
      db.prepare("SELECT * FROM metric_daily ORDER BY entity_id, metric_key, day LIMIT 50").all(),
      sample,
    );
  });

  test("reparse of one run, and of stale payloads only", async () => {
    const db = memDb();
    const studio = new FakeStudio({ videoCount: 3, days: 20 });
    const { runId } = await captureDemo(db, studio, { tabs: ["overview"] });
    const one = reparse(db, { runId });
    assert.ok(one.payloads > 0);
    assert.equal(reparse(db, { staleOnly: true }).payloads, 0);
    db.exec("UPDATE raw_payloads SET parser_version = 0 WHERE id = 1");
    assert.equal(reparse(db, { staleOnly: true }).payloads, 1);
  });
});
