import { refreshChannelAvatar } from "../../core/avatar.ts";
import type { StudioIdentity } from "../../core/browser/session.ts";
import { termsAccepted, termsMessage } from "../../core/browser/terms.ts";
import { SignedOutError } from "../../core/browser/transport.ts";
import { planDryRun } from "../../core/capture/dry-run.ts";
import {
  type CaptureEvent,
  type CaptureResult,
  DEFAULT_CONCURRENCY,
  DEFAULT_DELAY_MS,
  DEFAULT_MAX_REQUESTS,
  runCapture,
} from "../../core/capture/engine.ts";
import { DEFAULT_MAX_VIDEOS, type PlannedItem, type VideoSelection } from "../../core/capture/planner.ts";
import { isPreset, PRESETS, type Preset } from "../../core/capture/presets.ts";
import { type CaptureRequest, CaptureSetupError } from "../../core/capture/scope.ts";
import { findResumableRun } from "../../core/capture/store.ts";
import {
  CAPTURE_MODES,
  type CaptureMode,
  connectStudio,
  isCaptureMode,
  resolveMode,
  type StudioConnection,
} from "../../core/connect.ts";
import { SessionFileError } from "../../core/session/store.ts";
import { localDay } from "../../core/util/dates.ts";
import { ProfileLock, readProfileLock } from "../../service/profile-lock.ts";
import { activeRunById, reapStaleRuns } from "../../storage/active-run.ts";
import type { Db } from "../../storage/db.ts";
import { getChannel, listChannels } from "../../storage/queries.ts";
import { ensureChannel, finishRun } from "../../storage/runs.ts";
import { CliError, type CommandContext, ExitCode, wrapDbErrors } from "../context.ts";
import { toolVersion } from "../main.ts";
import { defineCommand } from "../registry.ts";
import { browserError } from "./login.ts";

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function intOption(ctx: CommandContext, name: string, min = 1): number | undefined {
  const v = ctx.options[name];
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min) throw new CliError(`--${name} takes a whole number of at least ${min}`);
  return n;
}

function videoIds(ctx: CommandContext): string[] | undefined {
  const raw = ctx.options.video;
  if (raw === undefined) return undefined;
  const ids = (Array.isArray(raw) ? raw : [String(raw)]).flatMap((v) => v.split(",")).map((s) => s.trim());
  const bad = ids.filter((id) => !VIDEO_ID.test(id));
  if (bad.length || !ids.length) throw new CliError(`not a video id: ${bad[0] ?? "(empty)"}`);
  return ids;
}

/** The request for a preset with the default video selection, as `capture --preset <name>` with no other option. */
export function presetRequest(preset: Preset): CaptureRequest {
  return { preset, selection: { maxVideos: DEFAULT_MAX_VIDEOS }, custom: null, maxBackfillDays: null };
}

function buildRequest(ctx: CommandContext): CaptureRequest {
  const preset = String(ctx.options.preset ?? "quick");
  if (!isPreset(preset)) throw new CliError(`--preset is one of ${PRESETS.join(", ")}`);
  const from = ctx.options.from as string | undefined;
  const to = ctx.options.to as string | undefined;
  if ((from === undefined) !== (to === undefined)) throw new CliError("--from and --to go together");
  const selection: VideoSelection = { maxVideos: intOption(ctx, "max-videos") ?? DEFAULT_MAX_VIDEOS };
  const ids = videoIds(ctx);
  if (ids) selection.videos = ids;
  const latest = intOption(ctx, "latest");
  if (latest !== undefined) selection.latest = latest;
  if (ctx.options.since !== undefined) selection.since = String(ctx.options.since);
  return {
    preset: preset as Preset,
    selection,
    custom: from && to ? { from, to } : null,
    maxBackfillDays: intOption(ctx, "max-backfill-days") ?? null,
  };
}

/** `--mode`, checked against `--cdp`. */
export function modeOption(ctx: CommandContext): CaptureMode | null {
  const raw = ctx.options.mode as string | undefined;
  if (raw === undefined) return null;
  if (!isCaptureMode(raw)) throw new CliError(`--mode is one of ${CAPTURE_MODES.join(", ")}`);
  if (ctx.options.cdp !== undefined && raw !== "browser") throw new CliError("--cdp always captures in browser mode");
  return raw;
}

