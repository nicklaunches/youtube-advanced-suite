import type { Db } from "./db.ts";

/** Which time a period reads: the estimate from Studio's relative time (the first sighting when there is none), or the first sighting. */
export type CommentTimeBasis = "estimated" | "seen";

export interface CommentFilter {
  videoId?: string;
  /** Inclusive days (UTC) of the time basis. */
  from?: string;
  to?: string;
  time?: CommentTimeBasis;
  /** Top comments by viewers without a reply by the channel. */
  unanswered?: boolean;
  /** Top comments whose text holds a question mark. */
  questions?: boolean;
  /** Matches the text or author name of the top comment or of one of its replies, ignoring ASCII case. */
  search?: string;
  limit?: number;
  offset?: number;
}

/** What the comment is on, from the stored video list, else from the shape of Studio's id. */
export type CommentContentKind = "video" | "short" | "live" | "post" | "unknown";

export interface CommentRow {
  id: string;
  parentId: string | null;
  videoId: string | null;
  videoTitle: string | null;
  /** The video is in the channel's stored video list, so the dashboard has a page for it. */
  videoKnown: boolean;
  contentKind: CommentContentKind;
  authorName: string | null;
  authorUrl: string | null;
  text: string;
  likeCount: number | null;
  replyCount: number;
  ownerAuthored: boolean;
  hearted: boolean;
  liked: boolean;
  hasAttachment: boolean;
  edited: boolean;
  answered: boolean;
  publishedText: string | null;
  publishedAt: string | null;
  publishedEstimated: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface CommentThread extends CommentRow {
  /** The inline replies stored for the thread, oldest first. */
  replies: CommentRow[];
}

export interface CommentSummary {
  /** Comments by viewers in the period, top comments and replies. */
  comments: number;
  /** Top comments by viewers in the period. */
  threads: number;
  replies: number;
  /** Of `threads`, the ones with a stored reply by the channel. */
  answered: number;
  unanswered: number;
  /** `answered / threads`, null without threads. */
  shareAnswered: number | null;
}

export interface CommentVideo {
  id: string;
  title: string | null;
  known: boolean;
  contentKind: CommentContentKind;
  comments: number;
}

export interface ChannelComments {
  /** First and last day of the time basis among the channel's top comments. */
  span: { first: string | null; last: string | null };
  /** The newest sighting of any of the channel's comments, the moment the stored list was last read. */
  capturedAt: string | null;
  /** Over the period and the video only; the other filters do not change it. */
  summary: CommentSummary;
  /** Everything the channel's comments are on, newest comment first, with all-time counts. */
  videos: CommentVideo[];
  /** Top comments matching every filter. */
  total: number;
  threads: CommentThread[];
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export function contentKindOf(videoId: string | null, storedKind: string | null): CommentContentKind {
  if (storedKind === "video" || storedKind === "short" || storedKind === "live") return storedKind;
  if (!videoId) return "unknown";
  return VIDEO_ID.test(videoId) ? "video" : "post";
}

const timeExpr = (basis: CommentTimeBasis) =>
  basis === "seen" ? "c.first_seen_at" : "coalesce(c.published_at, c.first_seen_at)";

const like = (s: string) => `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

interface RawRow {
  id: string;
  parentId: string | null;
  videoId: string | null;
  videoTitle: string | null;
  storedKind: string | null;
  videoKnown: number;
  authorName: string | null;
  authorUrl: string | null;
  text: string;
  likeCount: number | null;
  replyCount: number;
  ownerAuthored: number;
  hearted: number;
  liked: number;
  hasAttachment: number;
  edited: number;
  answered: number;
  publishedText: string | null;
  publishedAt: string | null;
  publishedEstimated: number;
  firstSeenAt: string;
  lastSeenAt: string;
}

const COLUMNS = `c.comment_id AS id, c.parent_id AS parentId, c.video_id AS videoId,
  coalesce(v.title, c.video_title) AS videoTitle, v.kind AS storedKind, (v.id IS NOT NULL) AS videoKnown,
  c.author_name AS authorName, c.author_url AS authorUrl, c.text, c.like_count AS likeCount, c.reply_count AS replyCount,
  c.owner_authored AS ownerAuthored, c.hearted, c.liked, c.has_attachment AS hasAttachment, c.edited, c.answered,
  c.published_text AS publishedText, c.published_at AS publishedAt, c.published_estimated AS publishedEstimated,
  c.first_seen_at AS firstSeenAt, c.last_seen_at AS lastSeenAt`;

const FROM = "FROM comments c LEFT JOIN videos v ON v.id = c.video_id AND v.channel_id = c.channel_id";

function toRow(r: RawRow): CommentRow {
  return {
    id: r.id,
    parentId: r.parentId,
    videoId: r.videoId,
    videoTitle: r.videoTitle,
    videoKnown: r.videoKnown === 1,
    contentKind: contentKindOf(r.videoId, r.storedKind),
    authorName: r.authorName,
    authorUrl: r.authorUrl,
    text: r.text,
    likeCount: r.likeCount,
    replyCount: r.replyCount,
    ownerAuthored: r.ownerAuthored === 1,
    hearted: r.hearted === 1,
    liked: r.liked === 1,
    hasAttachment: r.hasAttachment === 1,
    edited: r.edited === 1,
    answered: r.answered === 1,
    publishedText: r.publishedText,
    publishedAt: r.publishedAt,
    publishedEstimated: r.publishedEstimated === 1,
    firstSeenAt: r.firstSeenAt,
    lastSeenAt: r.lastSeenAt,
  };
}

/** The newest sighting of any of the channel's comments, or null before the first comment capture. */
export function commentsCapturedAt(db: Db, channelId: string): string | null {
  return (
    db
      .prepare("SELECT max(last_seen_at) AS at FROM comments WHERE channel_id = :ch")
      .get<{ at: string | null }>({ ch: channelId })?.at ?? null
  );
}

/** First and last day of the time basis among the channel's top comments. */
export function commentSpan(
  db: Db,
  channelId: string,
  basis: CommentTimeBasis = "estimated",
): { first: string | null; last: string | null } {
  const T = timeExpr(basis);
  return (
    db
      .prepare(
        `SELECT min(substr(${T}, 1, 10)) AS first, max(substr(${T}, 1, 10)) AS last FROM comments c
         WHERE c.channel_id = :ch AND c.parent_id IS NULL`,
      )
      .get<{ first: string | null; last: string | null }>({ ch: channelId }) ?? { first: null, last: null }
  );
}

/**
 * The channel's comments as threads, newest first by the chosen time, with their stored inline replies, plus a summary
 * of the period and the list of videos and posts the comments are on.
 */
export function channelComments(db: Db, channelId: string, filter: CommentFilter = {}): ChannelComments {
  const T = timeExpr(filter.time ?? "estimated");
  const period = `(:from IS NULL OR substr(${T}, 1, 10) >= :from) AND (:to IS NULL OR substr(${T}, 1, 10) <= :to)`;
  const base = { ch: channelId, video: filter.videoId ?? null, from: filter.from ?? null, to: filter.to ?? null };

  const span = commentSpan(db, channelId, filter.time ?? "estimated");

  const s = db
    .prepare(
      `SELECT count(*) AS comments, coalesce(sum(c.parent_id IS NULL), 0) AS threads,
         coalesce(sum(c.parent_id IS NOT NULL), 0) AS replies,
         coalesce(sum(c.parent_id IS NULL AND c.answered = 1), 0) AS answered
       FROM comments c
       WHERE c.channel_id = :ch AND c.owner_authored = 0 AND (:video IS NULL OR c.video_id = :video) AND ${period}`,
    )
    .get<{ comments: number; threads: number; replies: number; answered: number }>(base) ?? {
    comments: 0,
    threads: 0,
    replies: 0,
    answered: 0,
  };
  const summary: CommentSummary = {
    ...s,
    unanswered: s.threads - s.answered,
    shareAnswered: s.threads ? s.answered / s.threads : null,
  };

  const videos = db
    .prepare(
      `SELECT c.video_id AS id, coalesce(max(v.title), max(c.video_title)) AS title, max(v.kind) AS storedKind,
         max(v.id IS NOT NULL) AS known, count(*) AS comments
       ${FROM}
       WHERE c.channel_id = :ch AND c.video_id IS NOT NULL
       GROUP BY c.video_id ORDER BY max(${T}) DESC, c.video_id`,
    )
    .all<{ id: string; title: string | null; storedKind: string | null; known: number; comments: number }>({
      ch: channelId,
    })
    .map((r) => ({
      id: r.id,
      title: r.title,
      known: r.known === 1,
      contentKind: contentKindOf(r.id, r.storedKind),
      comments: r.comments,
    }));

  const q = filter.search?.trim() ? like(filter.search.trim()) : null;
  const where = `c.channel_id = :ch AND c.parent_id IS NULL AND (:video IS NULL OR c.video_id = :video) AND ${period}
    AND (:unanswered = 0 OR (c.owner_authored = 0 AND c.answered = 0))
    AND (:questions = 0 OR instr(c.text, '?') > 0)
    AND (:q IS NULL OR c.text LIKE :q ESCAPE '\\' OR c.author_name LIKE :q ESCAPE '\\' OR EXISTS (
      SELECT 1 FROM comments r WHERE r.parent_id = c.comment_id
        AND (r.text LIKE :q ESCAPE '\\' OR r.author_name LIKE :q ESCAPE '\\')))`;
  const params = {
    ...base,
    unanswered: filter.unanswered ? 1 : 0,
    questions: filter.questions ? 1 : 0,
    q,
  };
  const total = db.prepare(`SELECT count(*) AS n FROM comments c WHERE ${where}`).get<{ n: number }>(params)?.n ?? 0;
  const tops = db
    .prepare(`SELECT ${COLUMNS} ${FROM} WHERE ${where} ORDER BY ${T} DESC, c.rowid LIMIT :limit OFFSET :offset`)
    .all<RawRow>({ ...params, limit: filter.limit ?? 50, offset: filter.offset ?? 0 })
    .map(toRow);

  const replies = new Map<string, CommentRow[]>();
  if (tops.length) {
    const ids = tops.map((t) => t.id);
    const placeholders = ids.map((_, i) => `:p${i}`).join(", ");
    const rows = db
      .prepare(
        `SELECT ${COLUMNS} ${FROM} WHERE c.channel_id = :ch AND c.parent_id IN (${placeholders})
         ORDER BY ${T}, c.rowid DESC`,
      )
      .all<RawRow>({ ch: channelId, ...Object.fromEntries(ids.map((id, i) => [`p${i}`, id])) });
    for (const r of rows) {
      const parent = r.parentId as string;
      replies.set(parent, [...(replies.get(parent) ?? []), toRow(r)]);
    }
  }

  return {
    span,
    capturedAt: commentsCapturedAt(db, channelId),
    summary,
    videos,
    total,
    threads: tops.map((t) => ({ ...t, replies: replies.get(t.id) ?? [] })),
  };
}
