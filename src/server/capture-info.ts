import { planDryRun } from "../core/capture/dry-run.ts";
import { DEFAULT_DELAY_MS, DEFAULT_JITTER_MS, DEFAULT_MAX_REQUESTS } from "../core/capture/engine.ts";
import { DEFAULT_MAX_VIDEOS } from "../core/capture/planner.ts";
import { PRESETS, type Preset } from "../core/capture/presets.ts";
import { localDay } from "../core/util/dates.ts";
import { type ActiveRun, activeRun } from "../storage/active-run.ts";
import type { Db } from "../storage/db.ts";
import type { CaptureSetup } from "./capture-hook.ts";

/** The preset `startCapture` uses when the request names none. */
export const DEFAULT_PRESET: Preset = "quick";

export interface PresetPlan {
  name: Preset;
  /** Planned Studio requests, or null when the plan could not be made. */
  requests: number | null;
  specs: number | null;
  /** Videos the preset's scope selects from the stored video list. */
  videos: number;
  /**
   * Videos added for their retention curve only: `never_asked` in Quick (up to 10 that no capture asked yet), `no_curve`
   * in Standard and Full (every video without a stored curve); `leftOut` did not fit under the request cap or the Quick
   * limit and wait for a later run. Null when the preset adds none (Channel, or no stored video list).
   */
  backfill: { reason: "never_asked" | "no_curve"; videos: number; leftOut: number } | null;
  /** False when no video list is stored yet: per-video steps are then planned from what the first phase reads. */
  videoListKnown: boolean;
  /** Pacing of the Studio requests alone: `min` with no jitter, `typical` with half the jitter on average. */
  seconds: { min: number; typical: number } | null;
  /** Thumbnail downloads after the analytics, an upper bound; not Studio requests, so not in `requests` or `seconds`. */
  thumbnails: number | null;
}

export interface CaptureInfo {
  available: boolean;
  dashboard: boolean;
  defaultPreset: Preset;
  presets: PresetPlan[];
  maxRequests: number;
  setup: CaptureSetup | null;
  /**
   * The channel's run in progress, in this process or another one (a `plaudo-yt capture` in a terminal), so the
   * dashboard can follow it; null when none runs.
   */
  activeRun: {
    runId: number;
    trigger: string;
    preset: string;
    startedAt: string;
    progress: ActiveRun["progress"];
  } | null;
}

/** What each preset would ask Studio for, from the database alone: no Studio request, no write. */
export function planPresets(
  db: Db,
  channelId: string,
  pacing: { delayMs: number; jitterMs: number },
  today = localDay(new Date()),
  requestCap = DEFAULT_MAX_REQUESTS,
): PresetPlan[] {
  return PRESETS.map((name) => {
    try {
      const dry = planDryRun(
        db,
        channelId,
        { preset: name, selection: { maxVideos: DEFAULT_MAX_VIDEOS } },
        today,
        new Date(),
        requestCap,
      );
      const requests = dry.total.total;
      const b = dry.scope.resolved?.backfill;
      return {
        name,
        requests,
        specs: dry.total.specs,
        videos: dry.scope.resolved?.selected.length ?? 0,
        backfill:
          b && (b.videos.length || b.leftOut)
            ? { reason: b.reason, videos: b.videos.length, leftOut: b.leftOut }
            : null,
        videoListKnown: dry.videoListKnown,
        seconds: {
          min: Math.ceil((requests * pacing.delayMs) / 1000),
          typical: Math.ceil((requests * (pacing.delayMs + pacing.jitterMs / 2)) / 1000),
        },
        thumbnails: dry.thumbnails,
      };
    } catch {
      return {
        name,
        requests: null,
        specs: null,
        videos: 0,
        backfill: null,
        videoListKnown: false,
        seconds: null,
        thumbnails: null,
      };
    }
  });
}

export function captureInfo(
  db: Db,
  channelId: string,
  o: { available: boolean; dashboard: boolean; setup: CaptureSetup | null; today?: string },
): CaptureInfo {
  const pacing = o.setup ?? { delayMs: DEFAULT_DELAY_MS, jitterMs: DEFAULT_JITTER_MS };
  const active = activeRun(db, channelId);
  return {
    available: o.available,
    dashboard: o.dashboard,
    defaultPreset: DEFAULT_PRESET,
    presets: planPresets(db, channelId, pacing, o.today, o.setup?.maxRequests ?? DEFAULT_MAX_REQUESTS),
    maxRequests: o.setup?.maxRequests ?? DEFAULT_MAX_REQUESTS,
    setup: o.setup,
    activeRun: active
      ? {
          runId: active.runId,
          trigger: active.trigger,
          preset: active.preset,
          startedAt: active.startedAt,
          progress: active.progress,
        }
      : null,
  };
}
