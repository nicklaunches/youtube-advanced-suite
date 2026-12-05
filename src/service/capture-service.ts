import { refreshChannelAvatar } from "../core/avatar.ts";
import { ChromeNotFoundError } from "../core/browser/chrome.ts";
import { BrowserStartError } from "../core/browser/launch.ts";
import { ProfileError } from "../core/browser/profile.ts";
import { termsAccepted, termsMessage, termsState } from "../core/browser/terms.ts";
import { SignedOutError } from "../core/browser/transport.ts";
import {
  type CaptureEngineOptions,
  type CaptureEvent,
  type CaptureResult,
  DEFAULT_CONCURRENCY,
  DEFAULT_DELAY_MS,
  DEFAULT_JITTER_MS,
  DEFAULT_MAX_REQUESTS,
  runCapture,
} from "../core/capture/engine.ts";
import { DEFAULT_MAX_VIDEOS } from "../core/capture/planner.ts";
import { isPreset, PRESETS, type Preset } from "../core/capture/presets.ts";
import { buildScope, type CaptureRequest, CaptureSetupError } from "../core/capture/scope.ts";
import { type CaptureMode, type ConnectOptions, connectStudio, type StudioConnection } from "../core/connect.ts";
import { SavedSession } from "../core/session/store.ts";
import { localDay } from "../core/util/dates.ts";
import {
  CaptureError,
  type CaptureHook,
  type CaptureOptions,
  type CaptureSetup,
  type CaptureState,
  type CaptureStatus,
} from "../server/capture-hook.ts";
import { DEFAULT_PRESET } from "../server/capture-info.ts";
import { activeRunById } from "../storage/active-run.ts";
import type { Db } from "../storage/db.ts";
import { getChannel } from "../storage/queries.ts";
import { createRun, ensureChannel, finishRun } from "../storage/runs.ts";
import { ProfileLock } from "./profile-lock.ts";

export const SIGNED_OUT_MESSAGE =
  "YouTube Studio answered as signed out. Run `plaudo-yt login`, sign in in the window that opens, then start the capture again.";

export type { StudioConnection };

export interface CaptureServiceOptions {
  db: Db;
  /** The data folder: the notice must be accepted there, and the Chrome profiles live there. */
  home: string;
  /** Profile for channels that do not name one. Default "main". */
  profile?: string;
  toolVersion: string;
  /** Attach to this running Chrome instead of the profile's own (always browser mode). */
  cdpUrl?: string | null;
  /** `http`, `browser` or `auto`; default `http` (the saved session, no browser; without one the run needs a sign-in). */
  mode?: CaptureMode | null;
  /** The fetch the HTTP mode and the avatar and thumbnail downloads send with; tests pass a fake. */
  fetch?: typeof fetch;
  chromePath?: string | null;
  env?: NodeJS.ProcessEnv;
  maxRequests?: number;
  /** `serve --max-videos`: a run that names no videos takes only the newest n, and backfills no older ones. */
  maxVideos?: number;
  concurrency?: number;
  /**
   * Opens the Studio connection for a profile; tests pass a fake. `httpOnly` is set for automatic captures, which never
   * use a browser whatever the server's mode.
   */
  connect?: (profile: string, o?: { httpOnly?: boolean }) => Promise<StudioConnection>;
  /** Engine settings for tests (pacing, clock). */
  engine?: Partial<Pick<CaptureEngineOptions, "delayMs" | "jitterMs" | "sleep" | "now" | "maxSameFailures">>;
  /** Every engine event, with the run it belongs to. */
  onEvent?: (runId: number, e: CaptureEvent) => void;
  /** Shared with the sign-in service, so a capture never starts on a profile that is signing in. */
  lock?: ProfileLock;
}

/**
 * What `startCapture` takes inside the process: the HTTP options, plus how the run was started. The HTTP endpoint never
 * passes `trigger`, so only the scheduler stores a run as `schedule`.
 */
