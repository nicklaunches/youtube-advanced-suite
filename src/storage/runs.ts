import { PARSER_SET_VERSION } from "../core/parsers/versions.ts";
import type { Db } from "./db.ts";

export interface ChannelInput {
  id: string;
  alias?: string | null;
  title?: string | null;
  handle?: string | null;
  profile?: string | null;
}

/** Inserts the channel, or fills in the fields given for an existing one. */
export function ensureChannel(db: Db, channel: ChannelInput, at: string = new Date().toISOString()): void {
  db.prepare(
    `INSERT INTO channels (id, alias, title, handle, profile, added_at) VALUES (:id, :alias, :title, :handle, :profile, :at)
     ON CONFLICT(id) DO UPDATE SET
       alias = coalesce(excluded.alias, channels.alias),
       title = coalesce(excluded.title, channels.title),
       handle = coalesce(excluded.handle, channels.handle),
       profile = coalesce(excluded.profile, channels.profile)`,
  ).run({
    id: channel.id,
    alias: channel.alias ?? null,
    title: channel.title ?? null,
    handle: channel.handle ?? null,
    profile: channel.profile ?? null,
    at,
  });
}

export type RunStatus = "planned" | "running" | "done" | "partial" | "failed" | "cancelled" | "needs_login";
export type TaskStatus = "pending" | "running" | "ok" | "empty" | "invalid" | "skipped" | "failed";

export interface RunInput {
  channelId: string;
  trigger: "cli" | "schedule" | "api" | "demo";
  preset: string;
  scope?: unknown;
  toolVersion: string;
  status?: RunStatus;
  startedAt?: string;
  studioVersion?: string | null;
  uiLanguage?: string | null;
}

/** Stores a new run, owned by this process (`owner_pid`), so other processes can tell whether it still runs. */
export function createRun(db: Db, run: RunInput): number {
  return db
    .prepare(
      `INSERT INTO capture_runs (channel_id, trigger, preset, scope_json, status, started_at, tool_version, parser_version,
         studio_version, ui_language, owner_pid)
       VALUES (:ch, :trigger, :preset, :scope, :status, :at, :tool, :parser, :studio, :lang, :pid)`,
    )
    .run({
      ch: run.channelId,
      trigger: run.trigger,
      preset: run.preset,
      scope: JSON.stringify(run.scope ?? {}),
      status: run.status ?? "running",
      at: run.startedAt ?? new Date().toISOString(),
      tool: run.toolVersion,
      parser: PARSER_SET_VERSION,
      studio: run.studioVersion ?? null,
      lang: run.uiLanguage ?? null,
      pid: process.pid,
    }).lastInsertRowid;
}

export function finishRun(
  db: Db,
  runId: number,
  result: { status: RunStatus; error?: string | null; finishedAt?: string; studioVersion?: string | null },
): void {
  db.prepare(
    `UPDATE capture_runs SET status = :status, error = :error, finished_at = :at, studio_version = coalesce(:studio, studio_version)
     WHERE id = :id`,
  ).run({
    id: runId,
    status: result.status,
    error: result.error ?? null,
    at: result.finishedAt ?? new Date().toISOString(),
    studio: result.studioVersion ?? null,
  });
}

export interface TaskInput {
  runId: number;
  kind: string;
  entityType: "VIDEO" | "CHANNEL";
  entityId: string;
  step: string;
  period?: string | null;
}

/** Creates the task, or returns the existing one with the same run, entity and step (for resume). */
export function upsertTask(db: Db, task: TaskInput): number {
  db.prepare(
    `INSERT INTO capture_tasks (run_id, kind, entity_type, entity_id, period, step, status)
     VALUES (:run, :kind, :et, :eid, :period, :step, 'pending')
     ON CONFLICT(run_id, entity_type, entity_id, step) DO NOTHING`,
  ).run({
    run: task.runId,
    kind: task.kind,
    et: task.entityType,
    eid: task.entityId,
    period: task.period ?? null,
    step: task.step,
  });
  const row = db
    .prepare(
      "SELECT id FROM capture_tasks WHERE run_id = :run AND entity_type = :et AND entity_id = :eid AND step = :step",
    )
    .get<{ id: number }>({ run: task.runId, et: task.entityType, eid: task.entityId, step: task.step });
  return (row as { id: number }).id;
}

export function updateTask(
  db: Db,
  taskId: number,
  patch: {
    status: TaskStatus;
    attempts?: number;
    errorCode?: string | null;
    error?: string | null;
    startedAt?: string;
    finishedAt?: string;
  },
): void {
  db.prepare(
    `UPDATE capture_tasks SET status = :status, attempts = coalesce(:attempts, attempts), error_code = :code, error = :error,
       started_at = coalesce(:started, started_at), finished_at = coalesce(:finished, finished_at)
     WHERE id = :id`,
  ).run({
    id: taskId,
    status: patch.status,
    attempts: patch.attempts ?? null,
    code: patch.errorCode ?? null,
    error: patch.error ?? null,
    started: patch.startedAt ?? null,
    finished: patch.finishedAt ?? null,
  });
}

export function setMeta(db: Db, key: string, value: string): void {
  db.prepare(
    "INSERT INTO meta (key, value) VALUES (:key, :value) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run({
    key,
    value,
  });
}

export function getMeta(db: Db, key: string): string | null {
  return db.prepare("SELECT value FROM meta WHERE key = :key").get<{ value: string }>({ key })?.value ?? null;
}

export interface RecentRun {
  id: number;
  trigger: string;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
}

/** The channel's newest runs, newest first: what the scheduler decides from. */
export function recentRuns(db: Db, channelId: string, limit = 50): RecentRun[] {
  return db
    .prepare(
      `SELECT id, trigger, status, started_at AS startedAt, finished_at AS finishedAt FROM capture_runs
       WHERE channel_id = :ch ORDER BY started_at DESC, id DESC LIMIT :limit`,
    )
    .all<RecentRun>({ ch: channelId, limit });
}
