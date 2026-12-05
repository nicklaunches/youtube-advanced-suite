import type { Db } from "../../storage/db.ts";
import { VIEWS } from "../../storage/queries.ts";
import type { TaskStatus } from "../../storage/runs.ts";
import type { CaptureScope, KnownVideo } from "./planner.ts";

/** Task states that a resumed run does not repeat. */
export const FINISHED_TASK_STATES: ReadonlySet<string> = new Set(["ok", "empty", "invalid", "skipped"]);

export function taskStatus(db: Db, taskId: number): TaskStatus | null {
  return (
    db.prepare("SELECT status FROM capture_tasks WHERE id = :id").get<{ status: TaskStatus }>({ id: taskId })?.status ??
    null
  );
}

export function setTaskResult(db: Db, taskId: number, result: { rowCount: number | null; truncated: boolean }): void {
  db.prepare("UPDATE capture_tasks SET row_count = :rows, truncated = :t WHERE id = :id").run({
    id: taskId,
    rows: result.rowCount,
    t: result.truncated ? 1 : 0,
  });
}

export function addRunRequests(db: Db, runId: number, n: number): void {
  if (n) db.prepare("UPDATE capture_runs SET requests = requests + :n WHERE id = :id").run({ id: runId, n });
}

export function setRunScope(db: Db, runId: number, scope: CaptureScope): void {
  db.prepare("UPDATE capture_runs SET scope_json = :s WHERE id = :id").run({ id: runId, s: JSON.stringify(scope) });
}

/** Sets the status of a run this process takes up again (a resume), and makes this process its owner. */
export function setRunStatus(db: Db, runId: number, status: string): void {
  db.prepare(
    "UPDATE capture_runs SET status = :s, finished_at = NULL, error = NULL, owner_pid = :pid WHERE id = :id",
  ).run({
    id: runId,
    s: status,
    pid: process.pid,
  });
}

export interface StoredRun {
  id: number;
  channelId: string;
  preset: string;
  status: string;
  scope: CaptureScope | null;
}

/** A run by id, or the newest run of the channel that did not finish cleanly, for `--resume`. */
export function findResumableRun(db: Db, options: { runId?: number; channelId?: string }): StoredRun | null {
  const row =
    options.runId !== undefined
      ? db
          .prepare(
            "SELECT id, channel_id AS channelId, preset, status, scope_json AS scope FROM capture_runs WHERE id = :id",
          )
          .get<{ id: number; channelId: string; preset: string; status: string; scope: string }>({ id: options.runId })
      : db
          .prepare(
            `SELECT id, channel_id AS channelId, preset, status, scope_json AS scope FROM capture_runs
             WHERE status IN ('running', 'partial', 'cancelled', 'needs_login', 'failed')
               AND (:ch IS NULL OR channel_id = :ch) AND trigger != 'demo'
             ORDER BY started_at DESC, id DESC LIMIT 1`,
          )
          .get<{ id: number; channelId: string; preset: string; status: string; scope: string }>({
            ch: options.channelId ?? null,
          });
  if (!row) return null;
  let scope: CaptureScope | null = null;
  try {
    const s = JSON.parse(row.scope) as Partial<CaptureScope>;
    if (s && typeof s.today === "string" && typeof s.preset === "string") scope = s as CaptureScope;
  } catch {
    scope = null;
  }
  return { id: row.id, channelId: row.channelId, preset: row.preset, status: row.status, scope };
}

export function taskCounts(db: Db, runId: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of db
    .prepare("SELECT status, count(*) AS n FROM capture_tasks WHERE run_id = :id GROUP BY status")
    .all<{ status: string; n: number }>({ id: runId }))
    out[r.status] = r.n;
  return out;
}

export function knownVideos(db: Db, channelId: string): KnownVideo[] {
  return db
    .prepare("SELECT id, published_at AS publishedAt FROM videos WHERE channel_id = :ch ORDER BY published_at DESC")
    .all<KnownVideo>({ ch: channelId });
}

/** The last day of the channel's own daily series, or null before the first capture. */
export function lastChannelDay(db: Db, channelId: string): string | null {
  return (
    db
      .prepare(
        `SELECT max(day) AS d FROM metric_daily WHERE entity_type = 'CHANNEL' AND entity_id = :ch AND dimension_key = ''`,
      )
      .get<{ d: string | null }>({ ch: channelId })?.d ?? null
  );
}

/** The last day stored for any of the channel's videos' daily series, or null before the first capture. */
export function lastVideoDay(db: Db, channelId: string): string | null {
  return (
    db
      .prepare(
        `SELECT max(d.day) AS d FROM metric_daily d JOIN videos v ON v.id = d.entity_id
         WHERE v.channel_id = :ch AND d.entity_type = 'VIDEO' AND d.dimension_key = ''`,
      )
      .get<{ d: string | null }>({ ch: channelId })?.d ?? null
  );
}

/** Traffic source types with views in the newest stored TRAFFIC_SOURCE_TYPE breakdown of an entity and period. */
export function sourceTypesWithViews(db: Db, entityType: string, entityId: string, period: string): string[] {
  return db
    .prepare(
      `WITH latest AS (
         SELECT max(snapshot_date) AS snap FROM breakdown_rows
         WHERE entity_type = :t AND entity_id = :id AND dimension_key = 'TRAFFIC_SOURCE_TYPE' AND period = :p
       )
       SELECT dimension_value AS v FROM breakdown_rows, latest
       WHERE entity_type = :t AND entity_id = :id AND dimension_key = 'TRAFFIC_SOURCE_TYPE' AND period = :p
         AND snapshot_date = latest.snap AND metric_key = :m AND value > 0
       ORDER BY rank`,
    )
    .all<{ v: string }>({ t: entityType, id: entityId, p: period, m: VIEWS })
    .map((r) => r.v);
}
