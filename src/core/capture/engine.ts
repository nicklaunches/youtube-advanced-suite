import { type CheckOutcome, type CheckSection, recordCheck, sectionOfStep } from "../../storage/checks.ts";
import type { Db } from "../../storage/db.ts";
import {
  ingestChannelInsightExchange,
  ingestCommentsExchange,
  ingestInsightExchange,
  ingestJoinExchange,
} from "../../storage/ingest.ts";
import {
  createRun,
  ensureChannel,
  finishRun,
  type RunStatus,
  type TaskStatus,
  updateTask,
  upsertTask,
} from "../../storage/runs.ts";
import { fetchCommentsPage } from "../comments/request.ts";
import { fetchChannelInsightTab, parseChannelVariant } from "../insights/channel-request.ts";
import { fetchInsightTab } from "../insights/request.ts";
import { rawRowCount } from "../parsers/table.ts";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, type QuerySpec } from "../query/builder.ts";
import { JoinClient, type JoinExchange, type NodeOutcome } from "../query/client.ts";
import type { Transport } from "../query/transport.ts";
import { fetchMissingThumbnails, type ThumbnailRunResult } from "../thumbnail.ts";
import { localDay } from "../util/dates.ts";
import { PacedTransport } from "./pacing.ts";
import {
  type CaptureScope,
  DEFAULT_REQUEST_CAP,
  estimateRequests,
  groupBatches,
  type PlannedChannelInsight,
  type PlannedComments,
  type PlannedInsight,
  type PlannedItem,
  type PlannedJoin,
  planChannelPhase,
  planDetailPhase,
  planVideoPhase,
  type RequestEstimate,
} from "./planner.ts";
import { presetShape } from "./presets.ts";
import { buildScope, type CaptureRequest, CaptureSetupError, resolveScope } from "./scope.ts";
import {
  addRunRequests,
  FINISHED_TASK_STATES,
  findResumableRun,
  setRunScope,
  setRunStatus,
  setTaskResult,
  sourceTypesWithViews,
  taskCounts,
  taskStatus,
} from "./store.ts";

export const DEFAULT_MAX_REQUESTS = DEFAULT_REQUEST_CAP;
export const DEFAULT_CONCURRENCY = 2;
export const MAX_CONCURRENCY = 3;
export const DEFAULT_DELAY_MS = 400;
export const DEFAULT_JITTER_MS = 400;
/** Settled tasks in a row that failed with the same code before the run gives up. */
export const DEFAULT_MAX_SAME_FAILURES = 6;

export type Phase = "channel" | "videos" | "details";
export type StopReason = "signed_out" | "request_cap" | "cancelled" | "repeated_failures";

export type CaptureEvent =
  | { type: "run"; runId: number; resumed: boolean; scope: CaptureScope }
  | { type: "phase"; phase: Phase; tasks: number; alreadyDone: number; estimate: RequestEstimate }
  | {
      type: "task";
      kind: string;
      entityType: string;
      entityId: string;
      step: string;
      status: TaskStatus;
      rows: number | null;
      truncated: boolean;
      errorCode: string | null;
    }
  | { type: "stop"; reason: StopReason; message: string }
  | { type: "thumbnail"; videoId: string; status: "stored" | "failed"; reason: string | null };

export interface CaptureEngineOptions {
  db: Db;
  transport: Transport;
  /** The channel the session acts for; checked by the caller before the run. */
  channelId: string;
  toolVersion: string;
  trigger?: "cli" | "schedule" | "api";
  /** What to capture, for a new run. */
  request?: CaptureRequest;
  /** Continue this run instead: finished tasks are not repeated. */
  resumeRunId?: number;
  maxRequests?: number;
  concurrency?: number;
  delayMs?: number;
  jitterMs?: number;
  maxSameFailures?: number;
  signal?: AbortSignal;
  studioVersion?: string | null;
  uiLanguage?: string | null;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  onEvent?: (e: CaptureEvent) => void;
  /**
   * Downloads the thumbnails the channel's videos are missing once the analytics tasks are done, up to the preset's
   * cap, with a plain `fetch` straight to YouTube's image host (not through the transport, not counted as requests).
   * Left out, none are downloaded.
   */
  thumbnails?: { fetch?: typeof fetch; delayMs?: number };
}

