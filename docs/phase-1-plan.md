# Phase 1 implementation plan

Status: built as version 0.1.0 (unreleased). This is the plan as it was written before the build; [architecture.md](architecture.md) describes what was actually built and lists where it departs from this plan. The first part of milestone 0 was run on 2026-12-03; its results are in [m0-spike-findings.md](m0-spike-findings.md) and are marked **[spike]** below. Where a **[spike]** note and older text disagree, the note wins. This document covers phase 1 only: the capture library, the CLI, the local SQLite history and the local read-only dashboard.

How to read the evidence marks: every claim about YouTube Studio's behaviour carries one of three marks. **[code]** means it was read in the existing private capture script or seen in the shape of its saved output. **[reports]** means it comes from the two background research reports written before this plan. **[unverified]** means nobody has checked it yet, and milestone 0 exists to check it.

## 1. Scope and non-goals

### In scope

- A capture library that attaches to a dedicated Chrome profile over the Chrome DevTools Protocol and records what YouTube Studio shows for the signed-in user's own channel: key metrics, every breakdown of Advanced mode, the audience retention curve, traffic source details (search terms, suggesting videos, external sites, playlists and so on) with impressions and click-through rate.
- More than one channel, and more than one Chrome profile, on one machine.
- A local SQLite database that keeps every capture as history, plus the raw Studio responses so data can be parsed again after a parser fix.
- A command line tool: `init`, `login`, `capture`, `serve`, `export`, `doctor`, and a few helpers.
- A local HTTP server bound to `127.0.0.1` that serves a read-only dashboard with five views and runs an optional scheduler for recurring sweeps.
- Tests that run on recorded, scrubbed payloads with no network and no browser.
- The open-source housekeeping a public repository needs.

### Non-goals for phase 1

- No hosted service, no accounts, no telemetry, no paid tier. Ever, not only in phase 1.
- No server-side cookies and no remote browser. The tool only reads the browser session on the user's own machine.
- No typing of credentials. The user signs in by hand in the dedicated Chrome window.
- No writes to YouTube: no uploads, no metadata edits, no comments, no settings. Autoposting is a later phase.
- No official API support. A bring-your-own OAuth client for the YouTube Analytics and Reporting APIs is optional and later.
- No Mac app. It comes later and wraps the same server and dashboard.
- No browser extension.
- No data about other people's channels, no modelled or estimated numbers. The tool stores what Studio reported and nothing else.
- No editing in the dashboard. Version 1 of the dashboard cannot start, stop or configure anything.
- No Windows or Linux testing commitment in phase 1. The code avoids platform-specific calls where it is cheap to do so, and macOS is the tested platform.

## 2. Architecture

### Modules

One repository, one published npm package, five internal modules with a strict dependency direction: `core` and `storage` know nothing about the CLI, the server or the dashboard.

| Module         | Responsibility                                                                                                    | Depends on                                |
| -------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `core/parsers` | Pure functions that turn saved Studio responses into typed records. No I/O, no browser.                           | nothing                                   |
| `core/browser` | Finds Chrome, starts and stops the dedicated profile, attaches over CDP, checks sign-in and the active channel.   | `playwright-core`                         |
| `core/capture` | Plans a sweep as a list of small tasks, drives Studio, hands every response to a sink. Emits progress events.     | `core/browser`, `core/parsers`            |
| `storage`      | SQLite schema, migrations, ingest of parsed records and raw payloads, read queries used by export and the server. | `node:sqlite`                             |
| `cli`          | Argument parsing and terminal output. Thin: every command is a call into `core`, `storage` or `server`.           | all of the above                          |
| `server`       | HTTP API, static dashboard files, security checks, scheduler.                                                     | `core`, `storage`                         |
| `dashboard`    | A static single-page app that only talks to the server's read endpoints.                                          | built separately, shipped as static files |

The capture engine does not write to SQLite itself. It calls a `CaptureSink` interface (`onRaw`, `onRecords`, `onTaskState`), and `storage` provides the default sink. That keeps the engine usable as a library (write to JSON files, pipe to another program) and keeps tests simple.

### How later phases plug in

- **Mac app.** The app (probably Electron) starts the same `server` module in its main process on a free loopback port, loads the same static dashboard in a window, and holds the per-install token in the main process so its menus and buttons can call the capture endpoints. Nothing in `core`, `storage` or `server` may assume a terminal: no `process.exit`, no reading of `process.argv`, no printing outside the `cli` module, progress as events. The scheduler lives in `server`, so the app gets it for free and can replace it with a native login item later.
- **Autoposting.** It becomes a sibling of `core/capture` (for example `core/publish`) that reuses `core/browser` (same profile, same sign-in and channel checks) and the same task and run tables. The task table is written so a task has a `kind`; phase 1 only ever writes read-only kinds, and the capture engine refuses to run any other kind. Write actions will need their own confirmation model, which is why the token gate in the server is designed as "any endpoint that changes anything", not "the capture endpoint".
- **Official API (optional, later).** A separate module with its own tables, with a `source` column on every stored value so Studio data and API data are never mixed silently.
- **Extension (not planned, not blocked).** The parsers are pure functions over response bodies, so a browser extension could reuse them unchanged.

### Recommended stack

| Choice          | Recommendation                                                                                                                                          | Reason                                                                                                                                                                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime         | Node.js 24 LTS, minimum 24.15, ES modules                                                                                                               | Current LTS line, and the first 24.x release where the built-in SQLite module is a release candidate, not experimental.                                                                                                                                                                             |
| Language        | TypeScript, compiled with `tsc`, strict mode                                                                                                            | The Studio payloads are loosely shaped; types on the parser outputs and the storage layer catch most mistakes before a live run.                                                                                                                                                                    |
| Browser control | `playwright-core` attached with `connectOverCDP` to a Chrome the tool started itself                                                                    | This is what the existing private capture script uses and it works. `playwright-core` ships no browsers, so the install stays small. Raw CDP would mean rewriting waiting, response capture and navigation for no gain.                                                                             |
| Chrome          | The user's installed Google Chrome, started as a normal application with its own `--user-data-dir` and a loopback debugging port                        | Google sign-in tends to refuse browsers that look automated; a normally started Chrome with a manual sign-in is the approach already in use. Playwright's own launch mode adds automation flags, so the tool does not use it.                                                                       |
| SQLite          | `node:sqlite` (built in), behind a small `Db` interface                                                                                                 | No native module to compile, so `npx` works on a clean machine and the future Electron build needs no rebuild step. If its release-candidate status causes trouble, `better-sqlite3` drops in behind the same interface.                                                                            |
| Server          | Hono on `@hono/node-server`                                                                                                                             | Small, typed, no native code, easy to embed in an Electron main process. The API is about fifteen routes; a larger framework buys nothing.                                                                                                                                                          |
| Dashboard       | Next.js with static export (`output: 'export'`), built to static files and shipped in the npm package (not in git). Decided by the owner on 2026-12-03. | Same stack as the owner's other projects; no Next.js server runs at runtime, the local server serves the files, and the Mac app can load the same build. Static export cannot build pages for ids unknown at build time, so the per-video page takes the id as a query parameter (`/video?id=...`). |
| Charts          | uPlot for time series and the retention curve, plain HTML and CSS bars for breakdown tables                                                             | uPlot is small and fast on long daily series; the breakdown views are ranked lists, which read better as tables with bars than as charts.                                                                                                                                                           |
| CLI parsing     | `node:util` `parseArgs` plus a small command table                                                                                                      | No dependency, and the command set is small.                                                                                                                                                                                                                                                        |
| Validation      | Hand-written shape checks in the parsers that return a typed result or a named parse error                                                              | A schema library adds weight for little value here; what matters is a precise error naming the missing field.                                                                                                                                                                                       |
| Tests           | `node:test` with `node:assert`                                                                                                                          | Built in, fast, no configuration.                                                                                                                                                                                                                                                                   |
| Lint and format | Biome                                                                                                                                                   | One tool, one config file.                                                                                                                                                                                                                                                                          |
| Package layout  | A single npm package with a `bin` entry, `dist/` for compiled code and `dist/dashboard/` for the static build                                           | `npx <package> init` works with one download; a global install gives the same command. Internal modules are folders, not separately published packages, until someone needs them apart.                                                                                                             |

The npm package name and the command name are open (see section 11). This plan writes the command as `plaudo-yt`.

## 3. Capture design

### What the existing private capture script does **[code]**

