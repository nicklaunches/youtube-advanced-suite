import { avatarVersions } from "./avatars.ts";
import type { Db } from "./db.ts";
import {
  type ChannelRow,
  CTR,
  type DailyPoint,
  IMPRESSIONS,
  listChannels,
  type MetricMap,
  type RunSummary,
  type TrafficDetailRow,
  VIEWS,
  WATCH_TIME,
} from "./queries.ts";

/**
 * Read queries the local server needs on top of the five view queries in queries.ts: run history, capture lists,
 * range sums for the overview and channel-wide traffic details.
 */

export interface MetricInfo {
  key: string;
  unit: string;
}

export function listMetrics(db: Db): MetricInfo[] {
  return db.prepare("SELECT key, unit FROM metrics ORDER BY key").all<MetricInfo>();
}

/** Metrics whose daily values can be added up over a range: counts, and watch time in milliseconds. */
export function isAdditive(metric: MetricInfo): boolean {
  return metric.unit === "counts" || metric.key === WATCH_TIME;
}

export interface ChannelListRow extends ChannelRow {
  videoCount: number;
  lastRun: RunSummary | null;
  /** Changes when the stored avatar changes; null when there is none. */
  avatarVersion: string | null;
}

export function channelList(db: Db): ChannelListRow[] {
  const counts = db
    .prepare("SELECT channel_id AS id, count(*) AS n FROM videos GROUP BY channel_id")
    .all<{ id: string; n: number }>();
  const byId = new Map(counts.map((c) => [c.id, c.n]));
  const runStmt = db.prepare(
    `SELECT id, status, trigger, preset, started_at AS startedAt, finished_at AS finishedAt FROM capture_runs
     WHERE channel_id = :ch ORDER BY started_at DESC, id DESC LIMIT 1`,
  );
  const avatars = avatarVersions(db);
  return listChannels(db).map((c) => ({
    ...c,
    videoCount: byId.get(c.id) ?? 0,
    lastRun: runStmt.get<RunSummary>({ ch: c.id }) ?? null,
    avatarVersion: avatars.get(c.id)?.slice(0, 16) ?? null,
  }));
}

export interface RunListRow extends RunSummary {
  channelId: string;
  error: string | null;
  tasks: number;
  failedTasks: number;
  /** Requests the run sent to Studio. */
  requests: number;
  /** Tasks whose table filled its page, so rows may be missing. */
  truncatedTasks: number;
}

export function listRuns(db: Db, options: { channelId?: string; limit?: number } = {}): RunListRow[] {
  const params: Record<string, string | number> = { limit: options.limit ?? 50 };
  if (options.channelId) params.ch = options.channelId;
  return db
    .prepare(
      `SELECT r.id, r.channel_id AS channelId, r.status, r.trigger, r.preset, r.started_at AS startedAt,
         r.finished_at AS finishedAt, r.error, r.requests,
         count(t.id) AS tasks, coalesce(sum(t.status = 'failed'), 0) AS failedTasks,
         coalesce(sum(t.truncated = 1), 0) AS truncatedTasks
       FROM capture_runs r LEFT JOIN capture_tasks t ON t.run_id = r.id
       ${options.channelId ? "WHERE r.channel_id = :ch" : ""}
       GROUP BY r.id ORDER BY r.started_at DESC, r.id DESC LIMIT :limit`,
    )
    .all<RunListRow>(params);
}

export interface RunDetail extends RunListRow {
  toolVersion: string;
  parserVersion: number;
  byStatus: Record<string, number>;
  problems: {
    entityType: string;
    entityId: string;
    step: string;
    status: string;
    errorCode: string | null;
    error: string | null;
  }[];
}

