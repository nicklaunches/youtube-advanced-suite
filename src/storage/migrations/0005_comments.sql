-- Schema version 5: comments on the channel's videos, Shorts and posts, read from Studio's comment list (published
-- comments only, newest first). Names and words of other people: they stay in this file, are left out of exports and
-- never go into fixtures. No author picture is stored or downloaded.

CREATE TABLE comments (
  comment_id          TEXT PRIMARY KEY,                -- Studio's comment id; a reply's id starts with its thread's
  channel_id          TEXT NOT NULL REFERENCES channels(id),
  parent_id           TEXT,                            -- the thread's top comment for a reply, null for a top comment
  video_id            TEXT,                            -- the video, Short or post as Studio names it
  video_title         TEXT,                            -- its title as Studio showed it with the comment
  author_name         TEXT,
  author_url          TEXT,                            -- the author's channel link as Studio gives it (a path)
  text                TEXT NOT NULL,
  like_count          INTEGER,                         -- abbreviated counts (1.2K) are rounded; null when unreadable
  reply_count         INTEGER NOT NULL DEFAULT 0,
  owner_authored      INTEGER NOT NULL DEFAULT 0,      -- written by the channel
  hearted             INTEGER NOT NULL DEFAULT 0,
  liked               INTEGER NOT NULL DEFAULT 0,      -- liked by the channel
  has_attachment      INTEGER NOT NULL DEFAULT 0,      -- carries an image; the image is not stored
  edited              INTEGER NOT NULL DEFAULT 0,
  answered            INTEGER NOT NULL DEFAULT 0,      -- top comments: a reply by the channel is stored
  published_text      TEXT,                            -- Studio's relative time at the last capture ("3 days ago")
  published_at        TEXT,                            -- estimated from the relative time and the capture time; null when unreadable
  published_estimated INTEGER NOT NULL DEFAULT 1,      -- 1: published_at is an estimate (Studio sends relative times only)
  first_seen_at       TEXT NOT NULL,
  last_seen_at        TEXT NOT NULL,
  run_id              INTEGER REFERENCES capture_runs(id) ON DELETE SET NULL  -- the last run that saw it
);
CREATE INDEX comments_channel_time ON comments(channel_id, published_at);
CREATE INDEX comments_video ON comments(channel_id, video_id);
CREATE INDEX comments_parent ON comments(parent_id);
