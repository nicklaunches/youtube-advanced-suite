import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Db } from "../../src/storage/db.ts";
import { ingestChannelInsightExchange, reparse } from "../../src/storage/ingest.ts";
import { createRun, ensureChannel } from "../../src/storage/runs.ts";
import { channelAudience } from "../../src/storage/views.ts";
import { FIXTURE_CHANNEL_ID, type Fixture } from "../../src/testing/demo.ts";
import { fixture, memDb } from "../support/helpers.ts";

type ChannelFixture = Extract<Fixture, { kind: "channel_insight" }>;
const NAMES = ["overview", "content", "audience", "research-page", "research-grid"];
const fixtures = () => NAMES.map((n) => fixture<ChannelFixture>(`channel-insights/channel-${n}`));

function setup() {
  const db = memDb();
  ensureChannel(db, { id: FIXTURE_CHANNEL_ID, alias: "fx" });
  return db;
}

function capture(db: Db, snapshotDate: string, capturedAt = `${snapshotDate}T08:00:00.000Z`) {
  const runId = createRun(db, { channelId: FIXTURE_CHANNEL_ID, trigger: "cli", preset: "test", toolVersion: "0.0.0" });
  for (const f of fixtures())
    ingestChannelInsightExchange(db, { runId, channelId: FIXTURE_CHANNEL_ID, capturedAt, snapshotDate }, f);
  return runId;
}

const counts = (db: Db) =>
  Object.fromEntries(
    ["audience_activity", "insight_lists", "channel_insight_series", "raw_payloads"].map((t) => [
      t,
      db.prepare(`SELECT count(*) AS n FROM ${t}`).get<{ n: number }>()?.n ?? 0,
    ]),
  );

describe("channel tab storage", () => {
  test("one capture stores the grid, the list rows and the chart series, and the raw answers", () => {
    const db = setup();
    capture(db, "2026-11-30");
    const c = counts(db);
    assert.equal(c.audience_activity, 168);
    assert.ok((c.insight_lists ?? 0) > 100);
    assert.ok((c.channel_insight_series ?? 0) > 0);
    assert.equal(c.raw_payloads, NAMES.length);
    const kinds = db
      .prepare("SELECT DISTINCT kind FROM raw_payloads")
      .all<{ kind: string }>()
      .map((r) => r.kind);
    assert.deepEqual(kinds, ["channel_insight"]);
    const research = db
      .prepare("SELECT count(*) AS n FROM insight_lists WHERE tab = 'research'")
      .get<{ n: number }>()?.n;
    assert.equal(research, 12);
  });

  test("a second capture on the same day replaces rather than adds; a new day adds a snapshot", () => {
    const db = setup();
    capture(db, "2026-11-30");
    const first = counts(db);
    capture(db, "2026-11-30", "2026-11-30T20:00:00.000Z");
    const again = counts(db);
    assert.equal(again.audience_activity, first.audience_activity);
    assert.equal(again.insight_lists, first.insight_lists);
    assert.equal(again.channel_insight_series, first.channel_insight_series);
    capture(db, "2026-12-01");
    const next = counts(db);
    assert.equal(next.audience_activity, (first.audience_activity ?? 0) * 2);
    assert.equal(next.insight_lists, (first.insight_lists ?? 0) * 2);
  });

  test("reparse rebuilds the channel tables from the raw answers", () => {
    const db = setup();
    capture(db, "2026-11-30");
    const before = counts(db);
    const sample = db.prepare("SELECT * FROM insight_lists ORDER BY tab, card_key, variant, idx LIMIT 40").all();
    db.exec("DELETE FROM audience_activity; DELETE FROM insight_lists; DELETE FROM channel_insight_series;");
    const r = reparse(db);
    assert.equal(r.errors.length, 0);
    assert.deepEqual(counts(db), before);
    assert.deepEqual(
      db.prepare("SELECT * FROM insight_lists ORDER BY tab, card_key, variant, idx LIMIT 40").all(),
      sample,
    );
    db.exec("UPDATE raw_payloads SET parser_version = 0 WHERE kind = 'channel_insight'");
    assert.equal(reparse(db, { staleOnly: true }).payloads, NAMES.length);
  });

  test("the audience view: newest grid, offset as stored, lists grouped by card and chip", () => {
    const db = setup();
    capture(db, "2026-11-29");
    capture(db, "2026-12-01");
    const a = channelAudience(db, FIXTURE_CHANNEL_ID);
    assert.deepEqual(a.snapshots, ["2026-12-01", "2026-11-29"]);
    assert.equal(a.activity?.snapshotDate, "2026-12-01");
    assert.equal(a.activity?.cells.length, 168);
    assert.equal(a.activity?.utcOffsetMinutes, 0);
    assert.equal(a.activity?.days.length, 7);
    assert.ok(a.lists.every((l) => l.snapshotDate === "2026-12-01"));
    assert.equal(a.lists.filter((l) => l.cardKey === "interests").length, 3);
    assert.equal(a.lists[0]?.tab, "audience");
    const older = channelAudience(db, FIXTURE_CHANNEL_ID, { snapshotDate: "2026-11-29" });
    assert.equal(older.activity?.snapshotDate, "2026-11-29");
    const empty = channelAudience(db, "UCFakeChannel00000000077");
    assert.deepEqual(empty, { snapshots: [], activity: null, lists: [] });
  });
});
