import { ParseError } from "../parsers/errors.ts";
import { PARSER_VERSIONS } from "../parsers/versions.ts";

/** One comment as Studio's comment list shows it: a thread's top comment, or one of its inline replies. */
export interface ParsedComment {
  commentId: string;
  /** The thread's top comment for an inline reply, null for a top comment. */
  parentId: string | null;
  /** The video, Short or post the comment is on, as Studio names it. Replies inherit their thread's. */
  videoId: string | null;
  videoTitle: string | null;
  authorName: string | null;
  /** The author's channel link as Studio gives it, usually a path such as `/@name`. */
  authorUrl: string | null;
  text: string;
  /** From the vote count; absent means 0, an abbreviated count (1.2K) is rounded, null when it cannot be read. */
  likeCount: number | null;
  replyCount: number;
  /** Written by the channel itself. */
  ownerAuthored: boolean;
  hearted: boolean;
  /** Liked by the channel. */
  liked: boolean;
  hasAttachment: boolean;
  /** Studio's relative time ("3 days ago"), in the interface language, as shown. */
  publishedText: string | null;
}

export interface ParsedCommentsPage {
  parserVersion: number;
  /** Each thread's top comment followed by its inline replies, in Studio's order. */
  comments: ParsedComment[];
  threads: number;
  /** Token for the next page, or null at the end of the list. */
  continuation: string | null;
}

const P = "comments";
const V = PARSER_VERSIONS.comments;

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const obj = (x: unknown): Obj => (isObj(x) ? x : {});
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const str = (x: unknown): string | null => (typeof x === "string" ? x : null);

/** Text of a `simpleText` or `runs` field. */
function textOf(x: unknown): string | null {
  const o = obj(x);
  if (typeof o.simpleText === "string") return o.simpleText;
  const runs = arr(o.runs);
  if (!runs.length) return null;
  return runs.map((r) => str(obj(r).text) ?? "").join("");
}

const MULTIPLIERS: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 };

/**
 * A vote count as Studio writes it: "7", "1,234", "1.2K", "15K", "2.3M". Abbreviated counts are rounded to what they
 * say (1.2K is 1200). Null for anything else, such as a count written in another language's format.
 */
export function parseCount(text: string | null | undefined): number | null {
  if (text === null || text === undefined) return null;
  const t = text.replace(/[\s  ]+/g, "");
  if (!t) return null;
  const short = /^(\d+)(?:[.,](\d+))?([KkMmBb])$/.exec(t);
  if (short) {
    const n = Number(`${short[1]}.${short[2] ?? "0"}`) * (MULTIPLIERS[(short[3] as string).toLowerCase()] as number);
    return Math.round(n);
  }
  if (/^\d{1,3}(?:,\d{3})+$/.test(t)) return Number(t.replaceAll(",", ""));
  if (/^\d+$/.test(t)) return Number(t);
  return null;
}

const UNIT_MS: Record<string, number> = {
  second: 1000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 7 * 86_400_000,
  month: 30 * 86_400_000,
  year: 365 * 86_400_000,
};

const RELATIVE = /^(\d+|an?|one)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/i;
const EDITED = /\s*\(edited\)$/i;

export interface PublishedEstimate {
  /** The moment the text points to, counted back from the capture: an estimate, as coarse as the text's unit. */
  at: string | null;
  /** The text ends with "(edited)". */
  edited: boolean;
}

/**
 * Reads Studio's relative time ("7 minutes ago", "1 day ago (edited)") back from the capture time. Only English text
 * is understood; anything else gives `at: null`. Months count as 30 days and years as 365, so the estimate is only
 * as good as the text's unit.
 */
export function estimatePublished(text: string | null | undefined, capturedAt: string): PublishedEstimate {
  if (!text) return { at: null, edited: false };
  const t = text.replace(/[\s  ]+/g, " ").trim();
  const edited = EDITED.test(t);
  const core = t.replace(EDITED, "").trim();
  const base = Date.parse(capturedAt);
  if (Number.isNaN(base)) return { at: null, edited };
  if (/^(just now|now|moments ago)$/i.test(core)) return { at: new Date(base).toISOString(), edited };
  const m = RELATIVE.exec(core);
  if (!m) return { at: null, edited };
  const n = /^\d+$/.test(m[1] as string) ? Number(m[1]) : 1;
  const unit = UNIT_MS[(m[2] as string).toLowerCase()] as number;
  return { at: new Date(base - n * unit).toISOString(), edited };
}