export function getRun(db: Db, runId: number): RunDetail | null {
  const run = db
    .prepare(
      `SELECT r.id, r.channel_id AS channelId, r.status, r.trigger, r.preset, r.started_at AS startedAt,
         r.finished_at AS finishedAt, r.error, r.tool_version AS toolVersion, r.parser_version AS parserVersion,
         r.requests,
         (SELECT count(*) FROM capture_tasks WHERE run_id = r.id) AS tasks,
         (SELECT count(*) FROM capture_tasks WHERE run_id = r.id AND status = 'failed') AS failedTasks,
         (SELECT count(*) FROM capture_tasks WHERE run_id = r.id AND truncated = 1) AS truncatedTasks
       FROM capture_runs r WHERE r.id = :id`,
    )
    .get<Omit<RunDetail, "byStatus" | "problems">>({ id: runId });
  if (!run) return null;
  const byStatus = Object.fromEntries(
    db
      .prepare("SELECT status, count(*) AS n FROM capture_tasks WHERE run_id = :id GROUP BY status ORDER BY status")
      .all<{ status: string; n: number }>({ id: runId })
      .map((r) => [r.status, r.n]),
  );
  const problems = db
    .prepare(
      `SELECT entity_type AS entityType, entity_id AS entityId, step, status, error_code AS errorCode, error
       FROM capture_tasks WHERE run_id = :id AND status IN ('failed', 'invalid') ORDER BY id LIMIT 200`,
    )
    .all<RunDetail["problems"][number]>({ id: runId });
  return { ...run, byStatus, problems };
}

export interface TotalsHistoryPoint {
  snapshotDate: string;
  capturedAt: string;
  runId: number;
  values: MetricMap;
}

/** Every stored totals snapshot of one period for an entity, oldest first. */
export function totalsHistory(
  db: Db,
  entityType: string,
  entityId: string,
  period = "lifetime",
  limit = 400,
): TotalsHistoryPoint[] {
  const rows = db
    .prepare(
      `SELECT snapshot_date AS snapshotDate, captured_at AS capturedAt, run_id AS runId, metric_key AS metric, value
       FROM metric_totals
       WHERE entity_type = :t AND entity_id = :id AND period = :period
         AND snapshot_date IN (
           SELECT DISTINCT snapshot_date FROM metric_totals WHERE entity_type = :t AND entity_id = :id AND period = :period
           ORDER BY snapshot_date DESC LIMIT :limit)
       ORDER BY snapshot_date, metric_key`,
    )
    .all<{ snapshotDate: string; capturedAt: string; runId: number; metric: string; value: number | null }>({
      t: entityType,
      id: entityId,
      period,
      limit,
    });
  const out: TotalsHistoryPoint[] = [];
  for (const r of rows) {
    let p = out.at(-1);
    if (!p || p.snapshotDate !== r.snapshotDate) {
      p = { snapshotDate: r.snapshotDate, capturedAt: r.capturedAt, runId: r.runId, values: {} };
      out.push(p);
    }
    p.values[r.metric] = r.value;
    if (r.capturedAt > p.capturedAt) p.capturedAt = r.capturedAt;
  }
  return out;
}

/** First and last day with a daily value for an entity; for a channel, its videos' days count too. */
export function dailySpan(db: Db, entityType: string, entityId: string): { first: string | null; last: string | null } {
  const sql =
    entityType === "CHANNEL"
      ? `SELECT min(day) AS first, max(day) AS last FROM metric_daily
         WHERE dimension_key = '' AND ((entity_type = 'CHANNEL' AND entity_id = :id)
           OR (entity_type = 'VIDEO' AND entity_id IN (SELECT id FROM videos WHERE channel_id = :id)))`
      : `SELECT min(day) AS first, max(day) AS last FROM metric_daily
         WHERE entity_type = :t AND entity_id = :id AND dimension_key = ''`;
  const r = db
    .prepare(sql)
    .get<{ first: string | null; last: string | null }>(
      entityType === "CHANNEL" ? { id: entityId } : { t: entityType, id: entityId },
    );
  return { first: r?.first ?? null, last: r?.last ?? null };
}

/** Per-day sums over a channel's videos of the additive metrics, for channels without a channel-level series. */
export function videoSumDaily(db: Db, channelId: string, filter: { from?: string; to?: string } = {}): DailyPoint[] {
  const params: Record<string, string> = { ch: channelId };
  const where = ["d.entity_type = 'VIDEO'", "d.dimension_key = ''", "v.channel_id = :ch"];
  if (filter.from) {
    where.push("d.day >= :from");
    params.from = filter.from;
  }
  if (filter.to) {
    where.push("d.day <= :to");
    params.to = filter.to;
  }
  const rows = db
    .prepare(
      `SELECT d.day, d.metric_key AS metric, sum(d.value) AS value
       FROM metric_daily d JOIN videos v ON v.id = d.entity_id JOIN metrics m ON m.key = d.metric_key
       WHERE ${where.join(" AND ")} AND (m.unit = 'counts' OR m.key = :wt)
       GROUP BY d.day, d.metric_key ORDER BY d.day, d.metric_key`,
    )
    .all<{ day: string; metric: string; value: number | null }>({ ...params, wt: WATCH_TIME });
  const out: DailyPoint[] = [];
  for (const r of rows) {
    let p = out.at(-1);
    if (!p || p.day !== r.day) {
      p = { day: r.day, values: {} };
      out.push(p);
    }
    p.values[r.metric] = r.value;
  }
  return out;
}

