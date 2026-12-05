import type { Db } from "./db.ts";

/**
 * The parts of the dashboard a capture asks Studio for, as the `capture_checks` table names them. A check row says when
 * a capture last asked and whether Studio answered with rows (`ok`) or with none (`empty`).
 */
export const CHECK_SECTIONS = [
  "video_list",
  "totals",
  "daily",
  "video_daily",
  "breakdowns",
  "traffic_sources",
  "traffic_details",
  "channel_cards",
  "audience_grid",
  "comments",
  "retention",
] as const;
export type CheckSection = (typeof CHECK_SECTIONS)[number];
export type CheckOutcome = "ok" | "empty";

export interface Check {
  checkedAt: string;
  outcome: CheckOutcome;
}

export interface CheckInput {
  channelId: string;
  /** Null for a check of the whole channel. */
  videoId: string | null;
  section: CheckSection;
  outcome: CheckOutcome;
  checkedAt: string;
  runId: number | null;
}

/**
 * The section a settled capture task answers for, from its step: `videos:daily:...` the per-day numbers of every
 * video, `videos:...` the video list, `totals:...`, `daily:...`, `dim:TRAFFIC_SOURCE_TYPE:...` the traffic sources,
 * other `dim:...` the breakdowns, `detail:...` the traffic details, `comments`, and the insight tabs: the channel's
 * list cards, or a video's retention curve. Null for a step no card shows.
 */
export function sectionOfStep(entityType: string, step: string): CheckSection | null {
  if (step.startsWith("videos:daily:")) return "video_daily";
  if (step.startsWith("videos:")) return "video_list";
  if (step.startsWith("totals:")) return "totals";
  if (step.startsWith("daily:")) return "daily";
  if (step.startsWith("dim:TRAFFIC_SOURCE_TYPE:")) return "traffic_sources";
  if (step.startsWith("dim:")) return "breakdowns";
  if (step.startsWith("detail:")) return "traffic_details";
  if (step === "comments") return "comments";
  if (step.startsWith("insight:")) return entityType === "VIDEO" ? "retention" : "channel_cards";
  return null;
}

/**
 * Records that a capture asked for a section. The newest check wins, except that within one run a section stays `ok`
 * once one of its tasks found rows: several tasks answer for the same section (the per-day chunks, the insight tabs).
 */
export function recordCheck(db: Db, c: CheckInput): void {
  db.prepare(
    `INSERT INTO capture_checks (channel_id, video_id, section, checked_at, outcome, run_id)
     VALUES (:channel, :video, :section, :at, :outcome, :run)
     ON CONFLICT(channel_id, ifnull(video_id, ''), section) DO UPDATE SET
       outcome = CASE WHEN capture_checks.run_id = excluded.run_id AND capture_checks.outcome = 'ok' THEN 'ok'
                      ELSE excluded.outcome END,
       checked_at = excluded.checked_at,
       run_id = excluded.run_id`,
  ).run({
    channel: c.channelId,
    video: c.videoId,
    section: c.section,
    at: c.checkedAt,
    outcome: c.outcome,
    run: c.runId,
  });
}

/** The newest check of a section for the channel (`videoId` null) or one of its videos; null when never asked. */
export function getCheck(db: Db, channelId: string, videoId: string | null, section: CheckSection): Check | null {
  const row = db
    .prepare(
      `SELECT checked_at AS checkedAt, outcome FROM capture_checks
       WHERE channel_id = :channel AND ifnull(video_id, '') = :video AND section = :section`,
    )
    .get<Check>({ channel: channelId, video: videoId ?? "", section });
  return row ? { checkedAt: row.checkedAt, outcome: row.outcome } : null;
}

export interface VideoRetentionState {
  id: string;
  publishedAt: string | null;
  /** A retention curve of any capture is stored. */
  hasCurve: boolean;
  /** The newest retention check; null when no capture asked (or only one from before checks were kept). */
  check: Check | null;
}

/** Every stored video of the channel with whether a curve is stored and its retention check, newest first. */
export function videoRetentionStates(db: Db, channelId: string): VideoRetentionState[] {
  return db
    .prepare(
      `SELECT v.id, v.published_at AS publishedAt,
         EXISTS (SELECT 1 FROM retention_points r WHERE r.video_id = v.id) AS hasCurve,
         c.checked_at AS checkedAt, c.outcome
       FROM videos v
       LEFT JOIN capture_checks c ON c.channel_id = v.channel_id AND c.video_id = v.id AND c.section = 'retention'
       WHERE v.channel_id = :ch
       ORDER BY v.published_at DESC, v.id`,
    )
    .all<{
      id: string;
      publishedAt: string | null;
      hasCurve: number;
      checkedAt: string | null;
      outcome: CheckOutcome | null;
    }>({ ch: channelId })
    .map((r) => ({
      id: r.id,
      publishedAt: r.publishedAt,
      hasCurve: r.hasCurve === 1,
      check: r.checkedAt && r.outcome ? { checkedAt: r.checkedAt, outcome: r.outcome } : null,
    }));
}

/** A video younger than this when Studio answered with no curve was too new for one. */
export const TOO_NEW_MS = 48 * 60 * 60 * 1000;

/**
 * Why a video has no stored retention curve: `not_captured` when no capture asked (or asked and Studio had a curve that
 * is not stored), `too_new` when Studio had none and the video was published under 48 hours before that check, and
 * `studio_has_none` when Studio had none for an older video. Null for a video with a curve.
 */
export type RetentionGap = "not_captured" | "too_new" | "studio_has_none";

export function retentionGap(v: Pick<VideoRetentionState, "hasCurve" | "check" | "publishedAt">): RetentionGap | null {
  if (v.hasCurve) return null;
  if (v.check?.outcome !== "empty") return "not_captured";
  const published = v.publishedAt ? Date.parse(v.publishedAt) : Number.NaN;
  const checked = Date.parse(v.check.checkedAt);
  return !Number.isNaN(published) && checked - published < TOO_NEW_MS ? "too_new" : "studio_has_none";
}