function readComment(
  raw: unknown,
  parent: { id: string; videoId: string | null; videoTitle: string | null } | null,
): ParsedComment | null {
  const c = obj(raw);
  const commentId = str(c.commentId);
  if (!commentId) return null;
  const video = obj(obj(c.videoThumbnail).commentVideoThumbnailRenderer);
  const heart = obj(obj(obj(obj(c.actionButtons).commentActionButtonsRenderer).creatorHeart).creatorHeartRenderer);
  const vote = obj(c.voteCount);
  const replyCount = c.replyCount;
  return {
    commentId,
    parentId: parent?.id ?? null,
    videoId: str(video.videoId) ?? parent?.videoId ?? null,
    videoTitle: textOf(video.title) ?? parent?.videoTitle ?? null,
    authorName: textOf(c.authorText),
    authorUrl: str(obj(obj(c.authorEndpoint).urlEndpoint).url),
    text: textOf(c.contentText) ?? "",
    likeCount: "voteCount" in c ? parseCount(textOf(vote)) : 0,
    replyCount:
      typeof replyCount === "number"
        ? replyCount
        : typeof replyCount === "string" && /^\d+$/.test(replyCount)
          ? Number(replyCount)
          : 0,
    ownerAuthored: c.authorIsChannelOwner === true || c.viewerIsAuthor === true,
    hearted: heart.isHearted === true,
    liked: c.isLiked === true,
    hasAttachment: "imageAttachmentViewModel" in c,
    publishedText: textOf(c.publishedTimeText),
  };
}

function continuationOf(section: Obj): string | null {
  for (const c of arr(section.continuations)) {
    const token = str(obj(obj(c).nextContinuationData).continuation);
    if (token) return token;
  }
  return null;
}

/**
 * Reads one page of `comment/get_comments`, the first (`contents.itemSectionRenderer`) or a later one
 * (`continuationContents.itemSectionContinuation`). Threads are `commentThreadRenderer` items with their inline replies;
 * any other item (a trailing `messageRenderer`) is ignored, and a thread without a comment id is skipped. A page
 * without either section is an empty last page.
 */
export function parseCommentsPage(json: unknown): ParsedCommentsPage {
  if (!isObj(json)) throw new ParseError(P, V, "$", "not an object");
  const section = isObj(obj(json.contents).itemSectionRenderer)
    ? obj(obj(json.contents).itemSectionRenderer)
    : obj(obj(json.continuationContents).itemSectionContinuation);
  const comments: ParsedComment[] = [];
  let threads = 0;
  for (const item of arr(section.contents)) {
    const thread = obj(item).commentThreadRenderer;
    if (!isObj(thread)) continue;
    const top = readComment(obj(thread.comment).commentRenderer, null);
    if (!top) continue;
    threads++;
    comments.push(top);
    const parent = { id: top.commentId, videoId: top.videoId, videoTitle: top.videoTitle };
    for (const r of arr(obj(obj(thread.replies).commentRepliesRenderer).contents)) {
      const reply = readComment(obj(r).commentRenderer, parent);
      if (reply) comments.push(reply);
    }
  }
  return { parserVersion: V, comments, threads, continuation: continuationOf(section) };
}

/**
 * Keys dropped from a comment page before it is stored raw: pictures (author, channel heart, video thumbnail, image
 * attachments), tracking values, and the tokens behind Studio's action buttons. The parser reads none of them.
 */
const STRIPPED_KEYS: ReadonlySet<string> = new Set([
  "authorThumbnail",
  "creatorThumbnail",
  "thumbnail",
  "image",
  "trackingParams",
  "clickTrackingParams",
  "loggingDirectives",
  "serviceTrackingParams",
  "commandMetadata",
  "actionMenu",
  "replyCreateEndpoint",
  "reportAsSpamCommand",
  "heartEndpoint",
  "unheartEndpoint",
  "defaultServiceEndpoint",
  "toggledServiceEndpoint",
  "navigationEndpoint",
  "batchActionBar",
]);

/** A copy of a comment page without the keys above, for raw storage. `parseCommentsPage` reads it the same way. */
export function stripCommentsPayload(json: unknown): unknown {
  if (Array.isArray(json)) return json.map(stripCommentsPayload);
  if (!isObj(json)) return json;
  const out: Obj = {};
  for (const [k, v] of Object.entries(json)) if (!STRIPPED_KEYS.has(k)) out[k] = stripCommentsPayload(v);
  return out;
}
