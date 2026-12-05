import type { Transport } from "../query/transport.ts";

/**
 * Path of Studio's comment list. It is the only comment endpoint this project ever calls: the feature is read-only,
 * and `test/core/comments-read-only.test.ts` fails when the source names any other comment path.
 */
export const COMMENTS_PATH = "/youtubei/v1/comment/get_comments";

/** Threads Studio sends per page. */
export const COMMENTS_PER_PAGE = 10;
/** Inline replies asked for per thread; Studio sends at most this many with the thread. */
export const MAX_INLINE_REPLIES = 10;

/** The content types Studio's own comment page asks for: videos, Shorts and posts. */
export const COMMENT_CONTENT_TYPES = [
  "PARENT_ENTITY_CONTENT_TYPE_WATCH",
  "PARENT_ENTITY_CONTENT_TYPE_SHORT",
  "PARENT_ENTITY_CONTENT_TYPE_CREATOR_POST",
] as const;

export interface CommentsFirstPageBody {
  sortOrder: "NEWEST";
  searchQuery: "";
  maxReplies: number;
  channelId: string;
  moderationState: "PUBLISHED";
  commentsFilter: {
    sortBy: "SORT_BY_NEWEST";
    parentEntityContentTypeIn: { values: string[] };
  };
}

export interface CommentsContinuationBody {
  continuation: string;
}

export type CommentsBody = CommentsFirstPageBody | CommentsContinuationBody;

/** The first page asks for published comments, newest first; a later page sends only the token the previous one gave. */
export function buildCommentsRequest(channelId: string, continuation: string | null = null): CommentsBody {
  if (continuation) return { continuation };
  return {
    sortOrder: "NEWEST",
    searchQuery: "",
    maxReplies: MAX_INLINE_REPLIES,
    channelId,
    moderationState: "PUBLISHED",
    commentsFilter: {
      sortBy: "SORT_BY_NEWEST",
      parentEntityContentTypeIn: { values: [...COMMENT_CONTENT_TYPES] },
    },
  };
}

/** One page request and its answer. Hand it to storage as the raw payload. */
export interface CommentsExchange {
  channelId: string;
  /** 0 for the first page, then 1, 2 ... for each continuation. */
  page: number;
  path: string;
  request: CommentsBody;
  /** HTTP status, or 0 when no answer arrived. */
  status: number;
  response: unknown;
  error?: string;
  startedAt: string;
  ms: number;
}

export async function fetchCommentsPage(
  transport: Transport,
  channelId: string,
  page: number,
  continuation: string | null,
  options: { signal?: AbortSignal; now?: () => Date } = {},
): Promise<CommentsExchange> {
  const request = buildCommentsRequest(channelId, continuation);
  const base = { channelId, page, path: COMMENTS_PATH, request };
  const startedAt = (options.now ?? (() => new Date()))().toISOString();
  const t0 = performance.now();
  try {
    const res = await transport.post(COMMENTS_PATH, request, options.signal ? { signal: options.signal } : {});
    return { ...base, status: res.status, response: res.json, startedAt, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    return {
      ...base,
      status: 0,
      response: undefined,
      error: String(e),
      startedAt,
      ms: Math.round(performance.now() - t0),
    };
  }
}
