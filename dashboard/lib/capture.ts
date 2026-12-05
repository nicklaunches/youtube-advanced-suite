import type { CapturePresetPlan, CaptureSetup, RunRow, RunSummary } from "./api.ts";
import { formatNumber, formatShortMoment } from "./format.ts";

export const PRESET_STORAGE_KEY = "plaudo-yt.capture-preset";

/** The presets in the order the dialog lists them: what each one reads, and the few words its card shows. */
export const PRESETS: { name: string; label: string; short: string; reads: string }[] = [
  {
    name: "quick",
    label: "Quick",
    short: "Totals, retention, comments",
    reads:
      "Channel totals and breakdowns, the recent videos' insight cards and retention, the retention of up to 10 videos not captured yet, the newest comments",
  },
  {
    name: "standard",
    label: "Standard",
    short: "Plus per-video traffic",
    reads:
      "Quick, plus breakdowns and traffic source details for each recent video, and the retention of every video without a curve",
  },
  {
    name: "full",
    label: "Full",
    short: "Plus every breakdown",
    reads: "Standard, with every breakdown Studio offers and more channel tabs",
  },
];

/** A run older than this counts as stale. */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

export type Freshness = "fresh" | "stale" | "failed" | "running" | "none";

export function statusText(status: string): string {
  return status === "needs_login" ? "needs sign-in" : status.replaceAll("_", " ");
}

/**
 * How the last run of a channel stands: failed (or waiting for a sign-in), stale (partial, or older than a day),
 * running, fresh, or none.
 */
export function freshness(run: RunSummary | null | undefined, now: number = Date.now()): Freshness {
  if (!run) return "none";
  if (run.status === "failed" || run.status === "needs_login" || run.status === "cancelled") return "failed";
  if (run.status === "running" || run.status === "planned") return "running";
  if (run.status === "partial") return "stale";
  const at = new Date(run.finishedAt ?? run.startedAt).getTime();
  return now - at > STALE_AFTER_MS ? "stale" : "fresh";
}

export const FRESHNESS_TONE: Record<Freshness, "success" | "warning" | "danger" | "info" | "neutral"> = {
  fresh: "success",
  stale: "warning",
  failed: "danger",
  running: "info",
  none: "neutral",
};

/** The capture button's accessible name, for example "Capture, last run Dec 3, 2:28 PM, done". */
export function captureButtonLabel(run: RunSummary | null | undefined, now: number = Date.now()): string {
  if (!run) return "Capture, not captured yet";
  const stale = freshness(run, now) === "stale" && run.status === "done" ? ", more than a day ago" : "";
  const automatic = run.trigger === "schedule" ? ", automatic" : "";
  return `Capture, last run ${formatShortMoment(run.startedAt)}${automatic}, ${statusText(run.status)}${stale}`;
}

/** "2 min 05 s", "48 s"; null without both ends. */
export function runDuration(run: Pick<RunSummary, "startedAt" | "finishedAt">): string | null {
  if (!run.finishedAt) return null;
  const s = Math.max(0, Math.round((new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()) / 1000));
  return seconds(s);
}