- Attaches to a running Chrome over CDP, takes the first browser context, opens one tab per worker.
- Listens to every response whose URL contains `youtubei/v1/browse` or `youtubei/v1/yta_web/join` and keeps the bodies. All numbers come from these responses, not from the page.
- Per video, loads four insight pages (`hub_overview`, `hub_reach`, `hub_audience`, `hub_engagement`), waits a fixed time, saves the visible page text and every chart series found in the `browse` bodies. The retention curve is the chart series with a fixed English label and at least twenty points.
- Opens Advanced mode by clicking the first metric card on the engagement page, opens the time picker and chooses the lifetime entry, opens the metric picker, searches each extra metric by its English name and ticks it, clicks Apply, then opens the breakdown picker, reads every entry and clicks each in turn. Each click is one `join` request and no page load.
- For each traffic source type that has views, navigates to a drill-down URL built from query parameters (`entity_type`, `entity_id`, `ddr_dimension`, `ddr_value`, `time_period`, `explore_type`, `metric`, `granularity`, repeated `t_metrics`, `dimension`, `o_column`, `o_direction`) and reads the detail table.
- Parses a `join` response as a list of keyed results. Each result table has dimension columns and metric columns; each metric column carries its values under a key that names the unit (counts, milliseconds, percentages, ratios, earnings), an optional total, and flags for "as percentage of total" and "cumulative". Tables for the same query key are merged on their dimension values.
- Detects a signed-out session by a redirect to the Google sign-in host and stops the whole queue.
- Writes one JSON file and one retention CSV per video, and optionally every raw response.

### What moves over unchanged

- Response capture by URL pattern as the only source of numbers.
- The `join` table parser and the merge logic, moved into `core/parsers` as pure functions.
- The drill-down URL builder, generalized (see below).
- Signed-out detection that stops the run.
- The "wait until `join` responses go quiet" helper, in place of fixed sleeps wherever a `join` response is expected.
- The lessons from the private Chrome launcher: start Chrome as a normal application with a dedicated user data directory and a loopback debugging port, pass the flags that stop background throttling so a hidden window keeps working, make sure at least one page exists before attaching, refuse a port that another profile holds, and restart a window whose running Chrome version no longer matches the version installed on disk.

### What must change

| Area             | Existing behaviour **[code]**                                                                         | Phase 1 behaviour                                                                                                                                                                                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Channels         | One hard-wired debugging port, no channel check                                                       | Named profiles, each with its own Chrome user data directory and a port chosen at start. Before every run the engine reads the active channel id from Studio and refuses to continue if it is not the channel the run was planned for.                                                   |
| Video list       | Supplied by hand, or from the official API in the lighter script                                      | Read from Studio's own content list (endpoint and shape **[unverified]**), with `--video` as the manual fallback. Video titles, durations, privacy and publish times also arrive as side tables in some `join` responses **[code, seen in the saved output]** and are used to fill gaps. |
| Entity           | Video only                                                                                            | Video and channel. Channel-level explore URLs are **[unverified]**.                                                                                                                                                                                                                      |
| Period           | Lifetime only                                                                                         | Lifetime plus the presets Studio offers (last 7, 28, 90, 365 days) and custom ranges, if Studio accepts them as URL parameters **[unverified]**. Only `time_period=lifetime` is proven **[code]**.                                                                                       |
| Selection        | English labels for the period entry, metric names, breakdown names, Apply button, search placeholders | Enum-driven deep links, see the next subsection.                                                                                                                                                                                                                                         |
| Hub pages        | Page text sliced at an English marker, title read by an English regular expression                    | The `browse` response is walked as JSON. Card labels and display values are stored as text snapshots; they are formatted strings, so they are never used as numbers. The title comes from the video metadata, not the page.                                                              |
| Retention        | Identified by an English series label                                                                 | Identified by structure: the line chart whose x values are positions in the video, not timestamps, inside the retention section of the engagement response.                                                                                                                              |
| Chart series     | Regular expression over the response text                                                             | JSON walk over the chart view models.                                                                                                                                                                                                                                                    |
| Sweep state      | In memory; a crash loses the queue                                                                    | Every sweep is a run with a task per (entity, step). Task state is written to SQLite as it changes, and `capture --resume` continues from the first task that is not done.                                                                                                               |
| Output           | JSON and CSV files per video                                                                          | SQLite first; JSON and CSV through `export`.                                                                                                                                                                                                                                             |
| Pacing           | Fixed waits, optional parallel tabs                                                                   | One tab by default, a configurable delay with jitter between navigations, a cap on videos per run and per day, exponential backoff on HTTP 429 or 5xx, and a full stop on sign-out or any challenge page. Parallel tabs stay available behind a flag, capped at three.                   |
| Failure handling | A failed breakdown is added to a skipped list                                                         | Each task ends as `ok`, `empty` (Studio returned no rows), `skipped` (not offered for this entity), or `failed` with an error code. A parse failure keeps the raw payload and never drops data.                                                                                          |
| Metric coverage  | Ticks extra metrics in the picker                                                                     | Requests metrics explicitly per breakdown, see the finding below.                                                                                                                                                                                                                        |

**A finding that changes the design [code, seen in the saved output].** The existing script records about two dozen ticked metric names, but the saved `join` responses for most breakdowns contain only the handful of metrics that Studio shows as table columns for that breakdown (views, watch time, average view duration, and for some breakdowns impressions and click-through rate or a few dimension-specific metrics). Several ticked metrics do not appear in any saved response. Either the picker selection does not survive a breakdown switch, or Studio only returns visible columns. Phase 1 therefore cannot assume that "tick once, then walk the breakdowns" yields every metric for every breakdown. The capture plan must name the metrics per request and must check, per task, that the metrics asked for came back.

### Reducing dependence on English UI text

Three techniques, used in layers. The order below was changed after the milestone 0 spike.

1. **Primary path: replaying Studio's analytics query [spike].** Studio's pages are fed by the `join` endpoint, whose request body is a structured query (nodes with dimensions, metrics, restricts, orders, a date range, a page size). The engine opens one explore deep link per session, records the request the page sends, and then issues its own queries from inside the same page with the recorded headers and context. Measured: about 0.2 to 0.3 seconds per request, up to 30 nodes per request, custom date ranges, several videos or the whole channel in one query, and a full single-video pull in about 1.5 seconds. The query reads and writes enum names only, so the interface language does not matter. Rules the engine must respect: an unknown enum fails the request with a message naming it, one invalid node fails every node in the request, and metric and dimension combinations are restricted, so the catalog carries a compatibility table built by probing.
   Retention and the insight cards are not in this query. They come from the `browse` request each insight page sends, whose body is a page id and a short `params` value built from the video id; replaying it for any video works and takes about half a second per tab **[spike]**.
2. **Fallback: enum-driven deep links plus network responses.** Every Advanced mode view is addressable as an explore URL whose parameters are Studio's own enum names. If replay stops working, the engine builds one URL per (entity, period, dimension, metric set), navigates to it and parses the `join` response. This is what the existing script does for traffic source drill-downs **[code]**. It costs one page load per breakdown.
3. **Safety net: forced interface language and stable selectors.** Append `hl=en` to every Studio URL the engine opens, and where a click is still unavoidable (for example opening Advanced mode on an entity type that has no deep link) select by element and id (`yta-time-picker #picker-trigger`, `#metric-picker`, `#dimension-picker`, `ytcp-simple-metric-view-model`, all present in the existing script **[code]**), never by visible text. Whether Studio honours `hl=en` on its URLs without changing the user's saved language is **[unverified]**. If it does not, the engine reads the page language at the start of a run, records it on the run, and `doctor` warns that display-text snapshots will not be in English. Numbers are not affected either way, because they come from the responses.

The metric and dimension enum names seen so far **[code, seen in the saved output]** include metrics such as `EXTERNAL_VIEWS`, `EXTERNAL_WATCH_TIME`, `AVERAGE_WATCH_TIME`, `AVERAGE_WATCH_PERCENTAGE`, `VIDEO_THUMBNAIL_IMPRESSIONS`, `VIDEO_THUMBNAIL_IMPRESSIONS_VTR`, `UNIQUE_REACH`, `CO_VIEW_RATE`, `SUBSCRIBERS_GAINED`, `SUBSCRIBERS_LOST`, `SUBSCRIBERS_NET_CHANGE`, `SHARINGS`, `SHORTS_REMIX_VIEWS`, card and end screen click and impression metrics, and revenue metrics; and dimensions such as `DAY`, `TRAFFIC_SOURCE_TYPE`, `TRAFFIC_SOURCE_DETAIL`, `COUNTRY`, `CITY`, `VIEWER_AGE`, `VIEWER_GENDER`, `DEVICE_PLATFORM_TYPE`, `DEVICE_OS_TYPE`, `PLAYBACK_LOCATION_TYPE`, `PLAYER_APP_TYPE`, `SUBSCRIBED_TO_UPLOADER_STATE`, `SUBSCRIPTION_SOURCE_TYPE`, `LOYALTY_STATE`, `AUDIENCE_LOYALTY_SEGMENT`, `SHARING_SERVICE`, `CAPTION_LANGUAGE`, `AUDIO_TRACK_LANGUAGE`, `VIDEO_METADATA_LANGUAGE`, `IS_CROSS_LANGUAGE`, `AD_STATUS`, `EMBEDDED_PLAYER_MODE`, and card and end screen element ids and types. The enum names for engaged views, likes, dislikes, comments, new, returning, casual and regular viewers, stayed to watch and average views per viewer are not known yet **[unverified]**; milestone 0 collects them by recording the request Studio sends when each is selected once by hand.