/** The channel named by --channel, else the only stored channel of the profile, else null. */
function storedChannel(
  db: Db,
  ctx: CommandContext,
): { id: string; title: string | null; profile?: string | null } | null {
  const named = ctx.options.channel as string | undefined;
  if (named) {
    const c = getChannel(db, named);
    if (!c) throw new CliError(`unknown channel: ${named} (run \`plaudo-yt login\` first)`);
    return c;
  }
  const mine = listChannels(db).filter((c) => (c.profile ?? "main") === ctx.profile);
  return mine.length === 1 ? (mine[0] as { id: string; title: string | null }) : null;
}

function summarize(items: PlannedItem[]): string[] {
  const groups = new Map<string, { entities: Set<string>; n: number }>();
  for (const i of items) {
    const parts = i.task.step.split(":");
    const head = parts[0] === "dim" || parts[0] === "detail" ? `${parts[0]}:${parts[1]}` : (parts[0] as string);
    const key = `${i.task.entityType === "CHANNEL" ? "channel" : "video"} ${head}`;
    const g = groups.get(key) ?? { entities: new Set<string>(), n: 0 };
    g.entities.add(i.task.entityId);
    g.n++;
    groups.set(key, g);
  }
  return [...groups.entries()].map(([k, g]) => `    ${k}: ${g.n} task${g.n === 1 ? "" : "s"}`);
}

function progressPrinter(ctx: CommandContext) {
  const write = (t: string) => {
    if (ctx.options.quiet !== true) ctx.out.error(t);
  };
  let done = 0;
  return (e: CaptureEvent) => {
    if (e.type === "run") write(`${e.resumed ? "resuming" : "started"} run ${e.runId} (preset ${e.scope.preset})`);
    else if (e.type === "phase")
      write(
        `phase ${e.phase}: ${e.tasks - e.alreadyDone} task${e.tasks - e.alreadyDone === 1 ? "" : "s"}` +
          `${e.alreadyDone ? ` (${e.alreadyDone} already done)` : ""}, about ${e.estimate.total} request${e.estimate.total === 1 ? "" : "s"}`,
      );
    else if (e.type === "task") {
      done++;
      const flag = e.truncated ? " truncated" : "";
      const line = `  ${e.status.padEnd(7)} ${e.entityType === "CHANNEL" ? "channel" : e.entityId} ${e.step}${e.rows !== null ? ` (${e.rows} rows${flag})` : ""}${e.errorCode ? ` [${e.errorCode}]` : ""}`;
      if (ctx.verbose || e.status === "failed" || e.truncated) write(line);
      else if (done % 25 === 0) write(`  ${done} tasks settled`);
    } else if (e.type === "stop") write(`stopping: ${e.message}`);
    else if (e.type === "thumbnail" && e.status === "failed")
      ctx.out.debug(`thumbnail ${e.videoId}: not stored (${e.reason})`);
  };
}

export interface ChannelCaptureOptions {
  db: Db;
  /** What to capture; null with `resume`. */
  request: CaptureRequest | null;
  /** Continue a run instead: the one with `runId`, else the newest unfinished run (of `channelId` when given). */
  resume?: { runId?: number } | null;
  /** The stored channel Studio must show, or null for the channel Studio shows. */
  channelId: string | null;
  /** Null: the profile stored with the resumed run's channel, else the global `--profile` (main by default). */
  profile: string | null;
  mode: CaptureMode | null;
  cdpUrl?: string | null;
  chromePath?: string | null;
  maxRequests?: number;
  concurrency?: number;
  delayMs?: number;
  keepOpen?: boolean;
}

export interface ChannelCaptureOutcome {
  /** The engine's result; null when the capture stopped on an unexpected error. */
  result: CaptureResult | null;
  /** The run, once one was stored. */
  runId: number | null;
  channelId: string | null;
  mode: string;
  /** The unexpected error's message, already printed. */
  error: string | null;
  exitCode: ExitCode;
}

/** Signals that stop a capture the way Ctrl+C does: a closed terminal and a kill end the run as cancelled. */
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * The capture `capture` and `login` run: takes the profile, connects, checks the channel, stores its picture and runs
 * the engine, with progress on stderr and the summary lines on stdout. Problems before the run (the profile in use,
 * signed out, another channel) throw CliError. Any other error is printed as `capture failed:` with the run and the
 * resume command, the run is ended as failed, and the outcome carries exit code 1. Ctrl+C, SIGTERM and SIGHUP end the
 * run as cancelled.
 */