function seconds(s: number): string {
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

function timeRange(min: number, typical: number): string {
  if (min === typical) return `about ${seconds(typical)}`;
  if (typical < 60) return `${min} to ${typical} s`;
  return `${seconds(min)} to ${seconds(typical)}`;
}

const count = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;

/**
 * The videos a preset asks for: "20 recent videos plus 10 not yet captured", "6 recent videos plus 4 without a
 * retention curve", "1 video"; empty when it asks for none.
 */
export function videosText(plan: Pick<CapturePresetPlan, "videos" | "backfill">): string {
  const b = plan.backfill;
  const what = b?.reason === "no_curve" ? "without a retention curve" : "not yet captured";
  if (!b?.videos) return plan.videos ? count(plan.videos, "video", "videos") : "";
  const extra = `${formatNumber(b.videos)} ${what}`;
  return plan.videos
    ? `${count(plan.videos, "recent video", "recent videos")} plus ${extra}`
    : `${count(b.videos, "video", "videos")} ${what}`;
}

/** "12 more videos not yet captured wait for a later capture."; empty when every candidate fits. */
export function leftOutText(plan: Pick<CapturePresetPlan, "backfill">): string {
  const b = plan.backfill;
  if (!b?.leftOut) return "";
  const what = b.reason === "no_curve" ? "without a retention curve" : "not yet captured";
  return `${count(b.leftOut, "more video", "more videos")} ${what} ${b.leftOut === 1 ? "waits" : "wait"} for a later capture.`;
}

/** The line under the preset cards for the picked one: "Videos: 20 recent videos plus 10 not yet captured."; empty for none. */
export function videoPlanText(plan: CapturePresetPlan | undefined): string {
  if (!plan || plan.requests === null) return "";
  const v = videosText(plan);
  if (!v) return "";
  const later = leftOutText(plan);
  return `Videos: ${v}.${later ? ` ${later}` : ""}`;
}

/**
 * "up to 10 requests, 1 video, 4 to 6 s; then up to 50 thumbnails." Thumbnails come from YouTube's image host, not
 * Studio, so they stay out of the request count. Says so when the planner could not estimate the preset.
 */
export function estimateText(plan: CapturePresetPlan | undefined, maxRequests: number): string {
  if (!plan || plan.requests === null) return "No estimate: the planner could not plan this preset.";
  const n = plan.requests;
  const capped = n > maxRequests;
  const requests = `up to ${formatNumber(n)} ${n === 1 ? "request" : "requests"}`;
  const time = plan.seconds ? timeRange(plan.seconds.min, plan.seconds.typical) : "time unknown";
  const v = videosText(plan);
  const videos = v ? `, ${v}` : "";
  const later = leftOutText(plan);
  const guess = plan.videoListKnown ? "" : " The video list is not stored yet, so the video part is a guess.";
  const cap = capped ? ` The run stops at ${formatNumber(maxRequests)} requests.` : "";
  const t = plan.thumbnails ?? 0;
  const thumbnails = t ? ` Then up to ${formatNumber(t)} ${t === 1 ? "thumbnail" : "thumbnails"}.` : "";
  return `${requests}${videos}, ${time}.${thumbnails}${later ? ` ${later}` : ""}${guess}${cap}`;
}

/** The typical run time in a few words for a preset card: "under 1 min", "about 2 min". */
export function durationText(plan: CapturePresetPlan | undefined): string {
  if (!plan || plan.requests === null) return "no estimate";
  if (!plan.seconds) return "time unknown";
  const s = plan.seconds.typical;
  return s < 60 ? "under 1 min" : `about ${Math.round(s / 60)} min`;
}

/** How the next run reaches Studio, in one sentence. */
export function modeText(setup: CaptureSetup | null): string {
  if (!setup) return "Runs on the computer that serves this dashboard.";
  switch (setup.mode) {
    case "http":
      return setup.session
        ? "Runs in the background with the saved session, no browser window."
        : "Runs in the background. Not signed in yet.";
    case "browser":
      return "Opens the profile's Chrome window on Studio while it runs.";
    case "cdp":
      return "Runs in the Chrome window the server was started with.";
    default:
      return "Tries the saved session first and opens Chrome if it fails.";
  }
}

/**
 * Sign-in state of the channel's profile, without any secret. With `signInButton` the page offers its own Sign in
 * button next to the text, so the text does not name the command.
 */
export function sessionText(
  setup: CaptureSetup | null,
  options: { signInButton?: boolean } = {},
): { text: string; ok: boolean } {
  if (!setup) return { text: "Unknown: this server does not report it.", ok: false };
  const s = setup.session;
  if (!s)
    return {
      text: options.signInButton
        ? "Not signed in yet. Sign in to capture."
        : "Not signed in yet. Run plaudo-yt login to sign in.",
      ok: setup.mode === "browser" || setup.mode === "cdp",
    };
  if (!s.hasChannel) return { text: "The saved session does not include this channel.", ok: false };
  const refreshed = s.refreshedAt ? `, refreshed ${formatShortMoment(s.refreshedAt)}` : "";
  return { text: `Signed in, saved ${formatShortMoment(s.savedAt)}${refreshed}.`, ok: true };
}

/** "86 tasks done, 2 failed". */
export function tasksText(run: Pick<RunRow, "tasks" | "failedTasks">): string {
  const done = run.tasks - run.failedTasks;
  return `${formatNumber(done)} ${done === 1 ? "task" : "tasks"} done, ${formatNumber(run.failedTasks)} failed`;
}