### The capture catalog

A single data file, `src/core/capture/catalog.ts`, lists what the engine knows how to ask for: each dimension enum, the entity types it applies to, the metric enums valid with it, whether a daily series is expected, and the traffic source types that have a detail drill-down. The engine plans from the catalog, not from what a picker shows. When Studio adds a breakdown, the fix is a one-line catalog change, and `doctor --discover` (a hand-run helper) lists picker entries and link parameters that the catalog does not cover.

### Sweep presets

| Preset     | What it captures                                                                                                          | Intended use                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `quick`    | Per video: the four insight page responses, the retention curve, lifetime totals and the per-day series.                  | Daily.                                                |
| `standard` | `quick` plus traffic source types, traffic source details, geography, device, subscription status, viewer age and gender. | Weekly, and for videos published in the last 28 days. |
| `full`     | Every catalog entry.                                                                                                      | On demand, or monthly.                                |
| `channel`  | Channel-level totals and per-day series for the chosen period.                                                            | Daily, cheap.                                         |

The per-day history comes from two sources that back each other up: the per-day rows Studio returns for the `DAY` dimension, and the difference between lifetime totals of consecutive runs for metrics that have no per-day series.

### Error handling when Studio changes

- Every response body is stored before parsing. A parser error marks the task `failed` with the code `parse_error`, the field path that was missing, and the parser version. Nothing is thrown away.
- Unknown metric or dimension enums are not errors. They are stored under their own names and listed by `doctor`.
- Each parser has a version number. `plaudo-yt reparse` runs the current parsers over stored raw payloads and rebuilds the derived tables, so a fix reaches old captures.
- If more than a set share of tasks in a run fail with the same parse error, the run stops early and says so: continuing would only load Studio for nothing.
- The run records Studio's client version string when the responses expose one, so a break can be tied to a Studio release.

## 4. SQLite schema

### Principles

- One database file per install, in WAL mode, foreign keys on.
- Metric values are stored in long form (one row per value) under Studio's own enum names and in Studio's own units. No value is rescaled on the way in; the unit sits next to the metric name.
- Snapshot tables (totals, breakdown rows, retention, traffic details) are append-only and keyed by run, so "what did this look like on a given day" is always answerable.
- Per-day tables hold one current row per day and are updated in place when Studio revises a day; the earlier value stays recoverable from the raw payload of the earlier run.
- Days are stored as ISO dates. Studio sends days as eight-digit numbers and chart timestamps as epoch milliseconds **[code, seen in the saved output]**; the parser converts both.

### Tables

```sql
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE profiles (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,        -- user-chosen, e.g. "main"
  dir           TEXT NOT NULL,               -- Chrome user data directory
  created_at    TEXT NOT NULL,
  last_login_ok TEXT                         -- last time Studio loaded signed in
);

CREATE TABLE channels (
  id            TEXT PRIMARY KEY,            -- channel id as Studio reports it
  profile_id    INTEGER NOT NULL REFERENCES profiles(id),
  alias         TEXT UNIQUE,                 -- short name for the CLI
  title         TEXT,
  handle        TEXT,
  added_at      TEXT NOT NULL,
  archived_at   TEXT
);

CREATE TABLE videos (
  id            TEXT PRIMARY KEY,
  channel_id    TEXT NOT NULL REFERENCES channels(id),
  title         TEXT,
  published_at  TEXT,
  duration_s    INTEGER,
  kind          TEXT,                        -- video | short | live | unknown
  privacy       TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL
);
CREATE INDEX videos_channel ON videos(channel_id, published_at);

CREATE TABLE periods (
  id         INTEGER PRIMARY KEY,
  kind       TEXT NOT NULL,                  -- lifetime | preset | custom
  preset     TEXT,                           -- Studio's own value, e.g. "lifetime"
  start_date TEXT,
  end_date   TEXT,
  UNIQUE (kind, preset, start_date, end_date)
);

CREATE TABLE metrics (
  key        TEXT PRIMARY KEY,               -- Studio enum, plus _pct or _cum suffix when flagged
  unit       TEXT NOT NULL,                  -- counts | milliseconds | percentages | ratios | earnings | unknown
  label      TEXT,                           -- display name, filled from the catalog
  first_seen TEXT NOT NULL
);

CREATE TABLE dimensions (
  key        TEXT PRIMARY KEY,
  label      TEXT,
  first_seen TEXT NOT NULL
);

CREATE TABLE capture_runs (
  id              INTEGER PRIMARY KEY,
  channel_id      TEXT NOT NULL REFERENCES channels(id),
  trigger         TEXT NOT NULL,             -- cli | schedule | api
  preset          TEXT NOT NULL,
  scope_json      TEXT NOT NULL,             -- videos, periods, catalog entries asked for
  status          TEXT NOT NULL,             -- planned | running | done | partial | failed | cancelled | needs_login
  started_at      TEXT NOT NULL,
  finished_at     TEXT,
  tool_version    TEXT NOT NULL,
  parser_version  INTEGER NOT NULL,
  studio_version  TEXT,
  ui_language     TEXT,
  error           TEXT
);
CREATE INDEX runs_channel ON capture_runs(channel_id, started_at);

CREATE TABLE capture_tasks (
  id          INTEGER PRIMARY KEY,
  run_id      INTEGER NOT NULL REFERENCES capture_runs(id),
  kind        TEXT NOT NULL,                 -- read:hub | read:explore | read:detail | read:video_list
  entity_type TEXT NOT NULL,                 -- VIDEO | CHANNEL
  entity_id   TEXT NOT NULL,
  period_id   INTEGER REFERENCES periods(id),
  step        TEXT NOT NULL,                 -- e.g. hub:engagement, dim:COUNTRY, detail:YT_SEARCH
  status      TEXT NOT NULL,                 -- pending | running | ok | empty | skipped | failed
  attempts    INTEGER NOT NULL DEFAULT 0,
  error_code  TEXT,
  error       TEXT,
  started_at  TEXT,
  finished_at TEXT
);
CREATE INDEX tasks_run ON capture_tasks(run_id, status);

CREATE TABLE raw_payloads (
  id           INTEGER PRIMARY KEY,
  run_id       INTEGER NOT NULL REFERENCES capture_runs(id),
  task_id      INTEGER REFERENCES capture_tasks(id),
  kind         TEXT NOT NULL,                -- join | browse | list
  url_path     TEXT NOT NULL,                -- path and query, no host
  request_json BLOB,                         -- gzip, when the request was recorded
  body         BLOB NOT NULL,                -- gzip of the response body
  sha256       TEXT NOT NULL,
  bytes        INTEGER NOT NULL,
  captured_at  TEXT NOT NULL,
  parsed_with  INTEGER                       -- parser version that last read it
);
CREATE INDEX raw_task ON raw_payloads(task_id);
CREATE INDEX raw_sha ON raw_payloads(sha256);

-- Totals as Studio showed them at capture time: the "metric values over time" table.
CREATE TABLE metric_totals (
  run_id      INTEGER NOT NULL REFERENCES capture_runs(id),
  entity_type TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  period_id   INTEGER NOT NULL REFERENCES periods(id),
  metric_key  TEXT NOT NULL REFERENCES metrics(key),
  value       REAL,
  captured_at TEXT NOT NULL,
  PRIMARY KEY (run_id, entity_type, entity_id, period_id, metric_key)
) WITHOUT ROWID;
CREATE INDEX totals_entity ON metric_totals(entity_type, entity_id, metric_key, captured_at);

-- One current value per day, as Studio reports the day.
CREATE TABLE metric_daily (
  entity_type TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  day         TEXT NOT NULL,                 -- YYYY-MM-DD
  metric_key  TEXT NOT NULL REFERENCES metrics(key),
  value       REAL,
  run_id      INTEGER NOT NULL REFERENCES capture_runs(id),   -- run that last wrote it
  PRIMARY KEY (entity_type, entity_id, day, metric_key)
) WITHOUT ROWID;

-- One row per (breakdown value, metric) per capture.
CREATE TABLE breakdown_rows (
  run_id          INTEGER NOT NULL REFERENCES capture_runs(id),
  entity_type     TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  period_id       INTEGER NOT NULL REFERENCES periods(id),
  dimension_key   TEXT NOT NULL REFERENCES dimensions(key),
  dimension_value TEXT NOT NULL,
  metric_key      TEXT NOT NULL REFERENCES metrics(key),
  value           REAL,
  rank            INTEGER,                   -- row order as Studio returned it
  PRIMARY KEY (run_id, entity_type, entity_id, period_id, dimension_key, dimension_value, metric_key)
) WITHOUT ROWID;
CREATE INDEX breakdown_entity ON breakdown_rows(entity_type, entity_id, dimension_key, run_id);

-- Per-day series of a breakdown, where Studio returns one.
CREATE TABLE breakdown_daily (
  entity_type     TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  dimension_key   TEXT NOT NULL REFERENCES dimensions(key),
  dimension_value TEXT NOT NULL,
  day             TEXT NOT NULL,
  metric_key      TEXT NOT NULL REFERENCES metrics(key),
  value           REAL,
  run_id          INTEGER NOT NULL REFERENCES capture_runs(id),
  PRIMARY KEY (entity_type, entity_id, dimension_key, dimension_value, day, metric_key)
) WITHOUT ROWID;

CREATE TABLE retention_points (
  run_id       INTEGER NOT NULL REFERENCES capture_runs(id),
  video_id     TEXT NOT NULL REFERENCES videos(id),
  idx          INTEGER NOT NULL,             -- position of the point in the curve
  position     REAL NOT NULL,                -- x value as Studio gives it
  pct_watching REAL NOT NULL,                -- y value as Studio gives it
  PRIMARY KEY (run_id, video_id, idx)
) WITHOUT ROWID;

CREATE TABLE traffic_source_details (
  run_id       INTEGER NOT NULL REFERENCES capture_runs(id),
  video_id     TEXT NOT NULL REFERENCES videos(id),
  period_id    INTEGER NOT NULL REFERENCES periods(id),
  source_type  TEXT NOT NULL,                -- Studio enum, e.g. YT_SEARCH
  detail       TEXT NOT NULL,                -- search term, video id, URL, playlist id ...
  detail_kind  TEXT NOT NULL,                -- search_term | video | channel | playlist | url | other
  detail_label TEXT,                         -- title of the referring video, channel or playlist when Studio sends it
  metric_key   TEXT NOT NULL REFERENCES metrics(key),
  value        REAL,
  rank         INTEGER,
  PRIMARY KEY (run_id, video_id, period_id, source_type, detail, metric_key)
) WITHOUT ROWID;
CREATE INDEX details_video ON traffic_source_details(video_id, source_type, run_id);

-- Display-text snapshots of the insight pages. Formatted strings, never used as numbers.
CREATE TABLE hub_cards (
  run_id      INTEGER NOT NULL REFERENCES capture_runs(id),
  entity_type TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  page        TEXT NOT NULL,                 -- overview | reach | audience | engagement
  position    INTEGER NOT NULL,
  label       TEXT,
  value_text  TEXT,
  PRIMARY KEY (run_id, entity_type, entity_id, page, position)
) WITHOUT ROWID;

CREATE TABLE hub_series (
  run_id      INTEGER NOT NULL REFERENCES capture_runs(id),
  entity_type TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  page        TEXT NOT NULL,
  series      TEXT NOT NULL,
  idx         INTEGER NOT NULL,
  x           REAL NOT NULL,
  y           REAL,
  PRIMARY KEY (run_id, entity_type, entity_id, page, series, idx)
) WITHOUT ROWID;

CREATE TABLE schedules (
  id         INTEGER PRIMARY KEY,
  channel_id TEXT NOT NULL REFERENCES channels(id),
  preset     TEXT NOT NULL,
  rule_json  TEXT NOT NULL,                  -- time of day, weekdays, video selection
  enabled    INTEGER NOT NULL DEFAULT 0,
  last_run_id INTEGER REFERENCES capture_runs(id)
);
```

