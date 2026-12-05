import assert from "node:assert/strict";
import { test } from "node:test";
import { runCapture } from "../../src/core/capture/engine.ts";
import { createRun, ensureChannel } from "../../src/storage/runs.ts";
import { getRun, listRuns } from "../../src/storage/views.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { memDb } from "../support/helpers.ts";

test("listRuns and getRun carry the run's request count and its truncated tasks", async () => {
  const studio = new FakeStudio({ videoCount: 3, days: 20 });
  const db = memDb();
  ensureChannel(db, { id: studio.channelId, alias: "demo" });
  const result = await runCapture({
    db,
    transport: FakeTransport.fromStudio(studio),
    channelId: studio.channelId,
    toolVersion: "test",
    request: { preset: "standard", maxBackfillDays: 30, pageSize: 3 },
    delayMs: 0,
    jitterMs: 0,
    sleep: async () => {},
    now: () => new Date("2026-11-30T12:00:00"),
  });
  const truncated = db
    .prepare("SELECT count(*) AS n FROM capture_tasks WHERE run_id = :r AND truncated = 1")
    .get<{ n: number }>({ r: result.runId })?.n;
  assert.ok(truncated && truncated > 0, "small pages truncate some tables");

  const [row] = listRuns(db, { channelId: studio.channelId });
  assert.equal(row?.id, result.runId);
  assert.ok(row.requests > 0);
  assert.equal(row.requests, result.requests);
  assert.equal(row.truncatedTasks, truncated);
  assert.ok(row.tasks >= row.truncatedTasks);

  const detail = getRun(db, result.runId);
  assert.equal(detail?.requests, row.requests);
  assert.equal(detail?.truncatedTasks, truncated);
  assert.equal(detail?.tasks, row.tasks);
});

test("a run without tasks lists zero requests and zero truncated tasks", () => {
  const db = memDb();
  ensureChannel(db, { id: "UCFakeChannel00000000001", alias: "demo" });
  createRun(db, { channelId: "UCFakeChannel00000000001", trigger: "cli", preset: "quick", toolVersion: "test" });
  const [row] = listRuns(db);
  assert.equal(row?.tasks, 0);
  assert.equal(row?.requests, 0);
  assert.equal(row?.truncatedTasks, 0);
});