/** Metric keys that have a per-day series for any video of a channel. */
export function videoDailyMetrics(db: Db, channelId: string): string[] {
  return db
    .prepare(
      `SELECT DISTINCT d.metric_key AS k FROM metric_daily d JOIN videos v ON v.id = d.entity_id
       WHERE d.entity_type = 'VIDEO' AND d.dimension_key = '' AND v.channel_id = :ch ORDER BY k`,
    )
    .all<{ k: string }>({ ch: channelId })
    .map((r) => r.k);
}

export interface RetentionSnapshot {
  snapshotDate: string;
  capturedAt: string;
  runId: number;
  points: number;
}

/** The capture days that stored a retention curve for a video, newest first. */
export function retentionSnapshots(db: Db, videoId: string): RetentionSnapshot[] {
  return db
    .prepare(
      `SELECT snapshot_date AS snapshotDate, max(captured_at) AS capturedAt, max(run_id) AS runId, count(*) AS points
       FROM retention_points WHERE video_id = :v GROUP BY snapshot_date ORDER BY snapshot_date DESC`,
    )
    .all<RetentionSnapshot>({ v: videoId });
}

export interface TopVideoRow {
  videoId: string;
  title: string | null;
  publishedAt: string | null;
  kind: string;
  durationS: number | null;
  /** Range sums of the additive metrics stored per day for the video. */
  values: MetricMap;
  days: number;
}

/** A channel's videos ranked by the sum of one additive metric over a range of days. */
export function topVideos(
  db: Db,
  channelId: string,
  options: { from?: string; to?: string; metric?: string; limit?: number } = {},
): TopVideoRow[] {
  const params: Record<string, string | number> = { ch: channelId };
  const where = ["v.channel_id = :ch", "d.entity_type = 'VIDEO'", "d.dimension_key = ''"];
  if (options.from) {
    where.push("d.day >= :from");
    params.from = options.from;
  }
  if (options.to) {
    where.push("d.day <= :to");
    params.to = options.to;
  }
  const rows = db
    .prepare(
      `SELECT v.id AS videoId, v.title, v.published_at AS publishedAt, v.kind, v.duration_s AS durationS,
         d.metric_key AS metric, m.unit, sum(d.value) AS total, count(DISTINCT d.day) AS days
       FROM metric_daily d JOIN videos v ON v.id = d.entity_id JOIN metrics m ON m.key = d.metric_key
       WHERE ${where.join(" AND ")}
       GROUP BY v.id, d.metric_key`,
    )
    .all<{
      videoId: string;
      title: string | null;
      publishedAt: string | null;
      kind: string;
      durationS: number | null;
      metric: string;
      unit: string;
      total: number | null;
      days: number;
    }>(params);
  const byVideo = new Map<string, TopVideoRow>();
  for (const r of rows) {
    let v = byVideo.get(r.videoId);
    if (!v) {
      v = {
        videoId: r.videoId,
        title: r.title,
        publishedAt: r.publishedAt,
        kind: r.kind,
        durationS: r.durationS,
        values: {},
        days: 0,
      };
      byVideo.set(r.videoId, v);
    }
    if (isAdditive({ key: r.metric, unit: r.unit })) v.values[r.metric] = r.total;
    v.days = Math.max(v.days, r.days);
  }
  const metric = options.metric ?? VIEWS;
  const list = [...byVideo.values()].sort(
    (a, b) => (b.values[metric] ?? -1) - (a.values[metric] ?? -1) || a.videoId.localeCompare(b.videoId),
  );
  return options.limit ? list.slice(0, options.limit) : list;
}

export interface ChannelTrafficDetails {
  period: string | null;
  /** How many of the channel's videos contributed detail rows. */
  videos: number;
  details: Record<string, (TrafficDetailRow & { videos: number })[]>;
}

/**
 * Traffic source details for a whole channel: the newest per-video detail tables of one period, summed per detail.
 * Studio caps each per-video table at its top rows, so a sum is a lower bound, and the view says so.
 */