export async function captureChannel(ctx: CommandContext, o: ChannelCaptureOptions): Promise<ChannelCaptureOutcome> {
  const { db } = o;
  const reaped = wrapDbErrors(() => reapStaleRuns(db));
  for (const id of reaped) ctx.out.debug(`run ${id} was left running by a process that stopped; marked failed`);
  const prev = o.resume
    ? findResumableRun(db, {
        ...(o.resume.runId ? { runId: o.resume.runId } : {}),
        ...(o.channelId ? { channelId: o.channelId } : {}),
      })
    : null;
  if (o.resume && !prev) throw new CliError("no unfinished run to resume");
  const profile =
    o.profile ?? (prev ? wrapDbErrors(() => getChannel(db, prev.channelId)?.profile) : null) ?? ctx.profile;
  const connectOptions = {
    home: ctx.home,
    profile,
    mode: o.mode,
    cdpUrl: o.cdpUrl ?? null,
    chromePath: o.chromePath ?? null,
    env: ctx.env,
    signInWaitMs: 10 * 60_000,
    onNotice: (t: string) => {
      if (ctx.options.quiet !== true) ctx.out.error(t);
    },
    ...(ctx.fetch ? { fetch: ctx.fetch } : {}),
  };
  ctx.out.debug(`mode ${resolveMode(connectOptions)}, profile ${profile}`);

  let releaseProfile: (() => void) | null;
  try {
    releaseProfile = new ProfileLock(ctx.home).take(profile, "capture");
  } catch (e) {
    throw browserError(e) ?? e;
  }
  if (!releaseProfile) {
    const held = readProfileLock(ctx.home, profile);
    throw new CliError(
      `profile ${profile} is in use by another ${held?.use === "login" ? "sign-in" : "capture"}${held ? ` (process ${held.pid})` : ""}; wait for it to finish`,
      ExitCode.failedTasks,
    );
  }
  let attached: StudioConnection;
  try {
    attached = await connectStudio(connectOptions);
  } catch (e) {
    releaseProfile();
    if (e instanceof SignedOutError) throw new CliError(e.message, ExitCode.signedOut);
    if (e instanceof SessionFileError) throw new CliError(e.message, ExitCode.signedOut);
    throw browserError(e) ?? e;
  }
  const controller = new AbortController();
  const onStop = () => controller.abort();
  for (const s of STOP_SIGNALS) process.once(s, onStop);
  let result: CaptureResult;
  let identity: StudioIdentity | null = null;
  let runId: number | null = prev?.id ?? null;
  const printer = progressPrinter(ctx);
  try {
    const state = await attached.identify(prev?.channelId ?? o.channelId);
    if (state.state !== "signed_in")
      throw new CliError(
        state.state === "signed_out"
          ? "signed out: run `plaudo-yt login` and sign in again"
          : "Studio did not show a channel; open the window with `plaudo-yt login` and check it",
        ExitCode.signedOut,
      );
    identity = state.identity;
    const expected = prev?.channelId ?? o.channelId;
    if (expected && expected !== identity.channelId)
      throw new CliError(
        `Studio shows another channel than ${prev ? `run ${prev.id}` : "--channel"} was planned for; switch channels in the window first`,
        ExitCode.signedOut,
      );
    const transport = attached.transport(identity.channelId);
    let rec: Awaited<ReturnType<NonNullable<typeof transport.prepare>>> | null = null;
    try {
      rec = transport.prepare ? await transport.prepare() : null;
      if (rec?.channelId && rec.channelId !== identity.channelId)
        throw new CliError("the recorded request acts for another channel", ExitCode.signedOut);
    } catch (e) {
      if (e instanceof SignedOutError) throw new CliError(`signed out: ${e.message}`, ExitCode.signedOut);
      throw e;
    }
    const id = identity;
    wrapDbErrors(() => ensureChannel(db, { id: id.channelId, title: id.channelTitle, profile }));
    const avatar = await refreshChannelAvatar({
      db,
      transport,
      channelId: id.channelId,
      signal: controller.signal,
      ...(ctx.fetch ? { fetch: ctx.fetch } : {}),
    });
    ctx.out.debug(`avatar: ${avatar.status}${avatar.status === "failed" ? ` (${avatar.reason})` : ""}`);
    try {
      result = await runCapture({
        db,
        transport,
        channelId: id.channelId,
        toolVersion: toolVersion(),
        trigger: "cli",
        ...(prev ? { resumeRunId: prev.id } : { request: o.request as CaptureRequest }),
        maxRequests: o.maxRequests ?? DEFAULT_MAX_REQUESTS,
        concurrency: o.concurrency ?? DEFAULT_CONCURRENCY,
        ...(o.delayMs !== undefined ? { delayMs: o.delayMs, jitterMs: Math.round(o.delayMs / 2) } : {}),
        signal: controller.signal,
        studioVersion: rec?.clientVersion ?? id.clientVersion,
        uiLanguage: rec?.uiLanguage ?? id.uiLanguage,
        onEvent: (e) => {
          if (e.type === "run") runId = e.runId;
          printer(e);
        },
        thumbnails: ctx.fetch ? { fetch: ctx.fetch } : {},
        ...(ctx.sleep ? { sleep: ctx.sleep } : {}),
      });
    } catch (e) {
      if (e instanceof CaptureSetupError) throw new CliError(e.message);
      throw e;
    }
  } catch (e) {
    if (e instanceof SignedOutError) throw new CliError(`signed out: ${e.message}`, ExitCode.signedOut);
    if (e instanceof CliError) throw e;
    return unexpectedFailure(ctx, db, e, runId, identity?.channelId ?? null, attached.mode ?? "browser");
  } finally {
    for (const s of STOP_SIGNALS) process.removeListener(s, onStop);
    await attached.release({ keepOpen: o.keepOpen === true }).catch(() => {});
    releaseProfile();
  }

  const t = result.tasks;
  ctx.out.line(
    `run ${result.runId} ${result.status}: ${result.requests} requests in ${(result.ms / 1000).toFixed(1)} s; tasks ok ${t.ok ?? 0}, empty ${t.empty ?? 0}, invalid ${t.invalid ?? 0}, failed ${t.failed ?? 0}, pending ${t.pending ?? 0}${result.truncated ? `; ${result.truncated} truncated tables` : ""}`,
  );
  if (result.stop) ctx.out.line(`stopped: ${result.stop.message}`);
  if (result.thumbnails?.tried)
    ctx.out.line(
      `thumbnails: ${result.thumbnails.stored} stored${result.thumbnails.failed ? `, ${result.thumbnails.failed} not available (tried again in a day)` : ""}`,
    );
  if (result.status !== "done" && result.status !== "needs_login" && (t.pending ?? 0) + (t.failed ?? 0) > 0)
    ctx.out.line(`continue with: plaudo-yt capture --resume ${result.runId}`);
  return {
    result,
    runId: result.runId,
    channelId: identity?.channelId ?? null,
    mode: attached.mode ?? "browser",
    error: null,
    exitCode:
      result.status === "needs_login"
        ? ExitCode.signedOut
        : result.status === "done"
          ? ExitCode.ok
          : ExitCode.failedTasks,
  };
}

