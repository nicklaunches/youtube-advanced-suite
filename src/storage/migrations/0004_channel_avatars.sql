-- Schema version 4: the channel's avatar, downloaded by the tool and served by the local server, so the dashboard never
-- loads an image from another host. Public profile art, but the user's data all the same: it stays in this file and is
-- left out of exports.

CREATE TABLE channel_avatars (
  channel_id   TEXT PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
  bytes        BLOB,                            -- the image as downloaded; null when the last check found none
  content_type TEXT,                            -- image/jpeg, image/png, image/webp, image/gif or image/avif
  etag         TEXT,                            -- sha256 of the bytes, base64url, sent as the ETag
  source_hash  TEXT,                            -- sha256 of the URL Studio named, to notice a new picture; never the URL
  fetched_at   TEXT,                            -- when the bytes were downloaded
  checked_at   TEXT NOT NULL,                   -- when Studio was last asked for the URL, found or not
  error        TEXT                             -- why the last attempt stored nothing, as a short code
);
