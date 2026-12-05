-- Schema version 3: the channel analytics tabs (overview, content, audience, research).

-- "When your viewers are on YouTube": one row per day and hour of the grid, one grid per channel and capture day.
CREATE TABLE audience_activity (
  channel_id         TEXT NOT NULL,
  snapshot_date      TEXT NOT NULL,
  weekday            INTEGER NOT NULL,          -- position of the day row as Studio sent it, 0 = Sunday
  hour               INTEGER NOT NULL,          -- 0 to 23, in the time zone below
  level              INTEGER,                   -- 1 (few viewers) to 4 (most viewers); null for a colour step Studio did not use before
  level_token        TEXT,                      -- Studio's colour token for the cell
  day_label          TEXT,                      -- Studio's short day name, display only
  label              TEXT,                      -- Studio's text for the cell, display only
  utc_offset_minutes INTEGER,                   -- offset the grid is expressed in, as the card states it; null when it does not
  timezone_text      TEXT,                      -- the card's sublabel as Studio wrote it
  run_id             INTEGER NOT NULL REFERENCES capture_runs(id) ON DELETE CASCADE,
  captured_at        TEXT NOT NULL,
  PRIMARY KEY (channel_id, snapshot_date, weekday, hour)
) WITHOUT ROWID;
CREATE INDEX audience_activity_run ON audience_activity(run_id);

-- Rows of the list and distribution cards (videos and channels the audience watches, top geographies, devices, age
-- groups, returning and new viewers ...) and the research grid. Other creators' names and titles stay in this file only.
CREATE TABLE insight_lists (
  channel_id    TEXT NOT NULL,
  tab           TEXT NOT NULL,                  -- overview | content | audience | research
  tab_variant   TEXT NOT NULL,                  -- the request: default, or a content type or period
  card_key      TEXT NOT NULL,                  -- the card's own stable key, e.g. competition, interests, device_type
  variant       TEXT NOT NULL,                  -- the card's selected chip by its stable key, else default
  snapshot_date TEXT NOT NULL,
  idx           INTEGER NOT NULL,               -- row order as Studio showed it
  item_kind     TEXT,                           -- video | channel, when the row links to one
  item_id       TEXT,
  item_title    TEXT,                           -- display text of the row
  item_subtitle TEXT,
  value         REAL,                           -- the row's figure when it is a plain number or percentage
  value_text    TEXT,                           -- the row's figure as Studio wrote it
  share         REAL,                           -- share of the card's whole, 0 to 1, from the card's bars
  card_label    TEXT,                           -- the card's title, display only
  card_sublabel TEXT,
  dimension     TEXT,                           -- from the card's route parameters
  metric        TEXT,
  time_period   TEXT,
  run_id        INTEGER NOT NULL REFERENCES capture_runs(id) ON DELETE CASCADE,
  captured_at   TEXT NOT NULL,
  PRIMARY KEY (channel_id, tab, tab_variant, card_key, variant, snapshot_date, idx)
) WITHOUT ROWID;
CREATE INDEX insight_lists_run ON insight_lists(run_id);

-- Chart series of the channel tabs, the channel counterpart of insight_series.
CREATE TABLE channel_insight_series (
  channel_id    TEXT NOT NULL,
  tab           TEXT NOT NULL,
  tab_variant   TEXT NOT NULL,
  snapshot_date TEXT NOT NULL,
  chart_idx     INTEGER NOT NULL,
  series_idx    INTEGER NOT NULL,
  idx           INTEGER NOT NULL,
  card_key      TEXT,
  metric        TEXT,
  explore_type  TEXT,
  time_period   TEXT,
  series_kind   TEXT NOT NULL,                  -- line | range
  label         TEXT,
  x             REAL NOT NULL,
  y             REAL,
  y_low         REAL,
  y_high        REAL,
  run_id        INTEGER NOT NULL REFERENCES capture_runs(id) ON DELETE CASCADE,
  captured_at   TEXT NOT NULL,
  PRIMARY KEY (channel_id, tab, tab_variant, snapshot_date, chart_idx, series_idx, idx)
) WITHOUT ROWID;
