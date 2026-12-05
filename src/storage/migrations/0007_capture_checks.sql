-- Schema version 7: when a capture last asked Studio for a part of the dashboard, and whether Studio had anything, so a
-- card can tell "never asked" from "asked, Studio had nothing". Written by the capture engine as tasks settle; reparse
-- leaves it alone.

CREATE TABLE capture_checks (
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  video_id   TEXT,                              -- null for a check of the whole channel
  section    TEXT NOT NULL,                     -- retention | breakdowns | traffic_sources | traffic_details | ...
  checked_at TEXT NOT NULL,                     -- when the task settled
  outcome    TEXT NOT NULL,                     -- ok (Studio had rows) | empty (Studio answered with none)
  run_id     INTEGER REFERENCES capture_runs(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX capture_checks_key ON capture_checks(channel_id, ifnull(video_id, ''), section);
