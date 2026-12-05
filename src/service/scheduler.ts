import { termsAccepted } from "../core/browser/terms.ts";
import { SavedSession } from "../core/session/store.ts";
import { CaptureError, type CaptureOptions } from "../server/capture-hook.ts";
import type { AutoCaptureHours, AutoCaptureState } from "../server/settings-hook.ts";
import { reapStaleRuns } from "../storage/active-run.ts";
import type { Db } from "../storage/db.ts";
import { type ChannelRow, getChannel, listChannels } from "../storage/queries.ts";
import { type RecentRun, recentRuns } from "../storage/runs.ts";
import { readAutoCaptureHours } from "./settings-service.ts";

/** How often the scheduler looks at the clock. */
export const SCHEDULER_TICK_MS = 60_000;
/** The most a due run waits, at random, so runs of many installs do not start on the same minute. */
export const SCHEDULER_MAX_DELAY_MS = 4 * 60_000;
/** Scheduled runs in a row that may fail before the wait between them doubles. */
export const FAILURES_BEFORE_BACKOFF = 3;
/** The longest wait after repeated failures. */
export const MAX_BACKOFF_MS = 24 * 60 * 60_000;

const HOUR_MS = 60 * 60_000;

/** What the scheduler needs from the capture service: whether a run is going, and starting one stored as `schedule`. */
export interface SchedulerCapture {
  readonly activeRunId: number | null;
  startCapture(options: CaptureOptions & { trigger?: "api" | "schedule" }): Promise<{ runId: number }>;
}

export interface SchedulerOptions {
  db: Db;
  home: string;
  capture: SchedulerCapture;
  /** False with `serve --no-auto-capture`: nothing starts and every channel reports `off`. Default true. */
  enabled?: boolean;
  /** Wall-clock milliseconds; tests pass a stepped clock. */
  now?: () => number;
  /** For the random delay; tests pass a constant. */
  random?: () => number;
  /** The interval setting, read on every tick; default config.json's `autoCapture.everyHours`. */
  everyHours?: () => AutoCaptureHours;
  /** When the profile's saved session for the channel was saved, or null without one; default the session file. */
  signedInAt?: (profile: string, channelId: string) => number | null;
  /** Default: the notice as shipped is accepted in the data folder. */
  termsAccepted?: () => boolean;
  tickMs?: number;
  maxDelayMs?: number;
  /** Each run the scheduler starts. */
  onStart?: (channelId: string, runId: number) => void;
}

export interface Scheduler {
  readonly enabled: boolean;
  /** Starts the one-minute tick; the timer is unref'd, so it never keeps the process alive. */
  start(): void;
  stop(): void;
  /** One look at the clock: starts at most one due run and resolves with its id, or null. */
  tick(): Promise<number | null>;
  /** Where the channel's automatic captures stand, or null for an unknown channel. Read-only. */
  describe(channelId: string): AutoCaptureState | null;
}

interface Decision extends AutoCaptureState {
  /** When a scheduled run may start, random delay included. */
  startAt: number | null;
}

const time = (iso: string | null): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

const finishedAt = (r: RecentRun): number | null => time(r.finishedAt) ?? time(r.startedAt);

/**
 * The facts the decision rests on, from the channel's newest runs: the newest finished run (done or partial), and
 * after it the scheduled runs that failed in a row and the newest scheduled run that ended needing a sign-in.
 */
export function runFacts(runs: readonly RecentRun[]): {
  lastGoodAt: number | null;
  failures: number;
  lastFailureAt: number | null;
  signedOutAt: number | null;
} {
  let failures = 0;
  let counting = true;
  let lastFailureAt: number | null = null;
  let signedOutAt: number | null = null;
  for (const r of runs) {
    if (r.status === "done" || r.status === "partial")
      return { lastGoodAt: finishedAt(r), failures, lastFailureAt, signedOutAt };
    if (r.trigger !== "schedule") continue;
    if (r.status === "needs_login") {
      signedOutAt ??= finishedAt(r);
      counting = false;
    } else if (r.status === "failed" && counting) {
      failures++;
      lastFailureAt ??= finishedAt(r);
    }
  }
  return { lastGoodAt: null, failures, lastFailureAt, signedOutAt };
}

function sessionSavedAt(home: string, profile: string, channelId: string): number | null {
  try {
    return time(SavedSession.load(home, profile)?.channel(channelId)?.savedAt ?? null);
  } catch {
    return null;
  }
}

