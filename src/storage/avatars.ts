import type { Db } from "./db.ts";
import { IMAGE_TYPE_LIST, IMAGE_TYPES, sha256 } from "./images.ts";

/** A channel's avatar as stored: the downloaded bytes, never the URL they came from. */
export interface StoredAvatar {
  channelId: string;
  bytes: Uint8Array;
  contentType: string;
  /** sha256 of the bytes, base64url. */
  etag: string;
  fetchedAt: string;
}

/** What the last check found, without the bytes. */
export interface AvatarState {
  channelId: string;
  hasBytes: boolean;
  sourceHash: string | null;
  etag: string | null;
  fetchedAt: string | null;
  checkedAt: string;
  error: string | null;
}

/** The image types stored and served: raster only, no SVG, which could carry script. */
export const AVATAR_TYPES: readonly string[] = IMAGE_TYPES;
const typeList = IMAGE_TYPE_LIST;

/** The value kept to notice that Studio names another picture; the URL itself is not stored. */
export const avatarSourceHash = (url: string): string => sha256(url);

export function getAvatar(db: Db, channelId: string): StoredAvatar | null {
  const row = db
    .prepare(
      `SELECT channel_id AS channelId, bytes, content_type AS contentType, etag, fetched_at AS fetchedAt
       FROM channel_avatars
       WHERE channel_id = :ch AND bytes IS NOT NULL AND etag IS NOT NULL AND content_type IN (${typeList})`,
    )
    .get<StoredAvatar>({ ch: channelId });
  return row ?? null;
}

export function avatarState(db: Db, channelId: string): AvatarState | null {
  const row = db
    .prepare(
      `SELECT channel_id AS channelId, bytes IS NOT NULL AS hasBytes, source_hash AS sourceHash, etag,
              fetched_at AS fetchedAt, checked_at AS checkedAt, error
       FROM channel_avatars WHERE channel_id = :ch`,
    )
    .get<Omit<AvatarState, "hasBytes"> & { hasBytes: number }>({ ch: channelId });
  return row ? { ...row, hasBytes: row.hasBytes === 1 } : null;
}

/** Stores a downloaded avatar and returns its etag. */
export function saveAvatar(
  db: Db,
  channelId: string,
  avatar: { bytes: Uint8Array; contentType: string; sourceHash: string | null },
  at: string = new Date().toISOString(),
): string {
  const etag = sha256(avatar.bytes);
  db.prepare(
    `INSERT INTO channel_avatars (channel_id, bytes, content_type, etag, source_hash, fetched_at, checked_at, error)
     VALUES (:ch, :bytes, :type, :etag, :source, :at, :at, NULL)
     ON CONFLICT(channel_id) DO UPDATE SET bytes = excluded.bytes, content_type = excluded.content_type,
       etag = excluded.etag, source_hash = excluded.source_hash, fetched_at = excluded.fetched_at,
       checked_at = excluded.checked_at, error = NULL`,
  ).run({ ch: channelId, bytes: avatar.bytes, type: avatar.contentType, etag, source: avatar.sourceHash, at });
  return etag;
}

/**
 * Records a check that stored no new picture. Bytes already stored stay; `error` is a short code such as `no_avatar`
 * or `size`, or null when the picture was unchanged.
 */
export function recordAvatarCheck(
  db: Db,
  channelId: string,
  check: { sourceHash?: string | null; error: string | null },
  at: string = new Date().toISOString(),
): void {
  db.prepare(
    `INSERT INTO channel_avatars (channel_id, source_hash, checked_at, error) VALUES (:ch, :source, :at, :error)
     ON CONFLICT(channel_id) DO UPDATE SET checked_at = excluded.checked_at, error = excluded.error,
       source_hash = coalesce(excluded.source_hash, channel_avatars.source_hash)`,
  ).run({ ch: channelId, source: check.sourceHash ?? null, at, error: check.error });
}

/** The etag of each channel's stored avatar, for the channel list. */
export function avatarVersions(db: Db): Map<string, string> {
  const rows = db
    .prepare(
      `SELECT channel_id AS id, etag FROM channel_avatars
       WHERE bytes IS NOT NULL AND etag IS NOT NULL AND content_type IN (${typeList})`,
    )
    .all<{ id: string; etag: string }>();
  return new Map(rows.map((r) => [r.id, r.etag]));
}