export function channelTrafficDetails(
  db: Db,
  channelId: string,
  options: { period?: string } = {},
): ChannelTrafficDetails {
  const period =
    options.period ??
    db
      .prepare(
        `SELECT d.period, count(*) AS n FROM traffic_source_details d JOIN videos v ON v.id = d.entity_id
         WHERE d.entity_type = 'VIDEO' AND v.channel_id = :ch GROUP BY d.period ORDER BY (d.period = 'lifetime') DESC, n DESC LIMIT 1`,
      )
      .get<{ period: string }>({ ch: channelId })?.period ??
    null;
  const view: ChannelTrafficDetails = { period, videos: 0, details: {} };
  if (!period) return view;
  const rows = db
    .prepare(
      `WITH latest AS (
         SELECT d.entity_id, d.source_type, max(d.snapshot_date) AS snap
         FROM traffic_source_details d JOIN videos v ON v.id = d.entity_id
         WHERE d.entity_type = 'VIDEO' AND v.channel_id = :ch AND d.period = :period
         GROUP BY d.entity_id, d.source_type
       )
       SELECT d.entity_id AS videoId, d.source_type AS sourceType, d.detail, d.detail_kind AS detailKind,
         d.detail_label AS label, d.metric_key AS metric, d.value
       FROM traffic_source_details d
         JOIN latest l ON l.entity_id = d.entity_id AND l.source_type = d.source_type AND l.snap = d.snapshot_date
       WHERE d.entity_type = 'VIDEO' AND d.period = :period
       ORDER BY d.source_type, d.detail, d.entity_id`,
    )
    .all<{
      videoId: string;
      sourceType: string;
      detail: string;
      detailKind: string;
      label: string | null;
      metric: string;
      value: number | null;
    }>({ ch: channelId, period });
  const units = new Map(listMetrics(db).map((m) => [m.key, m]));
  type Acc = { row: TrafficDetailRow & { videos: number }; seen: Set<string>; ctrWeighted: number; ctrBase: number };
  const acc = new Map<string, Acc>();
  const allVideos = new Set<string>();
  const ctrRows = new Map<string, number>();
  for (const r of rows) {
    if (r.metric === CTR && r.value !== null)
      ctrRows.set(`${r.sourceType}\u0000${r.detail}\u0000${r.videoId}`, r.value);
  }
  for (const r of rows) {
    allVideos.add(r.videoId);
    const key = `${r.sourceType}\u0000${r.detail}`;
    let a = acc.get(key);
    if (!a) {
      a = {
        row: {
          sourceType: r.sourceType,
          detail: r.detail,
          detailKind: r.detailKind,
          label: r.label,
          rank: 0,
          views: null,
          watchTimeMs: null,
          impressions: null,
          ctr: null,
          values: {},
          videos: 0,
        },
        seen: new Set(),
        ctrWeighted: 0,
        ctrBase: 0,
      };
      acc.set(key, a);
    }
    a.row.label ??= r.label;
    a.seen.add(r.videoId);
    const info = units.get(r.metric);
    if (info && isAdditive(info) && r.value !== null) a.row.values[r.metric] = (a.row.values[r.metric] ?? 0) + r.value;
    if (r.metric === IMPRESSIONS && r.value !== null) {
      const ctr = ctrRows.get(`${r.sourceType}\u0000${r.detail}\u0000${r.videoId}`);
      if (ctr !== undefined) {
        a.ctrWeighted += ctr * r.value;
        a.ctrBase += r.value;
      }
    }
  }
  for (const a of acc.values()) {
    if (a.ctrBase > 0) a.row.values[CTR] = a.ctrWeighted / a.ctrBase;
    a.row.videos = a.seen.size;
    a.row.views = a.row.values[VIEWS] ?? null;
    a.row.watchTimeMs = a.row.values[WATCH_TIME] ?? null;
    a.row.impressions = a.row.values[IMPRESSIONS] ?? null;
    a.row.ctr = a.row.values[CTR] ?? null;
    view.details[a.row.sourceType] ??= [];
    view.details[a.row.sourceType]?.push(a.row);
  }
  for (const list of Object.values(view.details)) {
    list.sort((x, y) => (y.views ?? -1) - (x.views ?? -1) || x.detail.localeCompare(y.detail));
    list.forEach((r, i) => {
      r.rank = i + 1;
    });
  }
  view.videos = allVideos.size;
  return view;
}