export interface CaptureResult {
  runId: number;
  status: RunStatus;
  /** Requests sent by this invocation. */
  requests: number;
  tasks: Record<string, number>;
  truncated: number;
  stop: { reason: StopReason; message: string } | null;
  /** The thumbnail downloads after the analytics tasks; null when none were asked for. */
  thumbnails: ThumbnailRunResult | null;
  ms: number;
}

const RETRY_LATER = new Set(["aborted", "signed_out", "request_cap"]);

function truncatedAt(spec: QuerySpec): number {
  return spec.limit ?? (spec.dimensions.includes("DAY") ? MAX_PAGE_SIZE : DEFAULT_PAGE_SIZE);
}

/**
 * Runs a capture: plans the preset in three phases (the channel, then the videos, then traffic details), sends the
 * joins through JoinClient, the video insight tabs through fetchInsightTab, the channel analytics tabs through
 * fetchChannelInsightTab and the comment pages through fetchCommentsPage over a paced, capped transport, stores every
 * answer raw and parsed, and records each task's state as it settles. It stops early on sign-out, on the request cap,
 * on the caller's signal, or when tasks keep failing the same way; a stopped run can be resumed without repeating
 * finished tasks.
 */
export async function runCapture(opts: CaptureEngineOptions): Promise<CaptureResult> {
  const t0 = Date.now();
  const { db, channelId } = opts;
  const now = opts.now ?? (() => new Date());
  const emit = (e: CaptureEvent) => opts.onEvent?.(e);
  const controller = new AbortController();
  let stop: CaptureResult["stop"] = null;
  const halt = (reason: StopReason, message: string) => {
    if (stop) return;
    stop = { reason, message };
    emit({ type: "stop", reason, message });
    controller.abort(new Error(message));
  };
  const onUserAbort = () => halt("cancelled", "the run was interrupted");
  if (opts.signal?.aborted) onUserAbort();
  opts.signal?.addEventListener("abort", onUserAbort, { once: true });

  const maxRequests = opts.maxRequests ?? DEFAULT_MAX_REQUESTS;
  const paced = new PacedTransport(opts.transport, {
    maxRequests,
    delayMs: opts.delayMs ?? DEFAULT_DELAY_MS,
    jitterMs: opts.jitterMs ?? DEFAULT_JITTER_MS,
    onCap: () => halt("request_cap", `request cap of ${maxRequests} reached; continue with capture --resume`),
    ...(opts.sleep ? { sleep: opts.sleep } : {}),
    ...(opts.random ? { random: opts.random } : {}),
  });

  let runId: number;
  let scope: CaptureScope;
  if (opts.resumeRunId !== undefined) {
    const prev = findResumableRun(db, { runId: opts.resumeRunId });
    if (!prev) throw new CaptureSetupError(`no run ${opts.resumeRunId}`);
    if (prev.channelId !== channelId) throw new CaptureSetupError(`run ${prev.id} belongs to another channel`);
    if (!prev.scope) throw new CaptureSetupError(`run ${prev.id} has no stored plan to resume`);
    runId = prev.id;
    scope = prev.scope;
    setRunStatus(db, runId, "running");
  } else {
    if (!opts.request) throw new CaptureSetupError("nothing to capture: no request and no run to resume");
    scope = buildScope(opts.request, localDay(now()));
    ensureChannel(db, { id: channelId });
    runId = createRun(db, {
      channelId,
      trigger: opts.trigger ?? "cli",
      preset: scope.preset,
      scope,
      toolVersion: opts.toolVersion,
      startedAt: now().toISOString(),
      studioVersion: opts.studioVersion ?? null,
      uiLanguage: opts.uiLanguage ?? null,
    });
  }
  emit({ type: "run", runId, resumed: opts.resumeRunId !== undefined, scope });

  const taskOf = new Map<string, number>();
  const parseErrors = new Map<string, string>();
  let streak = { code: "", n: 0 };
  let reported = 0;
  const flushRequests = () => {
    addRunRequests(db, runId, paced.sent - reported);
    reported = paced.sent;
  };

  const onExchange = (ex: JoinExchange) => {
    if (ex.status === 0) return;
    const single = ex.nodes.length === 1 ? taskOf.get(ex.nodes[0]?.id as string) : undefined;
    const r = ingestJoinExchange(
      db,
      { runId, channelId, capturedAt: ex.startedAt, snapshotDate: scope.today, taskId: single ?? null },
      { path: ex.path, request: ex.request, status: ex.status, response: ex.response, nodes: ex.nodes },
    );
    const idOfKey = new Map(ex.nodes.map((n) => [n.key, n.id]));
    for (const e of r.errors) {
      const id = idOfKey.get(e.key);
      if (id) parseErrors.set(id, e.message);
    }
  };
  const client = new JoinClient({
    transport: paced,
    concurrency: 1,
    signal: controller.signal,
    now,
    ...(opts.sleep ? { sleep: opts.sleep } : {}),
    onExchange,
  });

  const track = (status: TaskStatus, code: string | null) => {
    if (status !== "failed" || !code) {
      streak = { code: "", n: 0 };
      return;
    }
    streak = streak.code === code ? { code, n: streak.n + 1 } : { code, n: 1 };
    if (streak.n >= (opts.maxSameFailures ?? DEFAULT_MAX_SAME_FAILURES))
      halt("repeated_failures", `${streak.n} tasks in a row failed with ${code}`);
  };

  const settle = (
    item: PlannedItem,
    taskId: number,
    r: { status: TaskStatus; attempts: number; code: string | null; error: string | null; rows: number | null },
    truncated = false,
    counted = true,
    checks?: { section: CheckSection; outcome: CheckOutcome }[],
  ) => {
    const at = now().toISOString();
    updateTask(db, taskId, {
      status: r.status,
      attempts: r.attempts,
      errorCode: r.code,
      error: r.error,
      finishedAt: at,
    });
    setTaskResult(db, taskId, { rowCount: r.rows, truncated });
    if (r.status === "ok" || r.status === "empty") {
      const section = sectionOfStep(item.task.entityType, item.task.step);
      const videoId = item.task.entityType === "VIDEO" ? item.task.entityId : null;
      for (const c of checks ?? (section ? [{ section, outcome: r.status }] : []))
        recordCheck(db, { channelId, videoId, section: c.section, outcome: c.outcome, checkedAt: at, runId });
    }
    emit({
      type: "task",
      kind: item.task.kind,
      entityType: item.task.entityType,
      entityId: item.task.entityId,
      step: item.task.step,
      status: r.status,
      rows: r.rows,
      truncated,
      errorCode: r.code,
    });
    if (counted && r.status !== "pending") track(r.status, r.code);
  };

  /** Settles one node; the failure streak is counted per request by the caller, not per node. */
  const settleJoin = (
    item: PlannedJoin,
    taskId: number,
    o: NodeOutcome,
  ): { status: TaskStatus; code: string | null } => {
    let status: TaskStatus = o.status;
    let code = o.error?.code ?? null;
    let error = o.error?.message ?? null;
    if (status === "failed" && code === "transport_error" && paced.capped) code = "request_cap";
    if (status === "failed" && code && RETRY_LATER.has(code)) status = "pending";
    const parseError = parseErrors.get(item.spec.id);
    if (parseError && (status === "ok" || status === "empty")) {
      status = "failed";
      code = "parse_error";
      error = parseError;
    }
    const table = o.result?.resultTable;
    const rows = table ? rawRowCount(table) : null;
    const truncated = rows !== null && item.spec.dimensions.length > 0 && rows >= truncatedAt(item.spec);
    settle(item, taskId, { status, attempts: o.attempts, code, error, rows }, truncated, false);
    if (o.error?.code === "signed_out") halt("signed_out", "Studio answered as signed out");
    return { status, code };
  };

  const runInsight = async (item: PlannedInsight, taskId: number) => {
    let attempts = 0;
    for (;;) {
      attempts++;
      const ex = await fetchInsightTab(paced, item.videoId, item.tab, { signal: controller.signal, now });
      if (ex.status === 0) {
        const code = paced.capped ? "request_cap" : controller.signal.aborted ? "aborted" : "transport_error";
        if (code === "transport_error" && attempts <= 2 && !stop) {
          await (opts.sleep ?? defaultSleep)(1000 * 2 ** (attempts - 1));
          continue;
        }
        settle(item, taskId, {
          status: RETRY_LATER.has(code) ? "pending" : "failed",
          attempts,
          code,
          error: ex.error ?? null,
          rows: null,
        });
        return;
      }
      if (ex.status === 401 || ex.status === 403) {
        settle(item, taskId, {
          status: "pending",
          attempts,
          code: "signed_out",
          error: `HTTP ${ex.status}`,
          rows: null,
        });
        halt("signed_out", "Studio answered as signed out");
        return;
      }
      if ((ex.status === 429 || ex.status >= 500) && attempts <= 2 && !stop) {
        await (opts.sleep ?? defaultSleep)(1000 * 2 ** (attempts - 1));
        continue;
      }
      const ingested = ingestInsightExchange(
        db,
        { runId, channelId, capturedAt: ex.startedAt, snapshotDate: scope.today, taskId },
        {
          path: ex.path,
          videoId: item.videoId,
          tab: item.tab,
          request: ex.request,
          status: ex.status,
          response: ex.response,
        },
      );
      if (ex.status !== 200) {
        settle(item, taskId, { status: "failed", attempts, code: `http_${ex.status}`, error: null, rows: null });
        return;
      }
      const rows = ingested.counts.retention + ingested.counts.insightSeries;
      if (ingested.errors.length) {
        settle(item, taskId, {
          status: "failed",
          attempts,
          code: "parse_error",
          error: ingested.errors.map((e) => e.message).join("\n"),
          rows,
        });
        return;
      }
      settle(
        item,
        taskId,
        { status: rows > 0 ? "ok" : "empty", attempts, code: null, error: null, rows },
        false,
        true,
        [{ section: "retention", outcome: ingested.counts.retention > 0 ? "ok" : "empty" }],
      );
      return;
    }
  };

  const runChannelInsight = async (item: PlannedChannelInsight, taskId: number) => {
    let attempts = 0;
    for (;;) {
      attempts++;
      const exchanges = await fetchChannelInsightTab(paced, channelId, item.tab, {
        ...parseChannelVariant(item.variant),
        signal: controller.signal,
        now,
      });
      let rows = 0;
      let lists = 0;
      let grid = 0;
      const errors: string[] = [];
      for (const ex of exchanges) {
        if (ex.status === 0) continue;
        const r = ingestChannelInsightExchange(
          db,
          { runId, channelId, capturedAt: ex.startedAt, snapshotDate: scope.today, taskId },
          {
            path: ex.path,
            tab: ex.tab,
            variant: ex.variant,
            part: ex.part,
            request: ex.request,
            status: ex.status,
            response: ex.response,
          },
        );
        rows += r.counts.audienceActivity + r.counts.insightLists + r.counts.channelSeries;
        lists += r.counts.insightLists;
        grid += r.counts.audienceActivity;
        errors.push(...r.errors.map((e) => e.message));
      }
      const last = exchanges.at(-1) as (typeof exchanges)[number];
      if (last.status === 0) {
        const code = paced.capped ? "request_cap" : controller.signal.aborted ? "aborted" : "transport_error";
        if (code === "transport_error" && attempts <= 2 && !stop) {
          await (opts.sleep ?? defaultSleep)(1000 * 2 ** (attempts - 1));
          continue;
        }
        settle(item, taskId, {
          status: RETRY_LATER.has(code) ? "pending" : "failed",
          attempts,
          code,
          error: last.error ?? null,
          rows: null,
        });
        return;
      }
      if (last.status === 401 || last.status === 403) {
        settle(item, taskId, {
          status: "pending",
          attempts,
          code: "signed_out",
          error: `HTTP ${last.status}`,
          rows: null,
        });
        halt("signed_out", "Studio answered as signed out");
        return;
      }
      if ((last.status === 429 || last.status >= 500) && attempts <= 2 && !stop) {
        await (opts.sleep ?? defaultSleep)(1000 * 2 ** (attempts - 1));
        continue;
      }
      if (last.status !== 200) {
        settle(item, taskId, { status: "failed", attempts, code: `http_${last.status}`, error: null, rows: null });
        return;
      }
      if (errors.length) {
        settle(item, taskId, { status: "failed", attempts, code: "parse_error", error: errors.join("\n"), rows });
        return;
      }
      const checks: { section: CheckSection; outcome: CheckOutcome }[] = [
        { section: "channel_cards", outcome: lists > 0 ? "ok" : "empty" },
      ];
      if (item.tab === "audience") checks.push({ section: "audience_grid", outcome: grid > 0 ? "ok" : "empty" });
      settle(
        item,
        taskId,
        { status: rows > 0 ? "ok" : "empty", attempts, code: null, error: null, rows },
        false,
        true,
        checks,
      );
      return;
    }
  };

  /**
   * Reads the comment list newest first, one page after another, up to the preset's page cap. It stops early at the
   * end of the list, or at a page whose comments are all stored already with the same like and reply counts. Stopped
   * at the cap with more to read, the task is flagged as truncated.
   */
  const runComments = async (item: PlannedComments, taskId: number) => {
    let attempts = 0;
    let sent = 0;
    let rows = 0;
    let pages = 0;
    let continuation: string | null = null;
    let more = true;
    while (more && pages < item.maxPages) {
      attempts++;
      sent++;
      const ex = await fetchCommentsPage(paced, channelId, pages, continuation, { signal: controller.signal, now });
      if (ex.status === 0) {
        const code = paced.capped ? "request_cap" : controller.signal.aborted ? "aborted" : "transport_error";
        if (code === "transport_error" && attempts <= 2 && !stop) {
          await (opts.sleep ?? defaultSleep)(1000 * 2 ** (attempts - 1));
          continue;
        }
        settle(item, taskId, {
          status: RETRY_LATER.has(code) ? "pending" : "failed",
          attempts: sent,
          code,
          error: ex.error ?? null,
          rows: rows || null,
        });
        return;
      }
      if (ex.status === 401 || ex.status === 403) {
        settle(item, taskId, {
          status: "pending",
          attempts: sent,
          code: "signed_out",
          error: `HTTP ${ex.status}`,
          rows: rows || null,
        });
        halt("signed_out", "Studio answered as signed out");
        return;
      }
      if ((ex.status === 429 || ex.status >= 500) && attempts <= 2 && !stop) {
        await (opts.sleep ?? defaultSleep)(1000 * 2 ** (attempts - 1));
        continue;
      }
      const r = ingestCommentsExchange(
        db,
        { runId, channelId, capturedAt: ex.startedAt, snapshotDate: scope.today, taskId },
        { path: ex.path, page: ex.page, request: ex.request, status: ex.status, response: ex.response },
      );
      if (ex.status !== 200) {
        settle(item, taskId, { status: "failed", attempts: sent, code: `http_${ex.status}`, error: null, rows });
        return;
      }
      if (r.errors.length) {
        const error = r.errors.map((e) => e.message).join("\n");
        settle(item, taskId, { status: "failed", attempts: sent, code: "parse_error", error, rows });
        return;
      }
      rows += r.counts.comments;
      pages++;
      attempts = 0;
      continuation = r.page.continuation;
      more = continuation !== null && r.page.comments > 0 && r.page.unchanged < r.page.comments;
    }
    settle(
      item,
      taskId,
      { status: rows > 0 ? "ok" : "empty", attempts: sent, code: null, error: null, rows },
      more && pages >= item.maxPages,
    );
  };

  const concurrency = Math.min(MAX_CONCURRENCY, Math.max(1, opts.concurrency ?? DEFAULT_CONCURRENCY));
  const pool = async <T>(queue: T[], work: (x: T) => Promise<void>) => {
    const worker = async () => {
      for (let x = queue.shift(); x !== undefined && !stop; x = queue.shift()) await work(x);
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  };

  const execute = async (phase: Phase, items: PlannedItem[]) => {
    const open: { item: PlannedItem; taskId: number }[] = [];
    for (const item of items) {
      const taskId = upsertTask(db, { runId, ...item.task });
      if (FINISHED_TASK_STATES.has(taskStatus(db, taskId) ?? "")) continue;
      open.push({ item, taskId });
      if (item.type === "join") taskOf.set(item.spec.id, taskId);
    }
    emit({
      type: "phase",
      phase,
      tasks: items.length,
      alreadyDone: items.length - open.length,
      estimate: estimateRequests(open.map((o) => o.item)),
    });
    if (stop) return;
    const joins = open.filter((o): o is { item: PlannedJoin; taskId: number } => o.item.type === "join");
    const bySpec = new Map(joins.map((j) => [j.item.spec.id, j]));
    const groups = groupBatches(joins.map((j) => j.item));
    for (const r of groups.rejected) {
      const j = bySpec.get(r.spec.id);
      if (j)
        settle(j.item, j.taskId, {
          status: "invalid",
          attempts: 0,
          code: r.status === "invalid" ? "incompatible" : "unverified",
          error: r.reasons.join("; "),
          rows: null,
        });
    }
    await pool([...groups.batches], async (batch) => {
      const started = now().toISOString();
      for (const s of batch.specs)
        updateTask(db, bySpec.get(s.id)?.taskId as number, { status: "running", startedAt: started });
      const outcomes = await client.run(batch.specs);
      const settled: { status: TaskStatus; code: string | null }[] = [];
      for (const o of outcomes) {
        const j = bySpec.get(o.id);
        if (j) settled.push(settleJoin(j.item, j.taskId, o));
      }
      const counted = settled.filter((x) => x.status !== "pending");
      if (counted.length) {
        const failed = counted.every((x) => x.status === "failed");
        track(failed ? "failed" : "ok", failed ? (counted[0]?.code ?? null) : null);
      }
    });
    const others = open.filter(
      (o): o is { item: PlannedInsight | PlannedChannelInsight | PlannedComments; taskId: number } =>
        o.item.type !== "join",
    );
    await pool([...others], async (x) => {
      updateTask(db, x.taskId, { status: "running", startedAt: now().toISOString() });
      if (x.item.type === "channel_insight") await runChannelInsight(x.item, x.taskId);
      else if (x.item.type === "comments") await runComments(x.item, x.taskId);
      else await runInsight(x.item, x.taskId);
    });
    for (const o of open) {
      if (taskStatus(db, o.taskId) === "running")
        updateTask(db, o.taskId, { status: "pending", errorCode: stop ? "aborted" : null });
    }
    flushRequests();
  };

  try {
    await execute("channel", planChannelPhase(scope, channelId));
    if (!stop) {
      if (!scope.resolved) {
        scope = {
          ...scope,
          resolved: resolveScope(db, channelId, scope, undefined, { requestCap: maxRequests, spent: paced.sent }),
        };
        setRunScope(db, runId, scope);
      }
      await execute("videos", planVideoPhase(scope, channelId));
    }
    if (!stop) {
      const detailPeriod = scope.custom ? `${scope.custom.from}..${scope.custom.to}` : null;
      const videos = new Map(
        (scope.resolved?.selected ?? []).map((v) => [
          v.id,
          sourceTypesWithViews(db, "VIDEO", v.id, detailPeriod ?? "lifetime"),
        ]),
      );
      const channel = sourceTypesWithViews(db, "CHANNEL", channelId, detailPeriod ?? "28d");
      await execute("details", planDetailPhase(scope, channelId, { channel, videos }));
    }
  } catch (e) {
    flushRequests();
    finishRun(db, runId, { status: "failed", error: e instanceof Error ? e.message : String(e) });
    throw e;
  } finally {
    opts.signal?.removeEventListener("abort", onUserAbort);
  }

  let thumbnails: ThumbnailRunResult | null = null;
  const thumbnailCap = presetShape(scope.preset).thumbnails;
  if (opts.thumbnails && thumbnailCap > 0 && (stop as CaptureResult["stop"])?.reason !== "cancelled")
    thumbnails = await fetchMissingThumbnails({
      db,
      channelId,
      limit: thumbnailCap,
      now,
      ...(opts.thumbnails.fetch ? { fetch: opts.thumbnails.fetch } : {}),
      ...(opts.thumbnails.delayMs !== undefined ? { delayMs: opts.thumbnails.delayMs } : {}),
      ...(opts.sleep ? { sleep: opts.sleep } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
      onResult: (r) =>
        emit({
          type: "thumbnail",
          videoId: r.videoId,
          status: r.status,
          reason: r.status === "failed" ? r.reason : null,
        }),
    });

  const tasks = taskCounts(db, runId);
  const failed = tasks.failed ?? 0;
  const finalStop = stop as CaptureResult["stop"];
  const status: RunStatus =
    finalStop?.reason === "signed_out"
      ? "needs_login"
      : finalStop?.reason === "cancelled"
        ? "cancelled"
        : finalStop?.reason === "repeated_failures"
          ? "failed"
          : finalStop || failed
            ? "partial"
            : "done";
  finishRun(db, runId, {
    status,
    error: finalStop?.message ?? (failed ? `${failed} task${failed === 1 ? "" : "s"} failed` : null),
    finishedAt: now().toISOString(),
    studioVersion: opts.studioVersion ?? null,
  });
  const truncated =
    db
      .prepare("SELECT count(*) AS n FROM capture_tasks WHERE run_id = :id AND truncated = 1")
      .get<{ n: number }>({ id: runId })?.n ?? 0;
  return {
    runId,
    status,
    requests: paced.sent,
    tasks,
    truncated,
    stop: finalStop,
    thumbnails,
    ms: Date.now() - t0,
  };
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
