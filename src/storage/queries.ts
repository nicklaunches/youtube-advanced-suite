import { statSync } from "node:fs";
import type { Db, SqlParams } from "./db.ts";

/** Metric values by metric key. A null value is a value Studio marked as undefined. */
export type MetricMap = Record<string, number | null>;

export const VIEWS = "EXTERNAL_VIEWS";
export const WATCH_TIME = "EXTERNAL_WATCH_TIME";
export const IMPRESSIONS = "VIDEO_THUMBNAIL_IMPRESSIONS";
export const CTR = "VIDEO_THUMBNAIL_IMPRESSIONS_VTR";

export interface ChannelRow {
  id: string;
  alias: string | null;
  title: string | null;
  handle: string | null;
  profile: string | null;
  addedAt: string;
  archivedAt: string | null;
}

export interface VideoRow {
  id: string;
  channelId: string;
  title: string | null;
  publishedAt: string | null;
  durationS: number | null;
  kind: string;
  privacy: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface TotalsSnapshot {
  period: string;
  snapshotDate: string;
  rangeStart: string;
  rangeEnd: string;
  capturedAt: string;
  values: MetricMap;
}

export interface DailyPoint {
  day: string;
  values: MetricMap;
}

export interface RunSummary {
  id: number;
  status: string;
  trigger: string;
  preset: string;
  startedAt: string;
  finishedAt: string | null;
}

export interface DateFilter {
  /** ISO day, inclusive. */
  from?: string;
  /** ISO day, inclusive. */
  to?: string;
  /** Only these metric keys. Default: all stored. */
  metrics?: string[];
}

const channelCols = `id, alias, title, handle, profile, added_at AS addedAt, archived_at AS archivedAt`;
const videoColsOf = (a: string) =>
  `${a}.id, ${a}.channel_id AS channelId, ${a}.title, ${a}.published_at AS publishedAt, ${a}.duration_s AS durationS, ${a}.kind,
   ${a}.privacy, ${a}.first_seen_at AS firstSeenAt, ${a}.last_seen_at AS lastSeenAt`;

function inList(prefix: string, values: string[] | undefined, params: Record<string, string | number>): string {
  if (!values?.length) return "";
  const names = values.map((v, i) => {
    params[`${prefix}${i}`] = v;
    return `:${prefix}${i}`;
  });
  return names.join(", ");
}

export function listChannels(db: Db, options: { includeArchived?: boolean } = {}): ChannelRow[] {
  return db
    .prepare(
      `SELECT ${channelCols} FROM channels ${options.includeArchived ? "" : "WHERE archived_at IS NULL"} ORDER BY added_at, id`,
    )
    .all<ChannelRow>();
}

/** A channel by id or alias. */
export function getChannel(db: Db, idOrAlias: string): ChannelRow | null {
  return (
    db.prepare(`SELECT ${channelCols} FROM channels WHERE id = :k OR alias = :k`).get<ChannelRow>({ k: idOrAlias }) ??
    null
  );
}

export interface VideoListRow extends VideoRow {
  /** From the newest totals snapshot of the period asked for. */
  views: number | null;
  watchTimeMs: number | null;
  impressions: number | null;
  ctr: number | null;
  snapshotDate: string | null;
}

/** The channel's videos, newest first, with headline numbers from their latest totals snapshot for `period`. */
export function listVideos(db: Db, channelId: string, options: { period?: string } = {}): VideoListRow[] {
  const period = options.period ?? "lifetime";
  return db
    .prepare(
      `WITH latest AS (
         SELECT entity_id, max(snapshot_date) AS snap FROM metric_totals
         WHERE entity_type = 'VIDEO' AND period = :period GROUP BY entity_id
       )
       SELECT ${videoColsOf("v")},
         l.snap AS snapshotDate,
         (SELECT value FROM metric_totals t WHERE t.entity_type = 'VIDEO' AND t.entity_id = v.id AND t.period = :period
            AND t.snapshot_date = l.snap AND t.metric_key = :views) AS views,
         (SELECT value FROM metric_totals t WHERE t.entity_type = 'VIDEO' AND t.entity_id = v.id AND t.period = :period
            AND t.snapshot_date = l.snap AND t.metric_key = :wt) AS watchTimeMs,
         (SELECT value FROM metric_totals t WHERE t.entity_type = 'VIDEO' AND t.entity_id = v.id AND t.period = :period
            AND t.snapshot_date = l.snap AND t.metric_key = :imp) AS impressions,
         (SELECT value FROM metric_totals t WHERE t.entity_type = 'VIDEO' AND t.entity_id = v.id AND t.period = :period
            AND t.snapshot_date = l.snap AND t.metric_key = :ctr) AS ctr
       FROM videos v LEFT JOIN latest l ON l.entity_id = v.id
       WHERE v.channel_id = :ch
       ORDER BY v.published_at IS NULL, v.published_at DESC, v.id`,
    )
    .all<VideoListRow>({ ch: channelId, period, views: VIEWS, wt: WATCH_TIME, imp: IMPRESSIONS, ctr: CTR });
}

/** The newest totals snapshot of each period for an entity, or only the periods given. */
export function latestTotals(
  db: Db,
  entityType: string,
  entityId: string,
  options: { periods?: string[]; metrics?: string[] } = {},
): TotalsSnapshot[] {
  const params: Record<string, string | number> = { t: entityType, id: entityId };
  const periods = inList("p", options.periods, params);
  const metrics = inList("m", options.metrics, params);
  const rows = db
    .prepare(
      `WITH latest AS (
         SELECT period, max(snapshot_date) AS snap FROM metric_totals
         WHERE entity_type = :t AND entity_id = :id ${periods ? `AND period IN (${periods})` : ""}
         GROUP BY period
       )
       SELECT t.period, t.snapshot_date AS snapshotDate, t.range_start AS rangeStart, t.range_end AS rangeEnd,
         t.captured_at AS capturedAt, t.metric_key AS metric, t.value
       FROM metric_totals t JOIN latest l ON l.period = t.period AND l.snap = t.snapshot_date
       WHERE t.entity_type = :t AND t.entity_id = :id ${metrics ? `AND t.metric_key IN (${metrics})` : ""}
       ORDER BY t.period, t.metric_key`,
    )
    .all<{
      period: string;
      snapshotDate: string;
      rangeStart: string;
      rangeEnd: string;
      capturedAt: string;
      metric: string;
      value: number | null;
    }>(params);
  const out = new Map<string, TotalsSnapshot>();
  for (const r of rows) {
    let s = out.get(r.period);
    if (!s) {
      s = {
        period: r.period,
        snapshotDate: r.snapshotDate,
        rangeStart: r.rangeStart,
        rangeEnd: r.rangeEnd,
        capturedAt: r.capturedAt,
        values: {},
      };
      out.set(r.period, s);
    }
    s.values[r.metric] = r.value;
    if (r.capturedAt > s.capturedAt) s.capturedAt = r.capturedAt;
  }
  return [...out.values()];
}

/** An entity's own daily series (or one breakdown value's series), one point per day that has any value. */
export function dailySeries(
  db: Db,
  entityType: string,
  entityId: string,
  filter: DateFilter & { dimension?: string; dimensionValue?: string } = {},
): DailyPoint[] {
  const params: Record<string, string | number> = {
    t: entityType,
    id: entityId,
    dk: filter.dimension ?? "",
    dv: filter.dimensionValue ?? "",
  };
  const where = ["entity_type = :t", "entity_id = :id", "dimension_key = :dk", "dimension_value = :dv"];
  if (filter.from) {
    where.push("day >= :from");
    params.from = filter.from;
  }
  if (filter.to) {
    where.push("day <= :to");
    params.to = filter.to;
  }
  const metrics = inList("m", filter.metrics, params);
  if (metrics) where.push(`metric_key IN (${metrics})`);
  const rows = db
    .prepare(
      `SELECT day, metric_key AS metric, value FROM metric_daily WHERE ${where.join(" AND ")} ORDER BY day, metric_key`,
    )
    .all<{ day: string; metric: string; value: number | null }>(params);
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

function lastRun(db: Db, channelId: string): RunSummary | null {
  return (
    db
      .prepare(
        `SELECT id, status, trigger, preset, started_at AS startedAt, finished_at AS finishedAt FROM capture_runs
         WHERE channel_id = :ch ORDER BY started_at DESC, id DESC LIMIT 1`,
      )
      .get<RunSummary>({ ch: channelId }) ?? null
  );
}

export interface ChannelOverview {
  channel: ChannelRow;
  videoCount: number;
  lastRun: RunSummary | null;
  totals: TotalsSnapshot[];
  daily: DailyPoint[];
}

/** View 1: a channel's headline totals per period and its daily series. */
export function channelOverview(db: Db, channelIdOrAlias: string, filter: DateFilter = {}): ChannelOverview | null {
  const channel = getChannel(db, channelIdOrAlias);
  if (!channel) return null;
  const videoCount =
    db.prepare("SELECT count(*) AS n FROM videos WHERE channel_id = :ch").get<{ n: number }>({ ch: channel.id })?.n ??
    0;
  return {
    channel,
    videoCount,
    lastRun: lastRun(db, channel.id),
    totals: latestTotals(db, "CHANNEL", channel.id, filter.metrics ? { metrics: filter.metrics } : {}),
    daily: dailySeries(db, "CHANNEL", channel.id, filter),
  };
}

export interface BreakdownRow {
  value: string;
  label: string | null;
  rank: number;
  values: MetricMap;
}

export interface Breakdown {
  dimension: string;
  period: string;
  snapshotDate: string;
  rangeStart: string;
  rangeEnd: string;
  rows: BreakdownRow[];
}

/** The newest snapshot of every breakdown stored for an entity (one per dimension and period). */
export function latestBreakdowns(
  db: Db,
  entityType: string,
  entityId: string,
  options: { dimensions?: string[]; period?: string } = {},
): Breakdown[] {
  const params: Record<string, string | number> = { t: entityType, id: entityId };
  const dims = inList("d", options.dimensions, params);
  if (options.period) params.period = options.period;
  const rows = db
    .prepare(
      `WITH latest AS (
         SELECT dimension_key, period, max(snapshot_date) AS snap FROM breakdown_rows
         WHERE entity_type = :t AND entity_id = :id ${dims ? `AND dimension_key IN (${dims})` : ""}
           ${options.period ? "AND period = :period" : ""}
         GROUP BY dimension_key, period
       )
       SELECT b.dimension_key AS dimension, b.period, b.snapshot_date AS snapshotDate, b.range_start AS rangeStart,
         b.range_end AS rangeEnd, b.dimension_value AS value, b.dimension_label AS label, b.rank, b.metric_key AS metric, b.value AS v
       FROM breakdown_rows b JOIN latest l
         ON l.dimension_key = b.dimension_key AND l.period = b.period AND l.snap = b.snapshot_date
       WHERE b.entity_type = :t AND b.entity_id = :id
       ORDER BY b.dimension_key, b.period, b.rank, b.metric_key`,
    )
    .all<{
      dimension: string;
      period: string;
      snapshotDate: string;
      rangeStart: string;
      rangeEnd: string;
      value: string;
      label: string | null;
      rank: number;
      metric: string;
      v: number | null;
    }>(params);
  const out = new Map<string, Breakdown>();
  for (const r of rows) {
    const key = `${r.dimension}\u0000${r.period}`;
    let b = out.get(key);
    if (!b) {
      b = {
        dimension: r.dimension,
        period: r.period,
        snapshotDate: r.snapshotDate,
        rangeStart: r.rangeStart,
        rangeEnd: r.rangeEnd,
        rows: [],
      };
      out.set(key, b);
    }
    let row = b.rows.at(-1);
    if (!row || row.value !== r.value) {
      row = { value: r.value, label: r.label, rank: r.rank, values: {} };
      b.rows.push(row);
    }
    row.values[r.metric] = r.v;
  }
  return [...out.values()];
}

export interface RetentionCurveView {
  videoId: string;
  snapshotDate: string;
  identifiedBy: string;
  durationS: number | null;
  points: { idx: number; position: number; pct: number }[];
}

/** View 3: a video's audience retention curve, from the newest snapshot or the one given. */
export function retentionCurve(
  db: Db,
  videoId: string,
  options: { snapshotDate?: string } = {},
): RetentionCurveView | null {
  const snap =
    options.snapshotDate ??
    db
      .prepare("SELECT max(snapshot_date) AS s FROM retention_points WHERE video_id = :v")
      .get<{ s: string | null }>({ v: videoId })?.s;
  if (!snap) return null;
  const points = db
    .prepare(
      `SELECT idx, position, pct_watching AS pct, identified_by AS by FROM retention_points
       WHERE video_id = :v AND snapshot_date = :snap ORDER BY idx`,
    )
    .all<{ idx: number; position: number; pct: number; by: string }>({ v: videoId, snap });
  if (!points.length) return null;
  const durationS =
    db.prepare("SELECT duration_s AS d FROM videos WHERE id = :v").get<{ d: number | null }>({ v: videoId })?.d ?? null;
  return {
    videoId,
    snapshotDate: snap,
    identifiedBy: (points[0] as { by: string }).by,
    durationS,
    points: points.map(({ idx, position, pct }) => ({ idx, position, pct })),
  };
}

export interface VideoPage {
  video: VideoRow;
  totals: TotalsSnapshot[];
  daily: DailyPoint[];
  breakdowns: Breakdown[];
  retention: RetentionCurveView | null;
}

export function getVideo(db: Db, videoId: string): VideoRow | null {
  return db.prepare(`SELECT ${videoColsOf("v")} FROM videos v WHERE v.id = :v`).get<VideoRow>({ v: videoId }) ?? null;
}

/** View 2: everything stored for one video. */
export function videoPage(db: Db, videoId: string, filter: DateFilter = {}): VideoPage | null {
  const video = getVideo(db, videoId);
  if (!video) return null;
  return {
    video,
    totals: latestTotals(db, "VIDEO", videoId, filter.metrics ? { metrics: filter.metrics } : {}),
    daily: dailySeries(db, "VIDEO", videoId, filter),
    breakdowns: latestBreakdowns(db, "VIDEO", videoId),
    retention: retentionCurve(db, videoId),
  };
}

export interface TrafficSourceRow {
  sourceType: string;
  views: number | null;
  watchTimeMs: number | null;
  impressions: number | null;
  ctr: number | null;
  values: MetricMap;
}

export interface TrafficDetailRow extends TrafficSourceRow {
  detail: string;
  detailKind: string;
  label: string | null;
  rank: number;
}

export interface TrafficView {
  entityType: string;
  entityId: string;
  period: string | null;
  snapshotDate: string | null;
  sources: TrafficSourceRow[];
  /** Detail rows per source type, each from its newest snapshot for the period. */
  details: Record<string, TrafficDetailRow[]>;
}

const headline = (values: MetricMap) => ({
  views: values[VIEWS] ?? null,
  watchTimeMs: values[WATCH_TIME] ?? null,
  impressions: values[IMPRESSIONS] ?? null,
  ctr: values[CTR] ?? null,
});

/**
 * View 4: traffic sources of a channel or video, with the detail rows (search terms, suggesting videos, sites ...) and
 * impressions and click-through rate where Studio reports them. Default period: the one captured most recently.
 */
export function trafficSources(
  db: Db,
  entityType: string,
  entityId: string,
  options: { period?: string } = {},
): TrafficView {
  const period =
    options.period ??
    db
      .prepare(
        `SELECT period FROM (
           SELECT period, snapshot_date, captured_at FROM breakdown_rows
             WHERE entity_type = :t AND entity_id = :id AND dimension_key = 'TRAFFIC_SOURCE_TYPE'
           UNION ALL SELECT period, snapshot_date, captured_at FROM traffic_source_details WHERE entity_type = :t AND entity_id = :id
         ) ORDER BY snapshot_date DESC, captured_at DESC LIMIT 1`,
      )
      .get<{ period: string }>({ t: entityType, id: entityId })?.period ??
    null;
  const view: TrafficView = { entityType, entityId, period, snapshotDate: null, sources: [], details: {} };
  if (!period) return view;
  const sourcesBd = latestBreakdowns(db, entityType, entityId, { dimensions: ["TRAFFIC_SOURCE_TYPE"], period })[0];
  if (sourcesBd) {
    view.snapshotDate = sourcesBd.snapshotDate;
    view.sources = sourcesBd.rows.map((r) => ({ sourceType: r.value, ...headline(r.values), values: r.values }));
  }
  const rows = db
    .prepare(
      `WITH latest AS (
         SELECT source_type, max(snapshot_date) AS snap FROM traffic_source_details
         WHERE entity_type = :t AND entity_id = :id AND period = :period GROUP BY source_type
       )
       SELECT d.source_type AS sourceType, d.snapshot_date AS snap, d.detail, d.detail_kind AS detailKind, d.detail_label AS label,
         min(d.rank) OVER (PARTITION BY d.source_type, d.detail) AS rank, d.metric_key AS metric, d.value
       FROM traffic_source_details d JOIN latest l ON l.source_type = d.source_type AND l.snap = d.snapshot_date
       WHERE d.entity_type = :t AND d.entity_id = :id AND d.period = :period
       ORDER BY d.source_type, rank, d.detail, d.metric_key`,
    )
    .all<{
      sourceType: string;
      snap: string;
      detail: string;
      detailKind: string;
      label: string | null;
      rank: number;
      metric: string;
      value: number | null;
    }>({ t: entityType, id: entityId, period } as SqlParams);
  for (const r of rows) {
    view.snapshotDate ??= r.snap;
    view.details[r.sourceType] ??= [];
    const list = view.details[r.sourceType] as TrafficDetailRow[];
    let row = list.at(-1);
    if (!row || row.detail !== r.detail) {
      row = {
        sourceType: r.sourceType,
        detail: r.detail,
        detailKind: r.detailKind,
        label: r.label,
        rank: r.rank,
        views: null,
        watchTimeMs: null,
        impressions: null,
        ctr: null,
        values: {},
      };
      list.push(row);
    }
    row.values[r.metric] = r.value;
    Object.assign(row, headline(row.values));
  }
  return view;
}

export interface DailyHistory {
  metric: string;
  days: string[];
  videos: {
    videoId: string;
    title: string | null;
    publishedAt: string | null;
    values: (number | null)[];
    total: number;
  }[];
}

/** View 5: one metric's daily values for every video of a channel, aligned on a shared list of days. */
export function dailyHistory(
  db: Db,
  channelId: string,
  options: { metric?: string; from?: string; to?: string; videoIds?: string[]; limit?: number } = {},
): DailyHistory {
  const metric = options.metric ?? VIEWS;
  const params: Record<string, string | number> = { ch: channelId, m: metric };
  const where = ["v.channel_id = :ch", "d.entity_type = 'VIDEO'", "d.dimension_key = ''", "d.metric_key = :m"];
  if (options.from) {
    where.push("d.day >= :from");
    params.from = options.from;
  }
  if (options.to) {
    where.push("d.day <= :to");
    params.to = options.to;
  }
  const ids = inList("v", options.videoIds, params);
  if (ids) where.push(`v.id IN (${ids})`);
  const rows = db
    .prepare(
      `SELECT v.id AS videoId, v.title, v.published_at AS publishedAt, d.day, d.value
       FROM metric_daily d JOIN videos v ON v.id = d.entity_id
       WHERE ${where.join(" AND ")} ORDER BY d.day`,
    )
    .all<{ videoId: string; title: string | null; publishedAt: string | null; day: string; value: number | null }>(
      params,
    );
  const days = [...new Set(rows.map((r) => r.day))];
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  const byVideo = new Map<string, DailyHistory["videos"][number]>();
  for (const r of rows) {
    let v = byVideo.get(r.videoId);
    if (!v) {
      v = { videoId: r.videoId, title: r.title, publishedAt: r.publishedAt, values: days.map(() => null), total: 0 };
      byVideo.set(r.videoId, v);
    }
    v.values[dayIndex.get(r.day) as number] = r.value;
    v.total += r.value ?? 0;
  }
  const videos = [...byVideo.values()].sort((a, b) => b.total - a.total || a.videoId.localeCompare(b.videoId));
  return { metric, days, videos: options.limit ? videos.slice(0, options.limit) : videos };
}

export const DATA_TABLES = [
  "channels",
  "videos",
  "metrics",
  "capture_runs",
  "capture_tasks",
  "raw_payloads",
  "metric_totals",
  "metric_daily",
  "breakdown_rows",
  "traffic_source_details",
  "retention_points",
  "insight_series",
  "audience_activity",
  "insight_lists",
  "channel_insight_series",
  "channel_avatars",
  "comments",
  "video_thumbnails",
  "capture_checks",
] as const;
export type DataTable = (typeof DATA_TABLES)[number];

export interface DbStats {
  path: string;
  schemaVersion: number;
  sizeBytes: number | null;
  rows: Record<DataTable, number>;
  rawBytes: { compressed: number; uncompressed: number };
  firstDay: string | null;
  lastDay: string | null;
  lastRun: (RunSummary & { channelId: string }) | null;
}

export function dbStats(db: Db): DbStats {
  const rows = Object.fromEntries(
    DATA_TABLES.map((t) => [t, db.prepare(`SELECT count(*) AS n FROM ${t}`).get<{ n: number }>()?.n ?? 0]),
  ) as Record<DataTable, number>;
  const raw = db
    .prepare(
      "SELECT coalesce(sum(length(body_gz)) + sum(coalesce(length(request_gz), 0)), 0) AS c, coalesce(sum(bytes), 0) AS u FROM raw_payloads",
    )
    .get<{ c: number; u: number }>() ?? { c: 0, u: 0 };
  const span = db
    .prepare("SELECT min(day) AS a, max(day) AS b FROM metric_daily")
    .get<{ a: string | null; b: string | null }>();
  let sizeBytes: number | null = null;
  if (db.path !== ":memory:") {
    try {
      sizeBytes = statSync(db.path).size;
    } catch {
      sizeBytes = null;
    }
  }
  return {
    path: db.path,
    schemaVersion: db.pragma<number>("user_version") ?? 0,
    sizeBytes,
    rows,
    rawBytes: { compressed: raw.c, uncompressed: raw.u },
    firstDay: span?.a ?? null,
    lastDay: span?.b ?? null,
    lastRun:
      db
        .prepare(
          `SELECT id, channel_id AS channelId, status, trigger, preset, started_at AS startedAt, finished_at AS finishedAt
           FROM capture_runs ORDER BY started_at DESC, id DESC LIMIT 1`,
        )
        .get<RunSummary & { channelId: string }>() ?? null,
  };
}
