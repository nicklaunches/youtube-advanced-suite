import type { CommentRow } from "./api.ts";
import { formatDay } from "./format.ts";

export const HIDE_NAMES_STORAGE_KEY = "plaudo-yt.hide-commenter-names";

/** The name shown for a comment: the channel's own name always, "Viewer" for everyone else when names are hidden. */
export function commentAuthor(c: Pick<CommentRow, "authorName" | "ownerAuthored">, hideNames: boolean): string {
  if (hideNames && !c.ownerAuthored) return "Viewer";
  return c.authorName?.trim() || "Unknown viewer";
}

/** Up to two letters for the tile beside a comment, in place of the author's picture, which is never stored. */
export function initials(name: string | null | undefined): string {
  const words = (name ?? "")
    .replace(/^@/, "")
    .split(/[\s_.-]+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w));
  const letters = words
    .slice(0, 2)
    .map((w) => [...w].find((ch) => /[\p{L}\p{N}]/u.test(ch)) ?? "")
    .join("");
  return letters ? letters.toLocaleUpperCase("en-US") : "?";
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * Studio's comment page for one video. Null for anything that is not shaped like a video id, such as a post, whose
 * comment page address is not known.
 */
export function studioCommentsUrl(videoId: string | null | undefined): string | null {
  return videoId && VIDEO_ID.test(videoId) ? `https://studio.youtube.com/video/${videoId}/comments` : null;
}

/** The hover text of a comment's time: the estimated day, said to be approximate, or when it was first seen. */
export function approximateTime(c: Pick<CommentRow, "publishedAt" | "publishedText" | "firstSeenAt">): string {
  if (c.publishedAt)
    return `About ${formatDay(c.publishedAt)} (approximate: Studio shows "${c.publishedText ?? ""}", counted back from the capture)`;
  return `Exact date unknown; first captured ${formatDay(c.firstSeenAt)}`;
}

/** The time shown beside a comment: Studio's own relative text, else the day it was first captured. */
export function shownTime(c: Pick<CommentRow, "publishedText" | "firstSeenAt">): string {
  return c.publishedText?.replace(/\s*\(edited\)$/i, "") || `seen ${formatDay(c.firstSeenAt)}`;
}