/**
 * Breakdowns of an entity whose newest snapshot came from a capture task that filled its page (`capture_tasks.truncated`),
 * as `dimension` + NUL + `period` keys. Tables stored without a task record (demo data, older runs) are not flagged.
 */
export function truncatedBreakdowns(db: Db, entityType: string, entityId: string): Set<string> {
  const rows = db
    .prepare(
      `WITH latest AS (
         SELECT dimension_key, period, max(snapshot_date) AS snap FROM breakdown_rows
         WHERE entity_type = :t AND entity_id = :id GROUP BY dimension_key, period
       ), runs AS (
         SELECT DISTINCT b.dimension_key, b.period, b.run_id FROM breakdown_rows b
           JOIN latest l ON l.dimension_key = b.dimension_key AND l.period = b.period AND l.snap = b.snapshot_date
         WHERE b.entity_type = :t AND b.entity_id = :id
       )
       SELECT DISTINCT r.dimension_key AS d, r.period AS p FROM runs r
         JOIN capture_tasks t ON t.run_id = r.run_id AND t.entity_type = :t AND t.entity_id = :id
           AND t.step = 'dim:' || r.dimension_key || ':' || r.period AND t.truncated = 1`,
    )
    .all<{ d: string; p: string }>({ t: entityType, id: entityId });
  return new Set(rows.map((r) => `${r.d}\u0000${r.p}`));
}

/**
 * Traffic source types whose newest detail table for the period came from a truncated capture task: for one entity,
 * or with `{ channelVideos }` for any video of the channel (the channel-wide sums of per-video tables).
 */
export function truncatedDetailSources(
  db: Db,
  entity: { entityType: string; entityId: string } | { channelVideos: string },
  period: string,
): Set<string> {
  const single = "entityType" in entity;
  const where = single
    ? "d.entity_type = :t AND d.entity_id = :id"
    : "d.entity_type = 'VIDEO' AND d.entity_id IN (SELECT id FROM videos WHERE channel_id = :ch)";
  const params: Record<string, string> = single
    ? { t: entity.entityType, id: entity.entityId, p: period }
    : { ch: entity.channelVideos, p: period };
  const rows = db
    .prepare(
      `WITH latest AS (
         SELECT d.entity_type, d.entity_id, d.source_type, max(d.snapshot_date) AS snap FROM traffic_source_details d
         WHERE ${where} AND d.period = :p GROUP BY d.entity_type, d.entity_id, d.source_type
       ), runs AS (
         SELECT DISTINCT d.entity_type, d.entity_id, d.source_type, d.run_id FROM traffic_source_details d
           JOIN latest l ON l.entity_type = d.entity_type AND l.entity_id = d.entity_id AND l.source_type = d.source_type
             AND l.snap = d.snapshot_date
         WHERE d.period = :p
       )
       SELECT DISTINCT r.source_type AS s FROM runs r
         JOIN capture_tasks t ON t.run_id = r.run_id AND t.entity_type = r.entity_type AND t.entity_id = r.entity_id
           AND t.step = 'detail:' || r.source_type || ':' || :p AND t.truncated = 1`,
    )
    .all<{ s: string }>(params);
  return new Set(rows.map((r) => r.s));
}

/**
 * Viewer metrics the join query cannot give (it returns them as zero for custom ranges, so the capture never asks).
 * Studio's insight cards plot some of them; this is where the dashboard reads them from.
 */
export const VIEWER_CARD_METRICS: readonly string[] = ["ESTIMATED_UNIQUE_VIEWERS", "NEW_VIEWERS", "RETURNING_VIEWERS"];

export interface ViewerCard {
  metric: string;
  /** The insight tab the card was on. */
  tab: string;
  /** The card's own period, from its route parameters (for example `since_publish`). */
  timePeriod: string | null;
  snapshotDate: string;
  capturedAt: string;
  /** The card's first line series as Studio plotted it: x in epoch milliseconds. */
  points: { x: number; y: number | null }[];
}