export interface StartCaptureOptions extends CaptureOptions {
  trigger?: "api" | "schedule";
}

export interface CaptureService extends CaptureHook {
  startCapture(options: StartCaptureOptions): Promise<{ runId: number }>;
  /** The run in progress, if any. */
  readonly activeRunId: number | null;
  /** Resolves when no run is in progress. */
  idle(): Promise<void>;
  /** Cancels the run in progress and waits for it to settle. */
  close(): Promise<void>;
  describe(channelId: string): Promise<CaptureSetup | null>;
}

const KEEP_FINISHED = 20;

function defaultConnect(
  o: CaptureServiceOptions,
): (profile: string, c?: { httpOnly?: boolean }) => Promise<StudioConnection> {
  return async (profile, c) => {
    const options: ConnectOptions = {
      home: o.home,
      profile,
      mode: c?.httpOnly ? "http" : (o.mode ?? null),
      cdpUrl: c?.httpOnly ? null : (o.cdpUrl ?? null),
      chromePath: o.chromePath ?? null,
      ...(o.env ? { env: o.env } : {}),
      ...(o.fetch ? { fetch: o.fetch } : {}),
    };
    return await connectStudio(options);
  };
}

function sessionOf(home: string, profile: string, channelId: string): CaptureSetup["session"] {
  try {
    const s = SavedSession.load(home, profile)?.summary();
    if (!s) return null;
    return {
      savedAt: s.savedAt,
      refreshedAt: s.rotatedAt,
      hasChannel: s.channels.includes(channelId),
      canSign: s.canSign,
    };
  } catch {
    return null;
  }
}

function modeOf(o: CaptureServiceOptions): CaptureSetup["mode"] {
  if (o.cdpUrl) return "cdp";
  return o.mode ?? "http";
}

function browserMessage(e: unknown): string {
  if (e instanceof ChromeNotFoundError || e instanceof BrowserStartError || e instanceof ProfileError) return e.message;
  return `capture failed: ${e instanceof Error ? e.message : String(e)}`;
}

/**
 * The capture engine behind the server's CaptureHook: one run at a time, in the background of the process that
 * serves the dashboard. `startCapture` stores the run and returns its id at once; attaching to Chrome, checking the
 * sign-in and the channel, and the capture itself go on after the HTTP request has been answered.
 */
