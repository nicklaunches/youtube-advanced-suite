-- Schema version 6: each video's thumbnail, downloaded by the tool from YouTube's image host during a capture and served
-- by the local server, so the dashboard never loads an image from another host. Left out of exports, like avatars.

CREATE TABLE video_thumbnails (
  video_id     TEXT PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
  bytes        BLOB,                            -- the image as downloaded; null while no download has worked
  content_type TEXT,                            -- image/jpeg, image/png, image/webp, image/gif or image/avif
  etag         TEXT,                            -- sha256 of the bytes, base64url, sent as the ETag
  fetched_at   TEXT,                            -- when the bytes were downloaded
  checked_at   TEXT NOT NULL,                   -- when the last download was tried, stored or not
  error        TEXT                             -- why the last try stored nothing, as a short code; null after a success
);