/** The newest insight card series of each viewer metric for a video; metrics without a card are left out. */
export function viewerCards(db: Db, videoId: string): ViewerCard[] {
  const params: Record<string, string> = { v: videoId };
  const metrics = VIEWER_CARD_METRICS.map((m, i) => {
    params[`m${i}`] = m;
    return `:m${i}`;
  }).join(", ");
  const rows = db
    .prepare(
      `WITH latest AS (
         SELECT metric, max(snapshot_date) AS snap FROM insight_series
         WHERE video_id = :v AND metric IN (${metrics}) AND series_kind = 'line' GROUP BY metric
       )
       SELECT s.metric, s.tab, s.chart_idx AS chart, s.series_idx AS series, s.time_period AS timePeriod,
         s.snapshot_date AS snapshotDate, s.captured_at AS capturedAt, s.x, s.y
       FROM insight_series s JOIN latest l ON l.metric = s.metric AND l.snap = s.snapshot_date
       WHERE s.video_id = :v AND s.series_kind = 'line'
       ORDER BY s.metric, (s.tab = 'audience') DESC, s.tab, s.chart_idx, s.series_idx, s.idx`,
    )
    .all<{
      metric: string;
      tab: string;
      chart: number;
      series: number;
      timePeriod: string | null;
      snapshotDate: string;
      capturedAt: string;
      x: number;
      y: number | null;
    }>(params);
  const out: ViewerCard[] = [];
  let key = "";
  for (const r of rows) {
    const k = `${r.metric}\u0000${r.tab}\u0000${r.chart}\u0000${r.series}`;
    const last = out.at(-1);
    if (last?.metric === r.metric && k !== key) continue;
    if (k !== key) {
      key = k;
      out.push({
        metric: r.metric,
        tab: r.tab,
        timePeriod: r.timePeriod,
        snapshotDate: r.snapshotDate,
        capturedAt: r.capturedAt,
        points: [],
      });
    }
    out.at(-1)?.points.push({ x: r.x, y: r.y });
  }
  return out;
}

/** The stored length of every known video, for rows that name a video without it. */
export function videoDurations(db: Db): Map<string, number | null> {
  const rows = db.prepare("SELECT id, duration_s AS d FROM videos").all<{ id: string; d: number | null }>();
  return new Map(rows.map((r) => [r.id, r.d]));
}

export interface ChannelViewerCard {
  videoId: string;
  title: string | null;
  metric: string;
  timePeriod: string | null;
  snapshotDate: string;
  /** The newest point with a value on the card, as plotted. */
  latest: { x: number; y: number } | null;
}

/** For the overview: per video and viewer metric, the newest card's latest plotted point. Never summed. */
export function channelViewerCards(db: Db, channelId: string): ChannelViewerCard[] {
  const params: Record<string, string> = { ch: channelId };
  const metrics = VIEWER_CARD_METRICS.map((m, i) => {
    params[`m${i}`] = m;
    return `:m${i}`;
  }).join(", ");
  const videos = db
    .prepare(
      `SELECT DISTINCT v.id, v.title, v.published_at FROM insight_series s JOIN videos v ON v.id = s.video_id
       WHERE v.channel_id = :ch AND s.metric IN (${metrics}) ORDER BY v.published_at DESC, v.id`,
    )
    .all<{ id: string; title: string | null }>(params);
  const out: ChannelViewerCard[] = [];
  for (const v of videos)
    for (const card of viewerCards(db, v.id)) {
      const latest = card.points.findLast((p) => p.y !== null) as { x: number; y: number } | undefined;
      out.push({
        videoId: v.id,
        title: v.title,
        metric: card.metric,
        timePeriod: card.timePeriod,
        snapshotDate: card.snapshotDate,
        latest: latest ?? null,
      });
    }
  return out;
}

export interface AudienceCell {
  weekday: number;
  hour: number;
  level: number | null;
  label: string | null;
}

export interface AudienceActivity {
  snapshotDate: string;
  capturedAt: string;
  /** The offset the grid is expressed in, as Studio's card stated it; null when it did not. */
  utcOffsetMinutes: number | null;
  timezoneText: string | null;
  /** Day rows in Studio's order (0 = Sunday) with Studio's short names. */
  days: { weekday: number; label: string | null }[];
  cells: AudienceCell[];
}

export interface InsightListRow {
  idx: number;
  itemKind: string | null;
  itemId: string | null;
  title: string | null;
  subtitle: string | null;
  value: number | null;
  valueText: string | null;
  share: number | null;
  /** True when the row is one of the channel's own videos. */
  own: boolean;
}

export interface InsightListView {
  tab: string;
  tabVariant: string;
  cardKey: string;
  variant: string;
  label: string | null;
  sublabel: string | null;
  dimension: string | null;
  metric: string | null;
  timePeriod: string | null;
  snapshotDate: string;
  capturedAt: string;
  rows: InsightListRow[];
}

