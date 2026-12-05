import type { Check, RetentionGap, RetentionList } from "./api.ts";
import { formatAgo, formatNumber } from "./format.ts";

/**
 * The "asked, and Studio had nothing" state of an empty card: what was asked, why Studio may have nothing yet when the
 * page can tell, and when a capture last asked. No React and no DOM here, so the root test suite covers it.
 */

export type CheckedSection =
  | "retention"
  | "comments"
  | "totals"
  | "daily"
  | "breakdowns"
  | "traffic_sources"
  | "traffic_details"
  | "audience_grid"
  | "channel_cards";

const TITLES: Record<CheckedSection, string> = {
  retention: "No retention data in Studio yet",
  comments: "No comments in Studio yet",
  totals: "No numbers in Studio yet",
  daily: "No per-day numbers in Studio yet",
  breakdowns: "No breakdowns in Studio yet",
  traffic_sources: "No traffic sources in Studio yet",
  traffic_details: "No traffic details in Studio yet",
  audience_grid: "No online times in Studio yet",
  channel_cards: "No channel cards in Studio yet",
};

/** A video younger than this may simply be too new for Studio's numbers. */
export const NEW_VIDEO_MS = 48 * 60 * 60 * 1000;

export interface CheckedContext {
  /** The video's publication time, for a video's card. */
  publishedAt?: string | null;
}

export interface CheckedState {
  title: string;
  reason: string | null;
  checked: string;
}

/** "Published 5 hours ago. Studio usually needs a day or two."; null for a video older than two days or no time. */
export function newVideoReason(publishedAt: string | null | undefined, now: number = Date.now()): string | null {
  if (!publishedAt) return null;
  const t = new Date(publishedAt).getTime();
  if (Number.isNaN(t) || now - t >= NEW_VIDEO_MS || now < t) return null;
  const hours = Math.floor((now - t) / (60 * 60 * 1000));
  const age = hours < 1 ? "less than an hour ago" : hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  return `Published ${age}. Studio usually needs a day or two.`;
}

/** The asked-and-empty state, or null when the section was never asked or Studio had rows. */
export function checkedState(
  check: Check | null | undefined,
  section: CheckedSection,
  context: CheckedContext = {},
  now: number = Date.now(),
): CheckedState | null {
  if (check?.outcome !== "empty") return null;
  const reason = newVideoReason(context.publishedAt, now);
  return { title: TITLES[section], reason, checked: `Checked ${formatAgo(check.checkedAt, now)}` };
}

/**
 * What the empty card offers: Capture now when never asked, a small Check again once asked, or the command when the
 * page cannot start a capture. Null without anything to capture.
 */
export function emptyCardAction(
  state: CheckedState | null,
  o: { target: boolean; canCapture: boolean; command: boolean },
): "capture_now" | "check_again" | "command" | null {
  if (o.target && o.canCapture) return state ? "check_again" : "capture_now";
  return o.target || o.command ? "command" : null;
}

/** Most videos one "Capture them" asks for: the server selects at most this many named videos per run. */
export const CAPTURE_THEM_MAX = 20;

/** One video's reason for having no curve in the Retention list: "Not captured yet", "No curve in Studio yet, checked 2 h ago". */
export function retentionGapText(reason: RetentionGap, check: Check | null, now: number = Date.now()): string {
  if (reason === "not_captured") return "Not captured yet";
  const checked = check ? `, checked ${formatAgo(check.checkedAt, now)}` : "";
  return reason === "too_new" ? `No curve in Studio yet${checked}` : `Studio has no curve${checked}`;
}

/**
 * The quiet line under the Retention list, for example "12 videos have no retention curve yet: 4 are too new for
 * Studio, 8 have not been captured."; null when every video has a curve.
 */
export function missingCurvesText(counts: RetentionList["counts"]): string | null {
  if (!counts.missing) return null;
  const n = (k: number, one: string, many: string) => `${formatNumber(k)} ${k === 1 ? one : many}`;
  const parts = [
    counts.tooNew ? n(counts.tooNew, "is too new for Studio", "are too new for Studio") : null,
    counts.notCaptured ? n(counts.notCaptured, "has not been captured", "have not been captured") : null,
    counts.studioHasNone ? n(counts.studioHasNone, "has none in Studio", "have none in Studio") : null,
  ].filter((p): p is string => p !== null);
  const head = n(counts.missing, "video has no retention curve yet", "videos have no retention curve yet");
  return `${head}: ${parts.join(", ")}.`;
}

/** The label of the button that captures the never-asked videos: "Capture them", or "Capture 20 of them" past the cap. */
export function captureThemLabel(notCaptured: number): string {
  return notCaptured > CAPTURE_THEM_MAX
    ? `Capture ${CAPTURE_THEM_MAX} of them`
    : notCaptured === 1
      ? "Capture it"
      : "Capture them";
}
