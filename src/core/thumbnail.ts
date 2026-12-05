import type { Db } from "../storage/db.ts";
import { recordThumbnailFailure, saveThumbnail, thumbnailCandidates } from "../storage/thumbnails.ts";
import { downloadImage, type ImageErrorCode, ImageFetchError } from "./image-download.ts";

/** The only hosts a thumbnail is downloaded from: the ones YouTube serves video pictures from. */
export const THUMBNAIL_HOSTS: readonly string[] = ["i.ytimg.com", "i9.ytimg.com"];
export const THUMBNAIL_MAX_BYTES = 256 * 1024;
export const THUMBNAIL_TIMEOUT_MS = 10_000;
export const THUMBNAIL_MAX_REDIRECTS = 3;
/** A failed download is tried again after this long, not before. */
export const THUMBNAIL_RETRY_MS = 24 * 60 * 60 * 1000;
/** Least time between the starts of two downloads. */
export const THUMBNAIL_DELAY_MS = 150;

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export const isVideoId = (id: string): boolean => VIDEO_ID.test(id);

/** The 320 by 180 picture YouTube serves for every video, or null for anything that is not a video id. */
export function thumbnailUrl(videoId: string): string | null {
  return isVideoId(videoId) ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` : null;
}

export interface ThumbnailDownloadOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
}

/**
 * Downloads a video's thumbnail from the URL the tool builds itself (never one read from an answer), with
 * `downloadImage`'s guards: a plain request without cookies, authorization or referrer, only from THUMBNAIL_HOSTS,
 * raster types only, at most THUMBNAIL_MAX_BYTES, within THUMBNAIL_TIMEOUT_MS. Throws a TypeError for an id that is not
 * a video id.
 */
export function downloadThumbnail(
  videoId: string,
  options: ThumbnailDownloadOptions = {},
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const url = thumbnailUrl(videoId);
  if (!url) throw new TypeError("not a video id");
  return downloadImage(url, {
    hosts: THUMBNAIL_HOSTS,
    maxBytes: options.maxBytes ?? THUMBNAIL_MAX_BYTES,
    timeoutMs: options.timeoutMs ?? THUMBNAIL_TIMEOUT_MS,
    maxRedirects: options.maxRedirects ?? THUMBNAIL_MAX_REDIRECTS,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

export type ThumbnailOutcome =
  | { videoId: string; status: "stored" }
  | { videoId: string; status: "failed"; reason: ImageErrorCode | "internal" };

export interface ThumbnailRunOptions extends Omit<ThumbnailDownloadOptions, "signal"> {
  db: Db;
  channelId: string;
  /** Most downloads this call tries; 0 tries none. */
  limit: number;
  delayMs?: number;
  retryMs?: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  onResult?: (r: ThumbnailOutcome) => void;
}

export interface ThumbnailRunResult {
  /** Videos picked for this call: without a stored thumbnail and no failed try in the last `retryMs`. */
  tried: number;
  stored: number;
  failed: number;
}

/**
 * Downloads the thumbnails a channel's stored videos are missing, newest published first, one at a time at least
 * `delayMs` apart, at most `limit` of them. A failed download is recorded and not tried again for `retryMs`. Never
 * throws: a capture must not fail because of a picture. Stops early when `signal` aborts.
 */
export async function fetchMissingThumbnails(o: ThumbnailRunOptions): Promise<ThumbnailRunResult> {
  const now = o.now ?? (() => new Date());
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const result: ThumbnailRunResult = { tried: 0, stored: 0, failed: 0 };
  if (o.limit <= 0) return result;
  let ids: string[];
  try {
    const retryBefore = new Date(now().getTime() - (o.retryMs ?? THUMBNAIL_RETRY_MS)).toISOString();
    ids = thumbnailCandidates(o.db, o.channelId, retryBefore).filter(isVideoId).slice(0, o.limit);
  } catch {
    return result;
  }
  for (const [i, videoId] of ids.entries()) {
    if (o.signal?.aborted) break;
    if (i > 0) await sleep(o.delayMs ?? THUMBNAIL_DELAY_MS);
    if (o.signal?.aborted) break;
    result.tried++;
    let outcome: ThumbnailOutcome;
    try {
      const image = await downloadThumbnail(videoId, {
        ...(o.fetch ? { fetch: o.fetch } : {}),
        ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
        ...(o.maxBytes ? { maxBytes: o.maxBytes } : {}),
        ...(o.maxRedirects !== undefined ? { maxRedirects: o.maxRedirects } : {}),
        ...(o.signal ? { signal: o.signal } : {}),
      });
      saveThumbnail(o.db, videoId, image, now().toISOString());
      outcome = { videoId, status: "stored" };
    } catch (e) {
      if (o.signal?.aborted) break;
      const reason = e instanceof ImageFetchError ? e.code : "internal";
      try {
        recordThumbnailFailure(o.db, videoId, reason, now().toISOString());
      } catch {}
      outcome = { videoId, status: "failed", reason };
    }
    if (outcome.status === "stored") result.stored++;
    else result.failed++;
    o.onResult?.(outcome);
  }
  return result;
}