/** Prints an unexpected capture error with the run to resume, and ends that run as failed if it is still open. */
function unexpectedFailure(
  ctx: CommandContext,
  db: Db,
  e: unknown,
  runId: number | null,
  channelId: string | null,
  mode: string,
): ChannelCaptureOutcome {
  const message = e instanceof Error ? e.message : String(e);
  ctx.out.error(`capture failed: ${ctx.verbose && e instanceof Error ? (e.stack ?? message) : message}`);
  if (runId !== null) {
    try {
      if (activeRunById(db, runId)) finishRun(db, runId, { status: "failed", error: message });
    } catch {
      // The database itself may be what failed; the run is then ended as interrupted by a later start.
    }
    ctx.out.error(`run ${runId} failed; continue with: plaudo-yt capture --resume ${runId}`);
  }
  return { result: null, runId, channelId, mode, error: message, exitCode: ExitCode.failedTasks };
}

export default defineCommand({
  name: "capture",
  summary: "Capture the channel's analytics from Studio into the database",
  usage:
    "capture [--preset channel|quick|standard|full] [--video <id,id>] [--latest <n>] [--since <day>] [--from <day> --to <day>] [--resume [run-id]] [--dry-run] [--mode http|browser|auto] [--cdp <url>]",
  description: [
    "channel   channel totals and breakdowns, the video list, the daily series of the channel and of every video",
    "quick     channel, plus the insight tabs and the retention curve of the selected videos, and the newest comments",
    "standard  quick, plus traffic sources and their details, geography, device, age, gender and subscription status",
    "full      every breakdown the compatibility table vouches for",
    "",
    "Comments (read only, published ones, newest first): up to 5 pages of 10 threads in quick, 15 in standard and 30",
    "in full. Paging stops at a page whose comments are all stored already with the same like and reply counts.",
    "",
    "Thumbnails: after the analytics, the videos' missing thumbnails are downloaded from i.ytimg.com, newest first, up",
    "to 50 in quick, 150 in standard and 400 in full, with a plain request (no cookies) that is not a Studio request.",
    "One that fails is tried again a day later.",
    "",
    "Selected videos: --video, else --since and --latest, else those published in the last 28 days (or the newest 3).",
    "Without --video, --since or --latest, a run also asks for the retention of videos that have no curve yet,",
    "insight tabs only, inside the request cap: in quick up to 10 that no capture asked yet, oldest first; in",
    "standard and full every video without a stored curve. The others wait for a later run.",
    "A first run backfills daily series from each video's publish day (--max-backfill-days caps it); later runs fetch",
    "the days since the last stored day plus a small overlap.",
    "",
    "Modes: http (the default) sends the requests from this process with the session `login` saved and starts no",
    "browser; with no saved session the run stops with exit code 3 and says to run `plaudo-yt login`. browser sends",
    "them from a tab of the tool's own in the profile's Chrome (only with --mode browser, and always with --cdp); auto",
    "is http, and on sign-out opens the profile's Chrome to save the session again. PLAUDO_NO_ROTATE=1 turns off",
    "cookie rotation in http mode.",
    "",
    "Ctrl+C, a closed terminal or a kill (SIGTERM) stops the run as cancelled; --resume continues it. A run left",
    "running by a process that ended without stopping it (a crash, a power cut) is marked failed by the next capture or",
    "`serve`, and --resume continues it too. `plaudo-yt login` starts a full capture by itself after a sign-in.",
  ].join("\n"),
  options: {
    preset: { type: "string", value: "<name>", description: "channel, quick (default), standard or full" },
    channel: { type: "string", value: "<alias|id>", description: "Refuse to run unless Studio shows this channel" },
    video: { type: "string", multiple: true, value: "<id,id>", description: "Only these videos" },
    latest: { type: "string", value: "<n>", description: "The newest n videos" },
    since: { type: "string", value: "<day>", description: "Videos published on or after this day (YYYY-MM-DD)" },
    from: {
      type: "string",
      value: "<day>",
      description: "Custom range start, with --to (replaces lifetime and 28 days)",
    },
    to: { type: "string", value: "<day>", description: "Custom range end, inclusive" },
    "max-videos": { type: "string", value: "<n>", description: `Most videos per run (default ${DEFAULT_MAX_VIDEOS})` },
    "max-backfill-days": { type: "string", value: "<n>", description: "How far back a first run reaches" },
    "max-requests": {
      type: "string",
      value: "<n>",
      description: `Hard cap on requests in this run (default ${DEFAULT_MAX_REQUESTS})`,
    },
    concurrency: {
      type: "string",
      value: "<n>",
      description: `Requests in flight, 1 to 3 (default ${DEFAULT_CONCURRENCY})`,
    },
    delay: { type: "string", value: "<ms>", description: `Least gap between requests (default ${DEFAULT_DELAY_MS})` },
    resume: { type: "boolean", description: "Continue the newest unfinished run (or the run id given after it)" },
    "dry-run": { type: "boolean", description: "Print the plan and the request count, and send nothing" },
    mode: {
      type: "string",
      value: "<mode>",
      description: "http (default), browser or auto",
    },
    cdp: { type: "string", value: "<url>", description: "Attach to this running Chrome instead of the profile's own" },
    chrome: { type: "string", value: "<path>", description: "Google Chrome binary" },
    "keep-open": { type: "boolean", description: "Leave a Chrome window started by this run open" },
    quiet: { type: "boolean", short: "q", description: "No progress on stderr" },
  },
  async run(ctx) {
    const db = ctx.openDb();
    const resume = ctx.options.resume === true;
    let resumeId: number | undefined;
    if (resume && ctx.args[0] !== undefined) {
      resumeId = Number(ctx.args[0]);
      if (!Number.isInteger(resumeId) || resumeId < 1) throw new CliError(`not a run id: ${ctx.args[0]}`);
    }
    const request = resume ? null : buildRequest(ctx);

    if (ctx.options["dry-run"] === true) {
      if (!request) throw new CliError("--dry-run plans a new run; it does not combine with --resume");
      const ch = wrapDbErrors(() => storedChannel(db, ctx));
      let plan: ReturnType<typeof planDryRun>;
      try {
        plan = planDryRun(
          db,
          ch?.id ?? "UNKNOWN_CHANNEL",
          request,
          localDay(),
          new Date(),
          intOption(ctx, "max-requests") ?? DEFAULT_MAX_REQUESTS,
        );
      } catch (e) {
        if (e instanceof CaptureSetupError) throw new CliError(e.message);
        throw e;
      }
      ctx.out.line(
        `dry run, preset ${plan.scope.preset}, channel ${ch ? (ch.title ?? ch.id) : "(the one Studio shows)"}`,
      );
      if (!plan.videoListKnown)
        ctx.out.line("  no video list stored yet: per-video steps are planned after the first phase reads it");
      ctx.out.line(`  selected videos: ${plan.scope.resolved?.selected.length ?? 0}`);
      const backfill = plan.scope.resolved?.backfill;
      if (backfill && (backfill.videos.length || backfill.leftOut))
        ctx.out.line(
          `  plus ${backfill.videos.length} ${backfill.reason === "never_asked" ? "not yet captured" : "without a retention curve"}, for their retention${backfill.leftOut ? ` (${backfill.leftOut} more wait for a later run)` : ""}`,
        );
      for (const p of plan.phases) {
        ctx.out.line(
          `  phase ${p.name}: ${p.items.length} tasks, ${p.estimate.joinRequests} query requests, ${p.estimate.insightRequests} insight requests${p.estimate.commentRequests ? `, up to ${p.estimate.commentRequests} comment pages` : ""}`,
        );
        for (const l of summarize(p.items)) ctx.out.line(l);
      }
      ctx.out.line(
        `  total: about ${plan.total.total} requests (traffic details counted for every source type and comments at the page cap, upper bounds); in browser mode also one page load to record Studio's request`,
      );
      if (plan.thumbnails)
        ctx.out.line(
          `  then up to ${plan.thumbnails} video thumbnails from i.ytimg.com, without the session and not counted as Studio requests`,
        );
      ctx.out.json({
        dryRun: true,
        scope: plan.scope,
        videoListKnown: plan.videoListKnown,
        phases: plan.phases.map((p) => ({ name: p.name, estimate: p.estimate, tasks: p.items.map((i) => i.task) })),
        total: plan.total,
        thumbnails: plan.thumbnails,
      });
      return ExitCode.ok;
    }

    if (!termsAccepted(ctx.home)) throw new CliError(termsMessage(ctx.home));
    const mode = modeOption(ctx);
    const wanted = wrapDbErrors(() => storedChannel(db, ctx));
    const delay = intOption(ctx, "delay", 0);
    const outcome = await captureChannel(ctx, {
      db,
      request,
      resume: resume ? (resumeId ? { runId: resumeId } : {}) : null,
      channelId: wanted?.id ?? null,
      profile: ctx.profileSet ? ctx.profile : (wanted?.profile ?? null),
      mode,
      cdpUrl: (ctx.options.cdp as string | undefined) ?? null,
      chromePath: (ctx.options.chrome as string | undefined) ?? null,
      maxRequests: intOption(ctx, "max-requests") ?? DEFAULT_MAX_REQUESTS,
      concurrency: intOption(ctx, "concurrency") ?? DEFAULT_CONCURRENCY,
      ...(delay !== undefined ? { delayMs: delay } : {}),
      keepOpen: ctx.options["keep-open"] === true,
    });
    if (outcome.result) ctx.out.json({ ...outcome.result, channelId: outcome.channelId, mode: outcome.mode });
    else ctx.out.json({ ok: false, error: outcome.error, runId: outcome.runId, code: outcome.exitCode });
    return outcome.exitCode;
  },
});