Shape notes taken from the saved output **[code, seen in the saved output]**: the retention curve arrives as a list of about a hundred (x, y) pairs; whether x is seconds or a share of the video length is not settled by the code, so `position` stores Studio's value as given and `videos.duration_s` allows conversion either way. Traffic source detail responses carry side tables with the titles, lengths and publish times of referring videos, and channel and playlist names; the existing script ignores them, and phase 1 uses them for `detail_label` and to fill `videos`.

### Raw payloads

- Every `join` and `browse` response used by a task is stored gzip-compressed in `raw_payloads`, with a hash so identical bodies are stored once and referenced.
- Raw payloads are what makes `reparse` possible and are the bulk of the database. A setting (`raw.keep`: `all`, `days:N`, or `latest-per-task`) controls pruning; the default is `all`. `plaudo-yt db prune-raw` applies it.
- Raw payloads contain private channel data and tracking parameters. They never leave the machine, `export` leaves them out unless asked with `--raw`, and the bug report template tells people not to attach them without running the scrubber first.

### Migrations

- Numbered SQL files in `src/storage/migrations/` (`0001_init.sql`, `0002_...sql`), applied in order inside a transaction when the database is opened. The applied number is kept in `PRAGMA user_version`.
- Forward only. Before applying a migration to a non-empty database, the file is copied to `db.sqlite.bak-<version>`.
- A newer database opened by an older tool is refused with a clear message.
- Because derived tables can be rebuilt from raw payloads, a migration that changes a derived table may drop it and run `reparse` in place of a data rewrite.

## 5. CLI