/**
 * Automatic captures for `serve`. Once a minute it looks at the wall clock and, for each channel with a profile, starts
 * a Quick capture when the newest finished run (done or partial) is older than the interval in config.json, after a
 * random delay of up to a few minutes. One run at a time: while any capture runs, or when the profile is taken, it
 * tries again on a later tick. A schedule missed while the server was off runs once. It starts nothing while the
 * notice is not accepted, for a profile without a saved session, or after a scheduled run ended needing a sign-in
 * until a sign-in or a capture has worked since; after three scheduled failures in a row the wait doubles with each
 * further one, up to a day. The capture service runs these over plain HTTP only, so no Chrome ever opens.
 */
export function createScheduler(options: SchedulerOptions): Scheduler {
  const { db, home, capture } = options;
  const enabled = options.enabled ?? true;
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const everyHours = options.everyHours ?? (() => readAutoCaptureHours(home));
  const signedInAt = options.signedInAt ?? ((profile, channelId) => sessionSavedAt(home, profile, channelId));
  const accepted = options.termsAccepted ?? (() => termsAccepted(home));
  const maxDelay = options.maxDelayMs ?? SCHEDULER_MAX_DELAY_MS;
  const delays = new Map<string, { due: number; ms: number }>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let ticking = false;

  const delayFor = (channelId: string, due: number): number => {
    const known = delays.get(channelId);
    if (known?.due === due) return known.ms;
    const ms = Math.floor(random() * maxDelay);
    delays.set(channelId, { due, ms });
    return ms;
  };

  const decide = (channel: ChannelRow, hours: AutoCaptureHours): Decision => {
    const off = (reason: AutoCaptureState["reason"], status: AutoCaptureState["status"] = "off"): Decision => ({
      everyHours: hours,
      status,
      reason,
      nextAt: null,
      failures: 0,
      startAt: null,
    });
    if (!enabled) return off("server");
    if (hours === 0) return off("setting");
    if (!channel.profile) return off("no_profile");
    if (!accepted()) return off("terms", "paused");
    const facts = runFacts(recentRuns(db, channel.id));
    const session = signedInAt(channel.profile, channel.id);
    if (session === null || (facts.signedOutAt !== null && session <= facts.signedOutAt))
      return { ...off("signed_out", "paused"), failures: facts.failures };
    const interval = hours * HOUR_MS;
    let due = facts.lastGoodAt === null ? 0 : facts.lastGoodAt + interval;
    if (facts.failures > 0 && facts.lastFailureAt !== null) {
      const wait =
        facts.failures >= FAILURES_BEFORE_BACKOFF
          ? Math.min(interval * 2 ** (facts.failures - FAILURES_BEFORE_BACKOFF + 1), MAX_BACKOFF_MS)
          : interval;
      due = Math.max(due, facts.lastFailureAt + wait);
    }
    const startAt = due + delayFor(channel.id, due);
    return {
      everyHours: hours,
      status: "scheduled",
      reason: facts.failures >= FAILURES_BEFORE_BACKOFF ? "failures" : null,
      nextAt: new Date(startAt).toISOString(),
      failures: facts.failures,
      startAt,
    };
  };

  const scheduler: Scheduler = {
    enabled,

    start() {
      if (timer || !enabled) return;
      timer = setInterval(() => {
        scheduler.tick().catch(() => {});
      }, options.tickMs ?? SCHEDULER_TICK_MS);
      timer.unref();
    },

    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },

    async tick() {
      if (!enabled || ticking || capture.activeRunId !== null) return null;
      ticking = true;
      try {
        reapStaleRuns(db);
        const hours = everyHours();
        if (hours === 0) return null;
        const t = now();
        const due = listChannels(db)
          .map((channel) => ({ channel, d: decide(channel, hours) }))
          .filter((x) => x.d.status === "scheduled" && x.d.startAt !== null && x.d.startAt <= t)
          .sort((a, b) => (a.d.startAt as number) - (b.d.startAt as number));
        for (const { channel } of due) {
          try {
            const { runId } = await capture.startCapture({ channel: channel.id, preset: "quick", trigger: "schedule" });
            delays.delete(channel.id);
            options.onStart?.(channel.id, runId);
            return runId;
          } catch (e) {
            if (e instanceof CaptureError && e.code === "busy" && capture.activeRunId !== null) return null;
          }
        }
        return null;
      } finally {
        ticking = false;
      }
    },

    describe(channelId) {
      const channel = getChannel(db, channelId);
      if (!channel) return null;
      const { startAt: _, ...state } = decide(channel, everyHours());
      return state;
    },
  };
  return scheduler;
}