export interface ChannelAudience {
  /** Capture days with a grid, newest first. */
  snapshots: string[];
  activity: AudienceActivity | null;
  /** The newest capture of every list card, per tab request. */
  lists: InsightListView[];
}

/** The online-times grid of a capture day (the newest by default) and the newest rows of every list card. */
export function channelAudience(db: Db, channelId: string, options: { snapshotDate?: string } = {}): ChannelAudience {
  const snapshots = db
    .prepare(
      "SELECT DISTINCT snapshot_date AS d FROM audience_activity WHERE channel_id = :ch ORDER BY snapshot_date DESC",
    )
    .all<{ d: string }>({ ch: channelId })
    .map((r) => r.d);
  const snap = options.snapshotDate ?? snapshots[0];
  let activity: AudienceActivity | null = null;
  if (snap) {
    const rows = db
      .prepare(
        `SELECT weekday, hour, level, label, day_label AS dayLabel, utc_offset_minutes AS off, timezone_text AS tz,
           captured_at AS capturedAt
         FROM audience_activity WHERE channel_id = :ch AND snapshot_date = :snap ORDER BY weekday, hour`,
      )
      .all<AudienceCell & { dayLabel: string | null; off: number | null; tz: string | null; capturedAt: string }>({
        ch: channelId,
        snap,
      });
    if (rows.length) {
      const days = new Map<number, string | null>();
      for (const r of rows) if (!days.has(r.weekday)) days.set(r.weekday, r.dayLabel);
      const first = rows[0] as (typeof rows)[number];
      activity = {
        snapshotDate: snap,
        capturedAt: first.capturedAt,
        utcOffsetMinutes: first.off,
        timezoneText: first.tz,
        days: [...days.entries()].map(([weekday, label]) => ({ weekday, label })),
        cells: rows.map((r) => ({ weekday: r.weekday, hour: r.hour, level: r.level, label: r.label })),
      };
    }
  }
  const listRows = db
    .prepare(
      `WITH latest AS (
         SELECT tab, tab_variant, max(snapshot_date) AS snap FROM insight_lists WHERE channel_id = :ch
         GROUP BY tab, tab_variant
       )
       SELECT l.tab, l.tab_variant AS tabVariant, l.card_key AS cardKey, l.variant, l.card_label AS label,
         l.card_sublabel AS sublabel, l.dimension, l.metric, l.time_period AS timePeriod, l.snapshot_date AS snapshotDate,
         l.captured_at AS capturedAt, l.idx, l.item_kind AS itemKind, l.item_id AS itemId, l.item_title AS title,
         l.item_subtitle AS subtitle, l.value, l.value_text AS valueText, l.share,
         (v.id IS NOT NULL) AS own
       FROM insight_lists l
       JOIN latest ON latest.tab = l.tab AND latest.tab_variant = l.tab_variant AND latest.snap = l.snapshot_date
       LEFT JOIN videos v ON l.item_kind = 'video' AND v.id = l.item_id AND v.channel_id = l.channel_id
       WHERE l.channel_id = :ch
       ORDER BY CASE l.tab WHEN 'audience' THEN 0 WHEN 'overview' THEN 1 WHEN 'content' THEN 2 ELSE 3 END,
         l.tab_variant, l.card_key, l.variant, l.idx`,
    )
    .all<Omit<InsightListView, "rows"> & Omit<InsightListRow, "own"> & { own: number }>({ ch: channelId });
  const lists: InsightListView[] = [];
  for (const r of listRows) {
    let last = lists.at(-1);
    if (
      !last ||
      last.tab !== r.tab ||
      last.tabVariant !== r.tabVariant ||
      last.cardKey !== r.cardKey ||
      last.variant !== r.variant
    ) {
      last = {
        tab: r.tab,
        tabVariant: r.tabVariant,
        cardKey: r.cardKey,
        variant: r.variant,
        label: r.label,
        sublabel: r.sublabel,
        dimension: r.dimension,
        metric: r.metric,
        timePeriod: r.timePeriod,
        snapshotDate: r.snapshotDate,
        capturedAt: r.capturedAt,
        rows: [],
      };
      lists.push(last);
    }
    last.rows.push({
      idx: r.idx,
      itemKind: r.itemKind,
      itemId: r.itemId,
      title: r.title,
      subtitle: r.subtitle,
      value: r.value,
      valueText: r.valueText,
      share: r.share,
      own: r.own === 1,
    });
  }
  return { snapshots, activity, lists };
}
