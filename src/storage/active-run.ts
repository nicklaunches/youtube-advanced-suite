import { processAlive } from "../core/util/process-alive.ts";
import type { Db } from "./db.ts";
import { finishRun } from "./runs.ts";

/** How a run is told to be still going: its owner process runs. Tests pass their own. */
export interface LivenessOptions {
  alive?: (pid: number) => boolean;
  /** This process: its own runs are never stale. Default `process.pid`. */
  ownPid?: number;
}

export interface ActiveRun {
  runId: number;
  channelId: string;
  trigger: string;
  preset: string;
  status: "planned" | "running";
  startedAt: string;
  /** `done` counts the tasks that settled (not pending or running), `total` every task planned so far. */
  progress: { done: number; total: number };
}

interface OpenRunRow {
  id: number;
  channelId: string;
  trigger: string;
  preset: string;
  status: "planned" | "running";
  startedAt: string;
  ownerPid: number | null;
}

const OPEN_RUNS = `SELECT id, channel_id AS channelId, trigger, preset, status, started_at AS startedAt, owner_pid AS ownerPid
  FROM capture_runs WHERE status IN ('planned', 'running')`;

const ownerRuns = (row: OpenRunRow, o: LivenessOptions): boolean => {
  if (row.ownerPid === null) return false;
  if (row.ownerPid === (o.ownPid ?? process.pid)) return true;
  return (o.alive ?? processAlive)(row.ownerPid);
};

/** Settled and planned task counts of a run. */
export function runProgress(db: Db, runId: number): { done: number; total: number } {
  const r = db
    .prepare(
      `SELECT count(*) AS total, coalesce(sum(status NOT IN ('pending', 'running')), 0) AS done
       FROM capture_tasks WHERE run_id = :id`,
    )
    .get<{ total: number; done: number }>({ id: runId });
  return { done: r?.done ?? 0, total: r?.total ?? 0 };
}

const toActive = (db: Db, row: OpenRunRow): ActiveRun => ({
  runId: row.id,
  channelId: row.channelId,
  trigger: row.trigger,
  preset: row.preset,
  status: row.status,
  startedAt: row.startedAt,
  progress: runProgress(db, row.id),
});

/**
 * The channel's newest run that is planned or running and whose owner process still runs, with its progress; null
 * when there is none. It may run in this process or in another one, such as `plaudo-yt capture` in a terminal.
 */
export function activeRun(db: Db, channelId: string, o: LivenessOptions = {}): ActiveRun | null {
  const rows = db
    .prepare(`${OPEN_RUNS} AND channel_id = :ch ORDER BY started_at DESC, id DESC`)
    .all<OpenRunRow>({ ch: channelId });
  const row = rows.find((r) => ownerRuns(r, o));
  return row ? toActive(db, row) : null;
}

/** The run with this id while it is planned or running and its owner process still runs, else null. */
export function activeRunById(db: Db, runId: number, o: LivenessOptions = {}): ActiveRun | null {
  const row = db.prepare(`${OPEN_RUNS} AND id = :id`).get<OpenRunRow>({ id: runId });
  return row && ownerRuns(row, o) ? toActive(db, row) : null;
}

/** The error stored on a run whose process stopped before it ended the run. */
export function interruptedMessage(runId: number): string {
  return `interrupted: the process that ran this capture stopped before it finished. Continue with: plaudo-yt capture --resume ${runId}`;
}

/**
 * Ends every planned or running run whose owner process is gone (or unknown, for runs stored before owners were
 * recorded) as `failed` with `interruptedMessage`, and puts its running tasks back to pending, so a resume repeats
 * them. Runs of this process are never touched. Returns the ids it ended; such a run can be resumed.
 */
export function reapStaleRuns(db: Db, o: LivenessOptions = {}): number[] {
  const stale = db
    .prepare(OPEN_RUNS)
    .all<OpenRunRow>()
    .filter((r) => !ownerRuns(r, o));
  for (const r of stale)
    db.transaction(() => {
      db.prepare(
        "UPDATE capture_tasks SET status = 'pending', error_code = 'aborted' WHERE run_id = :id AND status = 'running'",
      ).run({ id: r.id });
      finishRun(db, r.id, { status: "failed", error: interruptedMessage(r.id) });
    });
  return stale.map((r) => r.id);
}
