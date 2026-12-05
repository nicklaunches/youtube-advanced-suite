import type { Db } from "./db.ts";
import { IMAGE_TYPE_LIST, sha256 } from "./images.ts";

/** A video's thumbnail as stored: the downloaded bytes, never a URL. */
export interface StoredThumbnail {
  videoId: string;
  bytes: Uint8Array;
  contentType: string;
  /** sha256 of the bytes, base64url. */
  etag: string;
  fetchedAt: string;
}

/** What the last try found, without the bytes. */
export interface ThumbnailState {
  videoId: string;
  hasBytes: boolean;
  etag: string | null;
  fetchedAt: string | null;
  checkedAt: string;
  error: string | null;
}

const SERVABLE = `bytes IS NOT NULL AND etag IS NOT NULL AND content_type IN (${IMAGE_TYPE_LIST})`;

/** The short version the API sends with a video row, so the dashboard's image URL changes with the picture. */
export const thumbnailVersionOf = (etag: string): string => etag.slice(0, 16);

export function getThumbnail(db: Db, videoId: string): StoredThumbnail | null {
  const row = db
    .prepare(
      `SELECT video_id AS videoId, bytes, content_type AS contentType, etag, fetched_at AS fetchedAt
       FROM video_thumbnails WHERE video_id = :v AND ${SERVABLE}`,
    )
    .get<StoredThumbnail>({ v: videoId });
  return row ?? null;
}

export function thumbnailState(db: Db, videoId: string): ThumbnailState | null {
  const row = db
    .prepare(
      `SELECT video_id AS videoId, bytes IS NOT NULL AS hasBytes, etag, fetched_at AS fetchedAt,
              checked_at AS checkedAt, error
       FROM video_thumbnails WHERE video_id = :v`,
    )
    .get<Omit<ThumbnailState, "hasBytes"> & { hasBytes: number }>({ v: videoId });
  return row ? { ...row, hasBytes: row.hasBytes === 1 } : null;
}

/** Stores a downloaded thumbnail and returns its etag. */
export function saveThumbnail(
  db: Db,
  videoId: string,
  image: { bytes: Uint8Array; contentType: string },
  at: string = new Date().toISOString(),
): string {
  const etag = sha256(image.bytes);
  db.prepare(
    `INSERT INTO video_thumbnails (video_id, bytes, content_type, etag, fetched_at, checked_at, error)
     VALUES (:v, :bytes, :type, :etag, :at, :at, NULL)
     ON CONFLICT(video_id) DO UPDATE SET bytes = excluded.bytes, content_type = excluded.content_type,
       etag = excluded.etag, fetched_at = excluded.fetched_at, checked_at = excluded.checked_at, error = NULL`,
  ).run({ v: videoId, bytes: image.bytes, type: image.contentType, etag, at });
  return etag;
}

/** Records a download that stored nothing, as a short code such as `status` or `size`; bytes stored earlier stay. */
export function recordThumbnailFailure(
  db: Db,
  videoId: string,
  error: string,
  at: string = new Date().toISOString(),
): void {
  db.prepare(
    `INSERT INTO video_thumbnails (video_id, checked_at, error) VALUES (:v, :at, :error)
     ON CONFLICT(video_id) DO UPDATE SET checked_at = excluded.checked_at, error = excluded.error`,
  ).run({ v: videoId, at, error });
}

/**
 * The channel's stored videos that have no thumbnail and no failed try since `retryBefore`, newest published first
 * (videos without a publish time last).
 */
export function thumbnailCandidates(db: Db, channelId: string, retryBefore: string): string[] {
  return db
    .prepare(
      `SELECT v.id FROM videos v LEFT JOIN video_thumbnails t ON t.video_id = v.id
       WHERE v.channel_id = :ch AND (t.video_id IS NULL OR (t.bytes IS NULL AND t.checked_at < :before))
       ORDER BY v.published_at IS NULL, v.published_at DESC, v.id`,
    )
    .all<{ id: string }>({ ch: channelId, before: retryBefore })
    .map((r) => r.id);
}

/** The thumbnail version of one video, or null when none is stored. */
export function thumbnailVersion(db: Db, videoId: string): string | null {
  const row = db
    .prepare(`SELECT etag FROM video_thumbnails WHERE video_id = :v AND ${SERVABLE}`)
    .get<{ etag: string }>({ v: videoId });
  return row ? thumbnailVersionOf(row.etag) : null;
}

/** The thumbnail version of every video with a servable thumbnail. */
export function thumbnailVersions(db: Db): Map<string, string> {
  const rows = db
    .prepare(`SELECT video_id AS id, etag FROM video_thumbnails WHERE ${SERVABLE}`)
    .all<{ id: string; etag: string }>();
  return new Map(rows.map((r) => [r.id, thumbnailVersionOf(r.etag)]));
}

/** Adds `thumbnailVersion` (or null) to each row that names a video. */
export function withThumbnails<T>(
  versions: Map<string, string>,
  rows: readonly T[],
  idOf: (r: T) => string | null,
): (T & { thumbnailVersion: string | null })[] {
  return rows.map((r) => {
    const id = idOf(r);
    return { ...r, thumbnailVersion: (id && versions.get(id)) || null };
  });
}
