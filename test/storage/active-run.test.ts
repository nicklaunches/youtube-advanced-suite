import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setRunStatus } from "../../src/core/capture/store.ts";
import { activeRun, activeRunById, reapStaleRuns, runProgress } from "../../src/storage/active-run.ts";
import type { Db } from "../../src/storage/db.ts";
import { createRun, ensureChannel, finishRun, updateTask, upsertTask } from "../../src/storage/runs.ts";
import { getRun } from "../../src/storage/views.ts";
import { memDb } from "../support/helpers.ts";

const CHANNEL = "UCFakeChannel00000000001";
const LIVE = 1_000_001;
const DEAD = 1_000_002;
const alive = (pid: number) => pid === LIVE;

function setup(): Db {
  const db = memDb();
  ensureChannel(db, { id: CHANNEL, alias: "demo" });
  return db;
}

/** A run owned by `pid` (null for a row stored before owners were recorded), with tasks in the given states. */
function run(db: Db, pid: number | null, tasks: string[] = [], startedAt = "2026-12-01T10:00:00.000Z"): number {
  const id = createRun(db, { channelId: CHANNEL, trigger: "cli", preset: "full", toolVersion: "t", startedAt });
  db.prepare("UPDATE capture_runs SET owner_pid = :pid WHERE id = :id").run({ pid, id });
  tasks.forEach((status, i) => {
    const t = upsertTask(db, { runId: id, kind: "read:join", entityType: "CHANNEL", entityId: CHANNEL, step: `s${i}` });
    if (status !== "pending") updateTask(db, t, { status: status as "ok" });
  });
  return id;
}

const owner = (db: Db, id: number) =>
  db.prepare("SELECT owner_pid AS pid FROM capture_runs WHERE id = :id").get<{ pid: number | null }>({ id })?.pid;

describe("runs and their owner process", () => {
  test("a new run is owned by this process, and a resume makes this process its owner again", () => {
    const db = setup();
    const id = createRun(db, { channelId: CHANNEL, trigger: "cli", preset: "quick", toolVersion: "t" });
    assert.equal(owner(db, id), process.pid);
    db.prepare("UPDATE capture_runs SET owner_pid = :pid, status = 'failed' WHERE id = :id").run({ pid: DEAD, id });
    setRunStatus(db, id, "running");
    assert.equal(owner(db, id), process.pid);
  });

  test("activeRun: the newest open run of a live owner, with its progress; a dead owner's run is ignored", () => {
    const db = setup();
    assert.equal(activeRun(db, CHANNEL, { alive }), null);
    const live = run(db, LIVE, ["ok", "empty", "failed", "running", "pending"]);
    run(db, DEAD, ["ok"], "2026-12-01T11:00:00.000Z");
    const active = activeRun(db, CHANNEL, { alive });
    assert.deepEqual(active, {
      runId: live,
      channelId: CHANNEL,
      trigger: "cli",
      preset: "full",
      status: "running",
      startedAt: "2026-12-01T10:00:00.000Z",
      progress: { done: 3, total: 5 },
    });
    assert.deepEqual(runProgress(db, live), { done: 3, total: 5 });
    assert.equal(activeRunById(db, live, { alive })?.runId, live);
    finishRun(db, live, { status: "done" });
    assert.equal(activeRun(db, CHANNEL, { alive }), null, "an ended run is not active");
    assert.equal(activeRunById(db, live, { alive }), null);
  });

  test("reapStaleRuns ends a dead owner's run as failed with the resume command and leaves live ones alone", () => {
    const db = setup();
    const dead = run(db, DEAD, ["ok", "running", "pending"]);
    const legacy = run(db, null);
    const live = run(db, LIVE, ["running"]);
    const own = run(db, process.pid, ["running"]);
    const done = run(db, DEAD);
    finishRun(db, done, { status: "done" });

    const reaped = reapStaleRuns(db, { alive: () => false, ownPid: process.pid }).sort();
    assert.deepEqual(reaped, [dead, legacy, live].sort(), "every owner but this process is dead here");

    const db2 = setup();
    const dead2 = run(db2, DEAD, ["ok", "running", "pending"]);
    const live2 = run(db2, LIVE, ["running"]);
    const own2 = run(db2, process.pid, ["running"]);
    assert.deepEqual(reapStaleRuns(db2, { alive }), [dead2]);
    const ended = getRun(db2, dead2);
    assert.equal(ended?.status, "failed");
    assert.equal(
      ended?.error,
      `interrupted: the process that ran this capture stopped before it finished. Continue with: plaudo-yt capture --resume ${dead2}`,
    );
    assert.ok(ended?.finishedAt);
    assert.deepEqual(
      ended?.byStatus,
      { ok: 1, pending: 2 },
      "the task in flight is pending again, so a resume repeats it",
    );
    assert.equal(getRun(db2, live2)?.status, "running");
    assert.equal(getRun(db2, own2)?.status, "running", "this process's own run is never stale");
    assert.deepEqual(reapStaleRuns(db2, { alive }), [], "nothing left to end");
    assert.equal(getRun(db, own)?.status, "running");
    assert.equal(getRun(db, done)?.status, "done");
  });
});