export function createCaptureService(options: CaptureServiceOptions): CaptureService {
  const { db } = options;
  const connect = options.connect ?? defaultConnect(options);
  const statuses = new Map<number, CaptureStatus>();
  const lock = options.lock ?? new ProfileLock(options.home);
  const stamp = () => (options.engine?.now?.() ?? new Date()).toISOString();
  let active: { runId: number; done: Promise<void>; controller: AbortController } | null = null;

  const setStatus = (s: CaptureStatus) => {
    statuses.delete(s.runId);
    statuses.set(s.runId, s);
    while (statuses.size > KEEP_FINISHED) {
      const oldest = statuses.keys().next().value as number;
      if (oldest === active?.runId) break;
      statuses.delete(oldest);
    }
  };

  const finish = (runId: number, state: CaptureState, message: string, progress?: CaptureStatus["progress"]) => {
    finishRun(db, runId, {
      status: state === "unknown" || state === "planned" || state === "running" ? "failed" : state,
      error: message,
      finishedAt: stamp(),
    });
    setStatus({ runId, state, message, ...(progress ? { progress } : {}) });
  };

  /** The last resort for a run whose work threw past every other handler: it is ended as failed if it is still open. */
  const settleUnexpected = (runId: number, e: unknown) => {
    const message = browserMessage(e);
    try {
      if (activeRunById(db, runId)) finishRun(db, runId, { status: "failed", error: message, finishedAt: stamp() });
    } catch {
      // The database is what failed; the next start marks the run interrupted.
    }
    const known = statuses.get(runId);
    if (!known || known.state === "planned" || known.state === "running")
      setStatus({ runId, state: "failed", message, ...(known?.progress ? { progress: known.progress } : {}) });
  };

  async function execute(
    runId: number,
    channelId: string,
    profile: string,
    controller: AbortController,
    httpOnly: boolean,
  ) {
    const progress = { done: 0, total: 0 };
    let thumbnails = 0;
    setStatus({ runId, state: "running", progress: { ...progress }, message: "opening YouTube Studio" });
    let conn: StudioConnection;
    try {
      conn = await connect(profile, { httpOnly });
    } catch (e) {
      if (e instanceof SignedOutError) finish(runId, "needs_login", `${SIGNED_OUT_MESSAGE} (${e.message})`);
      else finish(runId, "failed", browserMessage(e));
      return;
    }
    try {
      if (controller.signal.aborted) return finish(runId, "cancelled", "the run was cancelled before it started");
      const state = await conn.identify(channelId);
      if (state.state === "signed_out") return finish(runId, "needs_login", SIGNED_OUT_MESSAGE);
      if (state.state !== "signed_in")
        return finish(
          runId,
          "failed",
          "Studio did not show a channel. Open the window with `plaudo-yt login` and check it.",
        );
      if (state.identity.channelId !== channelId)
        return finish(
          runId,
          "failed",
          "Studio shows another channel than the one asked for. Switch channels in the tool's Chrome window, or capture that channel instead.",
        );
      const transport = conn.transport(channelId);
      let recorded: Awaited<ReturnType<NonNullable<typeof transport.prepare>>> | null = null;
      try {
        recorded = transport.prepare ? await transport.prepare() : null;
      } catch (e) {
        if (e instanceof SignedOutError) return finish(runId, "needs_login", SIGNED_OUT_MESSAGE);
        throw e;
      }
      if (recorded?.channelId && recorded.channelId !== channelId)
        return finish(runId, "failed", "Studio's own request acts for another channel; nothing was captured.");
      ensureChannel(db, { id: channelId, title: state.identity.channelTitle });
      await refreshChannelAvatar({
        db,
        transport,
        channelId,
        signal: controller.signal,
        ...(options.fetch ? { fetch: options.fetch } : {}),
        ...(options.engine?.now ? { now: options.engine.now } : {}),
      });
      setStatus({ runId, state: "running", progress: { ...progress } });
      const result: CaptureResult = await runCapture({
        db,
        transport,
        channelId,
        toolVersion: options.toolVersion,
        resumeRunId: runId,
        maxRequests: options.maxRequests ?? DEFAULT_MAX_REQUESTS,
        concurrency: options.concurrency ?? DEFAULT_CONCURRENCY,
        signal: controller.signal,
        studioVersion: recorded?.clientVersion ?? state.identity.clientVersion,
        uiLanguage: recorded?.uiLanguage ?? state.identity.uiLanguage,
        ...options.engine,
        thumbnails: options.fetch ? { fetch: options.fetch } : {},
        onEvent: (e) => {
          if (e.type === "phase") progress.total += e.tasks - e.alreadyDone;
          else if (e.type === "task" && e.status !== "pending") progress.done++;
          else if (e.type === "thumbnail") thumbnails++;
          if (e.type === "phase" || e.type === "task")
            setStatus({ runId, state: "running", progress: { ...progress } });
          else if (e.type === "thumbnail" && thumbnails === 1)
            setStatus({ runId, state: "running", progress: { ...progress }, message: "downloading thumbnails" });
          options.onEvent?.(runId, e);
        },
      });
      const failed = result.tasks.failed ?? 0;
      const message =
        result.status === "needs_login"
          ? SIGNED_OUT_MESSAGE
          : result.stop
            ? result.stop.message
            : `${result.requests} requests${failed ? `, ${failed} failed task${failed === 1 ? "" : "s"}` : ""}${result.truncated ? `, ${result.truncated} truncated table${result.truncated === 1 ? "" : "s"}` : ""}${result.thumbnails?.stored ? `, ${result.thumbnails.stored} new thumbnail${result.thumbnails.stored === 1 ? "" : "s"}` : ""}`;
      setStatus({ runId, state: result.status, progress: { ...progress }, message });
    } catch (e) {
      if (e instanceof SignedOutError) finish(runId, "needs_login", `${SIGNED_OUT_MESSAGE} (${e.message})`, progress);
      else if (e instanceof CaptureSetupError) finish(runId, "failed", e.message, progress);
      else finish(runId, "failed", browserMessage(e), progress);
    } finally {
      await conn.release().catch(() => {});
    }
  }

  return {
    available: true,

    get activeRunId() {
      return active?.runId ?? null;
    },

    async startCapture(o: StartCaptureOptions) {
      if (active)
        throw new CaptureError("busy", `run ${active.runId} is still capturing; wait for it to finish`, active.runId);
      if (!termsAccepted(options.home)) throw new CaptureError("not_available", termsMessage(options.home));
      const preset = o.preset ?? DEFAULT_PRESET;
      if (!isPreset(preset)) throw new CaptureError("invalid_options", `preset is one of ${PRESETS.join(", ")}`);
      const channel = getChannel(db, o.channel);
      if (!channel)
        throw new CaptureError("invalid_options", `unknown channel ${o.channel}: run \`plaudo-yt login\` first`);
      const request: CaptureRequest = {
        preset: preset as Preset,
        selection: {
          maxVideos: options.maxVideos ?? DEFAULT_MAX_VIDEOS,
          ...(o.videos?.length
            ? { videos: o.videos }
            : o.latest
              ? { latest: o.latest }
              : options.maxVideos
                ? { latest: options.maxVideos }
                : {}),
        },
      };
      let scope: ReturnType<typeof buildScope>;
      try {
        scope = buildScope(request, localDay(options.engine?.now?.() ?? new Date()));
      } catch (e) {
        throw new CaptureError("invalid_options", e instanceof Error ? e.message : String(e));
      }
      const profile = channel.profile ?? options.profile ?? "main";
      const release = lock.take(profile, "capture");
      if (!release) throw new CaptureError("busy", "a sign-in is in progress for this channel's profile; wait for it");
      let runId: number;
      try {
        runId = createRun(db, {
          channelId: channel.id,
          trigger: o.trigger === "schedule" ? "schedule" : "api",
          preset: scope.preset,
          scope,
          toolVersion: options.toolVersion,
          startedAt: stamp(),
        });
      } catch (e) {
        release();
        throw e;
      }
      const controller = new AbortController();
      setStatus({ runId, state: "planned" });
      const done = execute(runId, channel.id, profile, controller, o.trigger === "schedule")
        .catch((e) => settleUnexpected(runId, e))
        .finally(() => {
          release();
          if (active?.runId === runId) active = null;
        });
      active = { runId, done, controller };
      return { runId };
    },

    async status(runId: number) {
      return statuses.get(runId) ?? null;
    },

    async describe(channelId: string): Promise<CaptureSetup | null> {
      const channel = getChannel(db, channelId);
      if (!channel) return null;
      const profile = channel.profile ?? options.profile ?? "main";
      return {
        mode: modeOf(options),
        session: sessionOf(options.home, profile, channel.id),
        maxRequests: options.maxRequests ?? DEFAULT_MAX_REQUESTS,
        delayMs: options.engine?.delayMs ?? DEFAULT_DELAY_MS,
        jitterMs: options.engine?.jitterMs ?? DEFAULT_JITTER_MS,
        terms: termsState(options.home),
      };
    },

    async idle() {
      await active?.done;
    },

    async close() {
      if (!active) return;
      active.controller.abort();
      await active.done;
    },
  };
}
