-- Schema version 1. Days are ISO dates (YYYY-MM-DD), moments are ISO timestamps, values are Studio's own units.

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE channels (
  id          TEXT PRIMARY KEY,                 -- channel id as Studio reports it
  alias       TEXT UNIQUE,                      -- short name for the CLI
  title       TEXT,
  handle      TEXT,
  profile     TEXT,                             -- name of the Chrome profile that captures it
  added_at    TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE videos (
  id            TEXT PRIMARY KEY,
  channel_id    TEXT NOT NULL REFERENCES channels(id),
  title         TEXT,
  published_at  TEXT,
  duration_s    INTEGER,
  kind          TEXT NOT NULL DEFAULT 'unknown', -- video | short | live | unknown
  privacy       TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL
);
CREATE INDEX videos_channel ON videos(channel_id, published_at);

CREATE TABLE metrics (
  key        TEXT PRIMARY KEY,                  -- Studio enum, plus _pct or _cum when flagged
  unit       TEXT NOT NULL,                     -- counts | milliseconds | percentages | ratios | earnings | unknown
  first_seen TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE capture_runs (
  id             INTEGER PRIMARY KEY,
  channel_id     TEXT NOT NULL REFERENCES channels(id),
  trigger        TEXT NOT NULL,                 -- cli | schedule | api | demo
  preset         TEXT NOT NULL,
  scope_json     TEXT NOT NULL DEFAULT '{}',
  status         TEXT NOT NULL,                 -- planned | running | done | partial | failed | cancelled | needs_login
  started_at     TEXT NOT NULL,
  finished_at    TEXT,
  tool_version   TEXT NOT NULL,
  parser_version INTEGER NOT NULL,
  studio_version TEXT,
  ui_language    TEXT,
  error          TEXT
);
CREATE INDEX runs_channel ON capture_runs(channel_id, started_at);

CREATE TABLE capture_tasks (
  id          INTEGER PRIMARY KEY,
  run_id      INTEGER NOT NULL REFERENCES capture_runs(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,                    -- read:join | read:insight | read:video_list
  entity_type TEXT NOT NULL,                    -- VIDEO | CHANNEL
  entity_id   TEXT NOT NULL,
  period      TEXT,
  step        TEXT NOT NULL,                    -- e.g. totals, daily, dim:COUNTRY, detail:YT_SEARCH, insight:engagement
  status      TEXT NOT NULL,                    -- pending | running | ok | empty | invalid | skipped | failed
  attempts    INTEGER NOT NULL DEFAULT 0,
  error_code  TEXT,
  error       TEXT,
  started_at  TEXT,
  finished_at TEXT,
  UNIQUE (run_id, entity_type, entity_id, step)
);
CREATE INDEX tasks_run ON capture_tasks(run_id, status);

-- Every response as received, gzip-compressed, so the derived tables can be rebuilt with `reparse`.
CREATE TABLE raw_payloads (
  id             INTEGER PRIMARY KEY,
  run_id         INTEGER NOT NULL REFERENCES capture_runs(id) ON DELETE CASCADE,
  task_id        INTEGER REFERENCES capture_tasks(id) ON DELETE SET NULL,
  kind           TEXT NOT NULL,                 -- join | insight
  url_path       TEXT NOT NULL,
  snapshot_date  TEXT NOT NULL,
  captured_at    TEXT NOT NULL,
  http_status    INTEGER NOT NULL,
  request_gz     BLOB,
  body_gz        BLOB,
  meta_json      TEXT NOT NULL DEFAULT '{}',    -- spec id and period per node; video id and tab for insights
  sha256         TEXT NOT NULL,                 -- of the request and the body together
  bytes          INTEGER NOT NULL,              -- uncompressed body size
  parser_version INTEGER,                       -- parser set that last read it
  parse_error    TEXT,
  UNIQUE (run_id, sha256)
);
CREATE INDEX raw_run ON raw_payloads(run_id, kind);

-- Snapshot tables hold one snapshot per entity, period and capture day; a later run on the same day replaces it.

CREATE TABLE metric_totals (
  entity_type   TEXT NOT NULL,                  -- VIDEO | CHANNEL
  entity_id     TEXT NOT NULL,
  period        TEXT NOT NULL,                  -- lifetime | 28d | ... | <start>..<end>
  snapshot_date TEXT NOT NULL,
  metric_key    TEXT NOT NULL REFERENCES metrics(key),
  value         REAL,
  range_start   TEXT NOT NULL,
  range_end     TEXT NOT NULL,
  run_id        INTEGER NOT NULL REFERENCES capture_runs(id) ON DELETE CASCADE,
  captured_at   TEXT NOT NULL,
  PRIMARY KEY (entity_type, entity_id, period, snapshot_date, metric_key)
) WITHOUT ROWID;
CREATE INDEX totals_run ON metric_totals(run_id);

-- One current value per day. dimension_key is '' for the entity's own series, else a per-day breakdown row.
CREATE TABLE metric_daily (
  entity_type     TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  dimension_key   TEXT NOT NULL DEFAULT '',
  dimension_value TEXT NOT NULL DEFAULT '',
  metric_key      TEXT NOT NULL REFERENCES metrics(key),
  day             TEXT NOT NULL,
  value           REAL,
  run_id          INTEGER NOT NULL,             -- run that last wrote it
  updated_at      TEXT NOT NULL,
  PRIMARY KEY (entity_type, entity_id, dimension_key, dimension_value, metric_key, day)
) WITHOUT ROWID;
CREATE INDEX daily_by_metric ON metric_daily(entity_type, dimension_key, metric_key, day);

CREATE TABLE breakdown_rows (
  entity_type     TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  period          TEXT NOT NULL,
  dimension_key   TEXT NOT NULL,
  snapshot_date   TEXT NOT NULL,
  dimension_value TEXT NOT NULL,
  dimension_label TEXT,                         -- video title, place name ... when Studio sent one
  metric_key      TEXT NOT NULL REFERENCES metrics(key),
  value           REAL,
  rank            INTEGER NOT NULL,             -- row order as Studio returned it
  range_start     TEXT NOT NULL,
  range_end       TEXT NOT NULL,
  run_id          INTEGER NOT NULL REFERENCES capture_runs(id) ON DELETE CASCADE,
  captured_at     TEXT NOT NULL,
  PRIMARY KEY (entity_type, entity_id, period, dimension_key, snapshot_date, dimension_value, metric_key)
) WITHOUT ROWID;
CREATE INDEX breakdown_run ON breakdown_rows(run_id);

CREATE TABLE traffic_source_details (
  entity_type   TEXT NOT NULL,
  entity_id     TEXT NOT NULL,
  period        TEXT NOT NULL,
  source_type   TEXT NOT NULL,                  -- Studio enum, e.g. YT_SEARCH
  snapshot_date TEXT NOT NULL,
  detail        TEXT NOT NULL,                  -- search term, video id, channel id, site ...
  detail_kind   TEXT NOT NULL,                  -- search_term | video | channel | playlist | url | hashtag | other
  detail_label  TEXT,                           -- title of the referring video, channel or playlist
  metric_key    TEXT NOT NULL REFERENCES metrics(key),
  value         REAL,
  rank          INTEGER NOT NULL,
  range_start   TEXT NOT NULL,
  range_end     TEXT NOT NULL,
  run_id        INTEGER NOT NULL REFERENCES capture_runs(id) ON DELETE CASCADE,
  captured_at   TEXT NOT NULL,
  PRIMARY KEY (entity_type, entity_id, period, source_type, snapshot_date, detail, metric_key)
) WITHOUT ROWID;
CREATE INDEX details_run ON traffic_source_details(run_id);

CREATE TABLE retention_points (
  video_id      TEXT NOT NULL,
  snapshot_date TEXT NOT NULL,
  idx           INTEGER NOT NULL,
  position      REAL NOT NULL,                  -- x as Studio gives it (seconds into the video)
  pct_watching  REAL NOT NULL,                  -- y as Studio gives it
  identified_by TEXT NOT NULL,                  -- explore_type | shape
  run_id        INTEGER NOT NULL REFERENCES capture_runs(id) ON DELETE CASCADE,
  captured_at   TEXT NOT NULL,
  PRIMARY KEY (video_id, snapshot_date, idx)
) WITHOUT ROWID;

-- Chart series of the insight tabs, the retention chart excepted (it lives in retention_points).
CREATE TABLE insight_series (
  video_id      TEXT NOT NULL,
  tab           TEXT NOT NULL,                  -- overview | reach | audience | engagement
  snapshot_date TEXT NOT NULL,
  chart_idx     INTEGER NOT NULL,
  series_idx    INTEGER NOT NULL,
  idx           INTEGER NOT NULL,
  metric        TEXT,                           -- from the card's route parameters
  explore_type  TEXT,
  time_period   TEXT,
  series_kind   TEXT NOT NULL,                  -- line | range
  label         TEXT,                           -- display text, never used to select data
  x             REAL NOT NULL,                  -- epoch milliseconds for time charts
  y             REAL,
  y_low         REAL,
  y_high        REAL,
  run_id        INTEGER NOT NULL REFERENCES capture_runs(id) ON DELETE CASCADE,
  captured_at   TEXT NOT NULL,
  PRIMARY KEY (video_id, tab, snapshot_date, chart_idx, series_idx, idx)
) WITHOUT ROWID;