Global flags on every command: `--home <dir>` (data directory, default the platform's application data folder under `plaudo-youtube`, or the `PLAUDO_HOME` environment variable), `--profile <name>` (default `main`), `--json` (machine-readable output), `--verbose`.

| Command           | Purpose                                                                                                                                                        | Flags                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `init`            | Create the data directory, the config file, the per-install token and the database. Prints the Terms-of-Service notice and asks for a typed confirmation once. | `--chrome <path>`, `--yes` (skip the prompt, for scripts that already showed the notice)                                                                                                                                                                                                                                                                                                               |
| `login`           | Start the dedicated Chrome window on Studio and wait until a signed-in Studio page is seen, then record the profile and the channel. The tool types nothing.   | `--timeout <minutes>`, `--keep-open`                                                                                                                                                                                                                                                                                                                                                                   |
| `channels list`   | Show known channels with alias, profile and last capture.                                                                                                      |                                                                                                                                                                                                                                                                                                                                                                                                        |
| `channels add`    | Register the channel that is active in the profile's Studio right now, with an alias.                                                                          | `--alias <name>`                                                                                                                                                                                                                                                                                                                                                                                       |
| `channels remove` | Archive a channel. History stays.                                                                                                                              | `--purge` (delete its data after a typed confirmation)                                                                                                                                                                                                                                                                                                                                                 |
| `videos`          | List the channel's videos as Studio reports them and refresh the `videos` table.                                                                               | `--channel <alias>`, `--since <date>`, `--kind video,short,live`                                                                                                                                                                                                                                                                                                                                       |
| `capture`         | Run a sweep.                                                                                                                                                   | `--channel <alias>`, `--preset quick,standard,full,channel`, `--video <id,id>`, `--since <date>` (videos published since), `--latest <n>`, `--period lifetime,7d,28d,90d,365d,<start>..<end>`, `--max-videos <n>`, `--delay <seconds>`, `--tabs <n>`, `--resume [run-id]`, `--dry-run` (print the task plan and exit), `--keep-open`, `--via-server` (ask a running `serve` to do it, using the token) |
| `runs`            | List runs, or show one run's tasks and errors.                                                                                                                 | `--channel <alias>`, `--run <id>`, `--failed`                                                                                                                                                                                                                                                                                                                                                          |
| `serve`           | Start the local server, the dashboard and the scheduler.                                                                                                       | `--port <n>` (default 4319), `--open` (open the dashboard in the default browser), `--no-scheduler`                                                                                                                                                                                                                                                                                                    |
| `schedule`        | Show, set or disable recurring sweeps.                                                                                                                         | `--channel <alias>`, `--preset <name>`, `--at <HH:MM>`, `--days mon,tue,...`, `--enable`, `--disable`                                                                                                                                                                                                                                                                                                  |
| `export`          | Write data out of the database.                                                                                                                                | `--channel <alias>`, `--video <id>`, `--format json,csv,ndjson`, `--tables <list>`, `--run latest,<id>,all`, `--out <dir>`, `--raw`                                                                                                                                                                                                                                                                    |
| `reparse`         | Run the current parsers over stored raw payloads.                                                                                                              | `--run <id>`, `--since <date>`, `--all`                                                                                                                                                                                                                                                                                                                                                                |
| `db`              | Database helpers: `db path`, `db migrate`, `db prune-raw`, `db vacuum`.                                                                                        |                                                                                                                                                                                                                                                                                                                                                                                                        |
| `token`           | `token show` prints the per-install token, `token rotate` replaces it.                                                                                         |                                                                                                                                                                                                                                                                                                                                                                                                        |
| `doctor`          | Check the install and say what is wrong.                                                                                                                       | `--live` (also open Studio and run the selector and response checks), `--discover` (list picker entries and link parameters the catalog does not know)                                                                                                                                                                                                                                                 |

`doctor` checks, in order: Node version, Chrome found and its version, the profile directory exists and is not open in another Chrome, the debugging port is bound to loopback only, the database opens and is on the current schema, the token file exists with owner-only permissions, and with `--live`: Studio loads signed in, the active channel matches, the interface language, one known deep link returns a `join` response that the parser accepts.

Example invocations:

```sh
# first run
npx plaudo-yt init
npx plaudo-yt login
npx plaudo-yt channels add --alias main

# see what a sweep would do, then do it
plaudo-yt capture --channel main --preset standard --latest 10 --dry-run
plaudo-yt capture --channel main --preset standard --latest 10

# one video, everything Studio has
plaudo-yt capture --channel main --preset full --video VIDEO_ID

# channel totals for the last 28 days
plaudo-yt capture --channel main --preset channel --period 28d

# continue a sweep that was interrupted
plaudo-yt capture --resume

# dashboard and scheduler
plaudo-yt schedule --channel main --preset quick --at 06:30 --enable
plaudo-yt serve --open

# data out
plaudo-yt export --channel main --format csv --tables metric_daily,traffic_source_details --out ./export
plaudo-yt export --video VIDEO_ID --format json --run latest

# health
plaudo-yt doctor --live
```

Exit codes: 0 success, 1 run finished with failed tasks, 2 usage error, 3 signed out or wrong channel, 4 Chrome not found or not startable, 5 database error.

## 6. Local server

### Endpoints

All responses are JSON except the dashboard files. All paths are under one origin, `http://127.0.0.1:<port>`.

| Method and path                                        | Purpose                                                                  | Token |
| ------------------------------------------------------ | ------------------------------------------------------------------------ | ----- |
| `GET /` and `GET /assets/*`                            | Dashboard static files.                                                  | no    |
| `GET /api/health`                                      | Tool version, schema version, scheduler state, whether a run is active.  | no    |
| `GET /api/channels`                                    | Channels with last capture time and sign-in state.                       | no    |
| `GET /api/channels/:id/overview?from&to`               | Channel overview view.                                                   | no    |
| `GET /api/channels/:id/daily?metrics&from&to`          | Per-day series for the channel.                                          | no    |
| `GET /api/channels/:id/videos?sort&kind&limit&offset`  | Video table with latest totals.                                          | no    |
| `GET /api/videos/:id`                                  | Video metadata, latest totals, list of captures.                         | no    |
| `GET /api/videos/:id/daily?metrics&from&to`            | Per-day series for the video.                                            | no    |
| `GET /api/videos/:id/retention?run`                    | Retention curve of one capture, plus the list of captures that have one. | no    |
| `GET /api/videos/:id/traffic?run&period`               | Traffic source types and details.                                        | no    |
| `GET /api/videos/:id/breakdowns/:dimension?run&period` | One breakdown table.                                                     | no    |
| `GET /api/runs?channel&limit` and `GET /api/runs/:id`  | Run history and task detail.                                             | no    |
| `GET /api/events`                                      | Server-sent events: run progress, scheduler ticks.                       | no    |
| `POST /api/captures`                                   | Start a capture (same options as the CLI). Returns the run id.           | yes   |
| `POST /api/runs/:id/cancel`                            | Cancel a running capture.                                                | yes   |
| `GET /api/schedules`                                   | Current schedules.                                                       | no    |
| `PUT /api/schedules/:id`                               | Change a schedule.                                                       | yes   |
| `POST /api/browser/open` and `POST /api/browser/close` | Open or close the dedicated Chrome window.                               | yes   |

### Security model

- **Bind address.** The server listens on `127.0.0.1` only. There is no flag to bind elsewhere in phase 1. A request to expose it on a network is answered in the docs with "use an SSH tunnel".
- **Host header.** Every request must carry a `Host` of exactly `127.0.0.1:<port>` or `localhost:<port>`. Anything else gets 403. This is what stops DNS rebinding: a web page that points its own hostname at loopback still sends its own hostname.
- **Origin header.** A request with an `Origin` header that is not the server's own origin gets 403, on every method. Requests that change anything must also send `Content-Type: application/json`, so a cross-site form post cannot reach them.
- **No CORS.** The server never sends `Access-Control-Allow-*` headers and answers every `OPTIONS` request with 403. Another origin cannot read any response.
- **Token.** `init` writes 32 random bytes, base64url encoded, to `<home>/token` with owner-only file permissions. Every endpoint marked "yes" above requires `Authorization: Bearer <token>`, compared in constant time. The token is never placed in a URL, never written into the served HTML and never logged. The CLI reads the file directly; the Mac app will do the same. `token rotate` replaces it.
- **Dashboard is read-only.** The dashboard never holds the token in phase 1, so nothing in the browser can start a capture. That is the reason version 1 has no "capture now" button.
- **Response headers.** `Content-Security-Policy: default-src 'self'; img-src 'self' data:; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on API responses. The dashboard loads nothing from another host: no fonts, no analytics, no video thumbnails.
- **Chrome debugging port.** It is a second local server and a far more sensitive one, because whoever reaches it controls the signed-in Google session. The tool starts Chrome with the port on loopback, picks a free port per start, writes it to a state file with owner-only permissions, never accepts a remote CDP address from configuration, and closes the window when a run ends unless `--keep-open` was given. `doctor` fails if the port answers on a non-loopback address.
- **What the model does not cover.** Another program running as the same user can read the token file, the database and the Chrome profile. That is outside what a local tool can defend, and SECURITY.md says so.

### Scheduler

- Off by default. Turning it on is an explicit `schedule --enable`, and the Terms-of-Service notice explains why unattended sweeps carry more exposure than hand-started ones.
- Runs only while `serve` is running. It checks the wall clock once a minute, not with long timers, so a laptop that slept does not fire late timers in a burst.
- One run at a time for the whole install. The CLI and the server share a lock file in the data directory; a second capture waits or is refused with a clear message.
- Missed runs are not replayed one by one. On start and on wake, if a schedule's last successful run is older than its interval, it runs once.
- Each start gets a random delay of a few minutes, so runs do not land on the same second every day.
- Default video selection for a scheduled `quick` sweep: every video published in the last 28 days, plus a rotating slice of older videos so each is visited about once a month, under the per-run cap.
- If Studio is signed out, the run ends as `needs_login`, the schedule pauses itself, and the dashboard shows a banner telling the user to run `login`. The scheduler never retries a sign-in.
- Repeated failures back off: after three failed runs in a row a schedule pauses itself and says why.

## 7. Dashboard

A static single-page app, five views, no forms that change anything. A header holds the channel switcher, the last capture time, and the sign-in or scheduler banner when there is one. Every number on screen can be traced to a capture: hovering a value shows the run and its time. Where a metric was not captured, the view says "not captured" and never shows zero.

In the queries below, `:latest_run` means the newest run for the entity that has rows in the table being read.

### 7.1 Channel overview

Shows: headline totals for the chosen date range (views, watch time, subscribers gained and lost, impressions, click-through rate) with the change against the previous range of the same length; one per-day chart with a metric selector; a table of videos sorted by views in the range; the newest uploads with their first days side by side.

Needs: `metric_daily` for the channel entity, `metric_daily` per video, `videos`.

```sql
-- headline totals for the range (additive metrics)
SELECT metric_key, SUM(value) AS total
FROM metric_daily
WHERE entity_type = 'CHANNEL' AND entity_id = :channel
  AND day BETWEEN :from AND :to
  AND metric_key IN ('EXTERNAL_VIEWS', 'EXTERNAL_WATCH_TIME', 'SUBSCRIBERS_GAINED', 'SUBSCRIBERS_LOST', 'VIDEO_THUMBNAIL_IMPRESSIONS')
GROUP BY metric_key;

-- top videos in the range
SELECT v.id, v.title, v.published_at, SUM(d.value) AS views
FROM metric_daily d JOIN videos v ON v.id = d.entity_id
WHERE d.entity_type = 'VIDEO' AND v.channel_id = :channel
  AND d.metric_key = 'EXTERNAL_VIEWS' AND d.day BETWEEN :from AND :to
GROUP BY v.id ORDER BY views DESC LIMIT 50;
```

Rates such as click-through rate and average view duration are not summed. The view takes them from the channel-level totals of the capture whose period matches the range, or recomputes them from their parts when both parts are stored per day (for example watch time divided by views). If channel-level capture turns out not to be possible (see section 11), the channel rows are replaced by sums over videos, and the view labels them as sums.

### 7.2 Per-video page

Shows: title, publish date, length and kind; lifetime totals from the latest capture with the change since the previous capture; a per-day chart; the breakdown tables that were captured (geography, device, subscription status, age, gender and the rest) as ranked tables with bars; links to the retention and traffic views; the list of captures for this video with their status.

```sql
-- latest totals, and the capture before it
SELECT t.metric_key, m.unit, t.value, t.captured_at, t.run_id
FROM metric_totals t JOIN metrics m ON m.key = t.metric_key
WHERE t.entity_type = 'VIDEO' AND t.entity_id = :video AND t.period_id = :lifetime
  AND t.run_id IN (
    SELECT run_id FROM metric_totals
    WHERE entity_type = 'VIDEO' AND entity_id = :video AND period_id = :lifetime
    GROUP BY run_id ORDER BY MAX(captured_at) DESC LIMIT 2);

-- one breakdown table from the latest capture that has it
SELECT dimension_value, metric_key, value, rank
FROM breakdown_rows
WHERE entity_type = 'VIDEO' AND entity_id = :video AND dimension_key = :dimension
  AND period_id = :lifetime AND run_id = :latest_run
ORDER BY rank;
```

### 7.3 Retention curve

Shows: the curve of the latest capture; a selector to overlay earlier captures of the same video, or the curves of up to four other videos of the channel; markers at 30 seconds and at the half-way point with the share still watching; the average view duration and average percentage viewed next to the chart.

```sql
SELECT r.run_id, c.started_at, r.idx, r.position, r.pct_watching
FROM retention_points r JOIN capture_runs c ON c.id = r.run_id
WHERE r.video_id = :video AND r.run_id IN (:runs)
ORDER BY r.run_id, r.idx;
```

The marker values are interpolated in the dashboard from the two nearest points. Videos of different lengths are compared on a shared 0 to 100 percent axis by default, with a switch to seconds.

### 7.4 Traffic sources, search terms and click-through rate

Shows: a table of traffic source types with views, watch time, average view duration, impressions and click-through rate; clicking a type opens its details (search terms for search, referring videos for suggested, sites for external, and so on) with the same columns per row; a per-day chart of views by source type; a text filter over search terms; and a "new since the previous capture" marker on detail rows.

```sql
-- source types, latest capture
SELECT dimension_value AS source_type, metric_key, value
FROM breakdown_rows
WHERE entity_type = 'VIDEO' AND entity_id = :video
  AND dimension_key = 'TRAFFIC_SOURCE_TYPE' AND period_id = :lifetime AND run_id = :latest_run;

-- details of one source type, one row per detail with metrics side by side
SELECT detail, detail_kind, detail_label,
  MAX(CASE WHEN metric_key = 'EXTERNAL_VIEWS' THEN value END) AS views,
  MAX(CASE WHEN metric_key = 'EXTERNAL_WATCH_TIME' THEN value END) AS watch_time,
  MAX(CASE WHEN metric_key = 'AVERAGE_WATCH_TIME' THEN value END) AS avg_view_duration,
  MAX(CASE WHEN metric_key = 'VIDEO_THUMBNAIL_IMPRESSIONS' THEN value END) AS impressions,
  MAX(CASE WHEN metric_key = 'VIDEO_THUMBNAIL_IMPRESSIONS_VTR' THEN value END) AS ctr
FROM traffic_source_details
WHERE video_id = :video AND source_type = :source AND period_id = :lifetime AND run_id = :latest_run
GROUP BY detail ORDER BY views DESC;

-- per-day views by source type
SELECT day, dimension_value AS source_type, value
FROM breakdown_daily
WHERE entity_type = 'VIDEO' AND entity_id = :video
  AND dimension_key = 'TRAFFIC_SOURCE_TYPE' AND metric_key = 'EXTERNAL_VIEWS'
ORDER BY day;
```

A channel-wide search term table (the same detail summed over videos, latest capture per video) sits on this view as a second tab. It is labelled as a sum of per-video tables, because Studio limits each table to its top rows.

### 7.5 Daily history

Shows: a per-day table and chart for one entity (channel or video) and a chosen set of metrics; a second mode that plots lifetime totals capture by capture, for metrics that have no per-day series; a capture log underneath (run, time, preset, status, failed tasks) so gaps in the history are explained; a CSV download of exactly what is on screen (served by the same read endpoint with `format=csv`).

```sql
-- per-day values
SELECT day, metric_key, value
FROM metric_daily
WHERE entity_type = :type AND entity_id = :id
  AND metric_key IN (:metrics) AND day BETWEEN :from AND :to
ORDER BY day;

-- totals capture by capture, with the difference to the previous capture
SELECT captured_at, metric_key, value,
  value - LAG(value) OVER (PARTITION BY metric_key ORDER BY captured_at) AS delta
FROM metric_totals
WHERE entity_type = :type AND entity_id = :id AND period_id = :lifetime
  AND metric_key IN (:metrics)
ORDER BY captured_at;

-- capture log
SELECT r.id, r.started_at, r.preset, r.status,
  SUM(t.status = 'failed') AS failed_tasks, COUNT(t.id) AS tasks
FROM capture_runs r LEFT JOIN capture_tasks t ON t.run_id = r.id
WHERE r.channel_id = :channel
GROUP BY r.id ORDER BY r.started_at DESC LIMIT 100;
```

## 8. Testing

### Fixtures from recorded payloads

- Fixtures are real Studio responses with every private value replaced. They live in `test/fixtures/<scenario>/` as plain JSON, one file per response, with a small `manifest.json` that says which task produced which file.
- A scrubber script (`scripts/scrub-fixture.ts`) is the only way a fixture enters the repository. It replaces video, channel, playlist, card and end screen ids with stable fake ids of the same length; titles, handles, search terms, URLs and city names with numbered placeholders; every metric value with a deterministic fake of the same type and rough size, keeping zeros, missing values and the relation "parts add up to the total" where the parser depends on it; day values with a fixed fake date range; and it deletes tracking parameters, response ids, thumbnails and anything under a response context block.
- A test (`test/fixtures-are-clean.test.ts`) fails the build if any fixture contains a string that looks like a real video or channel id pattern outside the fake id list, an `ytimg` or `googleusercontent` URL, or a tracking parameter key.
- Fixture scenarios to cover: a normal long video, a short, a video with no data yet, a video with revenue columns, a breakdown with no rows, a table that Studio splits over several results (to exercise the merge), each traffic source detail type, the four insight pages, the retention chart, the video list, a signed-out redirect, and one deliberately malformed response per parser.

### Parser unit tests

- Each parser is tested on fixtures against a checked-in expected output (`expected.json` next to the fixture). A parser change that alters output shows as a diff in review.
- Property checks on every fixture: row counts match across columns, every metric has a unit, no value is silently coerced from a missing value to zero, day conversion round-trips.
- Error tests: each malformed fixture must produce the named parse error with the right field path, never an exception from deep inside.

### Storage, server and CLI tests

- Storage: ingest a parsed fixture into a temporary database, read it back through the query functions the dashboard uses, and compare. Migration tests open a database at each older schema version and migrate it forward. `reparse` on an ingested fixture must be idempotent.
- Capture engine: a fake driver that serves fixture responses in place of a browser, so planning, task state, resume after a simulated crash, pacing and the stop conditions are tested with no Chrome.
- Server: requests with a wrong `Host`, a foreign `Origin`, an `OPTIONS` preflight, a missing or wrong token and a wrong content type must all be refused; read endpoints must work without a token; no response may carry a CORS header.
- CLI: argument parsing and exit codes, using the fake driver.
- All of the above run in CI on every pull request, with no network access.

### Live smoke test, run by hand only

- `npm run smoke -- --channel <alias> --video <id>` runs against a real signed-in profile on the maintainer's machine. It is never run in CI and never by a scheduler.
- It runs `doctor --live`, then a `standard` capture of one video and a `channel` capture, and checks: the signed-in and channel checks pass, every planned task ends `ok`, `empty` or `skipped`, every metric asked for came back for at least one breakdown, the retention curve has a plausible number of points, and the parsed totals agree with the display-text snapshot of the same page within rounding.
- It prints a summary with no private values (counts and statuses only), so the output can be pasted into an issue.
- It is the release gate: no release is tagged unless the smoke test passed on that commit. It is also the canary: the maintainer runs it weekly and after any report of breakage.
- A helper, `npm run record-fixture`, saves the raw payloads of a smoke run and passes them through the scrubber, which is how fixtures are refreshed after Studio changes.

## 9. Repository layout and housekeeping

```text
youtube-advanced-suite/
  README.md
  LICENSE
  CONTRIBUTING.md
  SECURITY.md
  CODE_OF_CONDUCT.md
  CHANGELOG.md
  TERMS-NOTICE.md
  package.json
  tsconfig.json
  biome.json
  .gitignore
  .npmignore
  .github/
    workflows/
      ci.yml                     lint, typecheck, tests, dashboard build, fixture cleanliness
      release.yml                tag to npm publish, with provenance
    ISSUE_TEMPLATE/
      bug_report.yml
      studio_change.yml          "Studio changed and capture broke"
      feature_request.yml
      config.yml                 links to SECURITY.md and discussions
    PULL_REQUEST_TEMPLATE.md
    dependabot.yml
  docs/
    phase-1-plan.md
    architecture.md
    schema.md                    tables, columns, units
    catalog.md                   dimensions and metrics the tool can ask for
    security.md                  the server and Chrome port model in full
    troubleshooting.md
  src/
    core/
      parsers/
        join.ts                  result tables, merge
        browse.ts                insight cards, chart series, retention
        video-list.ts
        errors.ts
        index.ts
      browser/
        chrome.ts                find, start, stop, version check
        attach.ts                CDP attach, page handling
        session.ts               signed-in check, active channel, interface language
      capture/
        catalog.ts
        plan.ts                  presets to task lists
        engine.ts                task loop, pacing, stop conditions, events
        urls.ts                  deep-link builder
        sink.ts                  CaptureSink interface
    storage/
      db.ts                      Db interface over node:sqlite
      migrations/
        0001_init.sql
      ingest.ts
      queries.ts
      export.ts
    server/
      app.ts                     routes
      security.ts                host, origin, token checks
      scheduler.ts
      events.ts
    cli/
      main.ts
      commands/
    index.ts                     library entry point
  dashboard/
    index.html
    next.config.ts
    src/
      views/
        ChannelOverview.tsx
        Video.tsx
        Retention.tsx
        Traffic.tsx
        DailyHistory.tsx
      components/
      api.ts
  scripts/
    scrub-fixture.ts
    record-fixture.ts
    smoke.ts
  test/
    fixtures/
    parsers/
    storage/
    capture/
    server/
    cli/
```

### Housekeeping files

- **README.md.** What it is, the disclaimer already present, a three-command quick start, a screenshot of the dashboard made from fixture data, what is captured, where data lives, how to delete everything, links to the notice and the security page.
- **TERMS-NOTICE.md.** A plain statement, shown by `init` and linked from the README: the tool is unofficial and not affiliated with YouTube or Google; it automates the user's own signed-in browser session; YouTube's Terms of Service restrict access "using any automated means" without prior written permission **[reports]**, and that restriction applies to the person whose channel it is; the authors found no published case of enforcement against tools that read a creator's own Studio analytics, which is not the same as permission **[reports]**; the choices made to keep exposure low (own session only, read-only, local-only, hand-started by default, paced, scheduler opt-in); the user decides and carries the risk; nothing here is legal advice. It also says that the project holds no YouTube API credentials and does not combine this tool with any.
- **CONTRIBUTING.md.** Setup, how to run tests, the fixture rule (only through the scrubber, never a raw payload in a commit, an issue or a pull request), how to add a catalog entry, how to fix a parser after a Studio change, commit and review expectations, and the scope rule: contributions that add hosted services, credential handling, telemetry or data about other people's channels are declined.
- **SECURITY.md.** How to report privately (GitHub private vulnerability reporting), what counts as a vulnerability here (anything that lets a web page or another machine read data, start a capture or reach the Chrome port), what is out of scope (another program running as the same user), supported versions, expected response time.
- **CODE_OF_CONDUCT.md.** Contributor Covenant.
- **Issue templates.** The bug report asks for tool version, Node version, Chrome version, operating system, interface language, the output of `doctor --json`, and warns in bold not to paste raw payloads, channel names or video ids. The Studio change template asks for the failing task step, the parse error code and field path, and the date it started. The feature template asks which Studio view the data is on.
- **CHANGELOG.md.** Kept by hand, one entry per release, with a "Studio compatibility" line naming the date of the last passing smoke test.
- **Release hygiene.** npm publish from CI with provenance, two-factor on the npm account, a lockfile in the repository, Dependabot for dependencies, no install scripts in the package.

## 10. Milestones

Sizes are working days for one developer who knows the existing private capture script. Each milestone ends with a check that can be run and shown.

| #   | Milestone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Done when                                                                                                                                                                                                                         | Days |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 0   | **Spike: settle the unverified points against a live profile. Partly done [spike]: request shape, replay, batching, custom ranges, channel-wide queries, the enum names and direct HTTP are settled; retention (through replay of the insight page `browse` request), Shorts against long videos, the compatibility table, page size and a tool-made sign-in header are settled too. Remaining: paging past the first page, the period needed by the unique and new viewer metrics, live and private videos, cookie rotation, `hl=en` and the channel switcher.** Record request bodies, try deep links for every dimension, try channel-level URLs, list period values, find the video list response, collect the missing metric enums, test `hl=en`, test in-page replay. | A short findings note is added to `docs/`, each **[unverified]** mark in this plan is resolved to yes, no or a workaround, and sections 3 and 4 are amended where the answer changes them.                                        | 3    |
| 1   | **Scaffold and parsers.** Repository tooling, CI, the scrubber, first fixtures, `join` and `browse` parsers, retention and chart extraction.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `npm test` passes offline on at least eight fixture scenarios; the fixture cleanliness test is in CI; the parsers reproduce the existing script's output on the same payloads.                                                    | 4    |
| 2   | **Browser manager.** Find and start Chrome with a dedicated profile, attach, signed-in check, channel detection, `init`, `login`, `doctor`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | On a clean machine: `init`, `login`, a manual sign-in, and `doctor --live` reports the signed-in channel. Closing Chrome by hand and running `doctor` again gives a clear message.                                                | 3    |
| 3   | **Storage.** Schema, migrations, ingest, read queries, `reparse`, `db` helpers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | A fixture run ingests into a temporary database and reads back equal; a migration test passes; `reparse` is idempotent.                                                                                                           | 3    |
| 4   | **Capture engine, video level.** Catalog, presets, deep-link plan, task loop, pacing, stop conditions, resume, the `capture` and `runs` commands.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `capture --preset standard --video <id>` fills every table for one real video; killing the process mid-run and running `capture --resume` finishes without repeating done tasks; the fake-driver tests cover resume and sign-out. | 5    |
| 5   | **Video list, channel level and periods.** `videos`, `--latest`, `--since`, the `channel` preset, period handling as far as milestone 0 allows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `capture --preset quick --latest 10` runs with no ids typed; a second run a day later adds rows to `metric_daily` and `metric_totals` without duplicates.                                                                         | 3    |
| 6   | **Export, docs, first release.** `export` in three formats, README quick start, the notice, SECURITY, CONTRIBUTING, templates, npm packaging.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `npx <package>@0.1.0 init` works on a machine that has never seen the repository; the hand-run smoke test passes on the release commit.                                                                                           | 3    |
| 7   | **Server and scheduler.** Read endpoints, the security checks, the token-gated endpoints, events, scheduler, `serve`, `schedule`, `--via-server`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | The server security tests pass; a scheduled `quick` sweep fires on time, survives a sleep and wake without a burst, and pauses itself when signed out.                                                                            | 4    |
| 8   | **Dashboard.** The five views, the channel switcher, banners, empty and "not captured" states, CSV download.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | All five views render from a database built from fixtures (this is also the README screenshot) and from a real database; no request leaves `127.0.0.1` (checked in the browser's network panel).                                  | 6    |
| 9   | **Hardening and second release.** Error messages, `doctor --discover`, raw payload pruning, troubleshooting guide, a pass over accessibility and small screens in the dashboard.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | A person who has not seen the project installs it from the README alone and reaches a filled dashboard; the smoke test passes; version 0.2.0 is tagged.                                                                           | 3    |

Total: about 37 working days as first estimated. The spike result should shorten milestones 4 and 5, because query planning replaces page driving; the sizes have not been re-estimated yet.

### What ships first

- **Version 0.1.0 (after milestone 6, about 24 days): the CLI release.** `init`, `login`, `channels`, `videos`, `capture` with presets and resume, `runs`, `export`, `reparse`, `doctor`, the SQLite history, the fixture-backed test suite, the notice and the housekeeping files. No server, no dashboard. This is useful on its own to the people most likely to try it first: operators of several channels and people who want Studio numbers in a file they can query.
- **Version 0.2.0 (after milestone 9, about 13 days later): the dashboard release.** `serve`, the scheduler and the five views.

Both releases are tagged only after the hand-run smoke test passes. Publishing the repository and the npm package is the owner's decision at each point.

## 11. Risks and open questions

### Risks

| Risk                                                                                                                                                                                                                               | Mark                                                                              | What the plan does about it                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Studio's internal responses and page markup change without notice; the capture breaks.                                                                                                                                             | [reports]                                                                         | Raw payloads are always kept, parsers are versioned, `reparse` repairs history, the Studio change issue template and the weekly hand-run smoke test catch breaks early, and a fix ships as a normal npm release. |
| YouTube's Terms of Service restrict automated access; the user, not the project, carries the exposure.                                                                                                                             | [reports]                                                                         | TERMS-NOTICE.md shown at `init`, read-only, own session only, hand-started by default, scheduler opt-in, pacing and caps.                                                                                        |
| The capture depends on English interface text in several places: the period entry, metric names, breakdown names, the Apply button, two search placeholders, the title pattern, the retention series label and a page text marker. | [code]                                                                            | Enum-driven deep links as the primary path, structural identification of the retention chart, `hl=en` as a safety net.                                                                                           |
| Ticked metrics do not reach the saved responses: most breakdowns come back with only their default table columns.                                                                                                                  | [code, seen in the saved output]                                                  | Metrics are requested explicitly per node and each task checks that what it asked for came back. The missing metrics exist under other enum names and are queryable **[spike]**.                                 |
| An open Chrome debugging port gives full control of the signed-in Google account.                                                                                                                                                  | [reports]                                                                         | Loopback only, a fresh port per start, an owner-only state file, the window closed after each run, a `doctor` check.                                                                                             |
| A Chrome profile opened with a different Chrome build can lose its sign-in; a Chrome that auto-updated on disk keeps running the old build until restarted.                                                                        | [code] for the version check, observed in the private setup for the sign-in loss  | Always the same Chrome binary per profile (path stored in config), a version comparison before each run, a restart when they differ.                                                                             |
| Google may ask for sign-in again or show a challenge in an automated profile.                                                                                                                                                      | [unverified]                                                                      | The engine stops on any redirect away from Studio, marks the run `needs_login`, and never retries a sign-in.                                                                                                     |
| `node:sqlite` is a release candidate, not marked stable.                                                                                                                                                                           | checked in the Node.js documentation while writing this plan                      | All access goes through a small `Db` interface, so `better-sqlite3` can replace it without touching callers.                                                                                                     |
| Deep links cost one page load per breakdown, so a full sweep of a large channel is slow.                                                                                                                                           | Resolved **[spike]**                                                              | Request replay is the primary path; deep links are the fallback only.                                                                                                                                            |
| The replayed query is an undocumented internal interface: its body shape, limits and combination rules can change without notice.                                                                                                  | [spike]                                                                           | Raw payloads kept, the compatibility table is rebuilt by `doctor --discover`, a failed batch is retried node by node, deep links remain as the fallback.                                                         |
| Rate limits or soft blocks from many Studio requests.                                                                                                                                                                              | [unverified]                                                                      | Conservative defaults (one tab, jittered delays, caps per run and per day), backoff, stop on repeated errors. No threshold is known.                                                                             |
| Private data leaking through fixtures, issues or logs.                                                                                                                                                                             | [code] for the fact that raw payloads contain titles, ids and tracking parameters | The scrubber is the only path into the repository, a CI test checks fixtures, logs never print values, issue templates warn.                                                                                     |
| A web page attacking the local server (cross-site request, DNS rebinding).                                                                                                                                                         | standard web security practice, not specific to this project                      | Loopback bind, exact `Host` check, `Origin` check, no CORS, token on every changing endpoint, a read-only dashboard that holds no token.                                                                         |
| Holding YouTube API credentials in the same product would bring the developer policies on scraping and undocumented APIs into play.                                                                                                | [reports]                                                                         | No API support in phase 1; if added later it is bring-your-own client, in a separate module with separate tables.                                                                                                |

### Open questions for milestone 0

| Question                                                                                                                                                                               | Mark                                                                                                                                                                    | Why it matters                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Does every Advanced mode dimension load as a deep link without the drill-down filter parameters?                                                                                       | [unverified]; proven only for traffic source details **[code]**                                                                                                         | It decides whether the primary path covers everything or some breakdowns still need picker clicks. |
| Do channel-level explore URLs exist with a channel entity type, and what do they look like?                                                                                            | Answered for the query **[spike]**: a query with no video restrict runs over the whole channel                                                                          | The channel overview view and the `channel` preset depend on it. The fallback is sums over videos. |
| Which `time_period` values does Studio accept, and can a custom start and end date be passed in the URL?                                                                               | Answered for the query **[spike]**: the date range is a pair of day ids, any range works                                                                                | It decides how "date ranges beyond lifetime" is delivered.                                         |
| What are the enum names of the metrics that never appeared in a saved response (engaged views, likes, dislikes, comments, viewer segments, stayed to watch, average views per viewer)? | Answered **[spike]**: see `m0-enum-catalog.json`; stayed to watch was not identified                                                                                    | The catalog needs them.                                                                            |
| How many metrics can one explore request carry, and does Studio drop metrics that are not valid for a dimension or fail the request?                                                   | Answered **[spike]**: an invalid metric fails the node, and one failed node fails the whole request                                                                     | It sets the number of requests per breakdown.                                                      |
| What does the `join` request body look like, which headers does it need, and can the page's own request be replayed with changed parameters?                                           | Answered **[spike]**: yes, see the findings note                                                                                                                        | It decides whether the fast path exists.                                                           |
| Which response carries the channel's video list in Studio, and how is it paged?                                                                                                        | Partly answered **[spike]**: `creator/list_creator_videos` with a page size and a field mask; paging not tested                                                         | `videos`, `--latest` and `--since` depend on it.                                                   |
| Does `hl=en` on a Studio URL switch the interface language for that page load without changing the account's saved language?                                                           | [unverified]                                                                                                                                                            | It decides whether display-text snapshots are reliably English.                                    |
| Is the x value of the retention curve seconds or a share of the video length, and does it differ between long videos and shorts?                                                       | Still open; the series has 100 points for both a Short and a long video **[spike]**, which suggests a share of length; the existing script labels it seconds **[code]** | The retention view's axis and markers.                                                             |
| How does Studio expose the active channel id and the list of channels an account can switch to?                                                                                        | [unverified]                                                                                                                                                            | The channel check before each run, and `channels add`.                                             |
| How far back does the per-day series go for an old video, and how many rows does a breakdown table return at most?                                                                     | [unverified]; the saved output shows capped tables for cities and countries **[code, seen in the saved output]**                                                        | Backfill expectations and the "top rows only" labels in the dashboard.                             |
| Do the insight pages and Advanced mode behave the same for shorts, live streams and unlisted or private videos?                                                                        | Shorts and long videos answer the same queries **[spike]**; live, unlisted and private remain [unverified]                                                              | Catalog applicability per video kind.                                                              |

### Open questions for the owner

| Question                                                                                           | Note                                                                                                             |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| npm package name and command name.                                                                 | This plan uses `plaudo-yt` as a placeholder. Availability on npm was not checked.                                |
| Default data directory.                                                                            | The plan proposes the platform's application data folder; a dot folder in the home directory is the alternative. |
| Whether the scheduler belongs in the first dashboard release or one release later.                 | The Terms-of-Service exposure is higher for unattended runs **[reports]**. The plan ships it off by default.     |
| Whether to seek a lawyer's reading of the Terms of Service clause before the first public release. | Raised in the reports; not a technical question.                                                                 |
| Windows and Linux support.                                                                         | Not tested in phase 1. Chrome discovery and file permission checks are the platform-specific parts.              |
