import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { ChannelInsightTab, InsightTab } from "../core/catalog/insights.ts";
import { estimatePublished, parseCommentsPage, stripCommentsPayload } from "../core/comments/parse.ts";
import { COMMENTS_PATH } from "../core/comments/request.ts";
import { parseChannelInsightTab } from "../core/insights/channel-parse.ts";
import { parseInsightTab } from "../core/insights/parse.ts";
import { type Entity, type ParsedJoinNode, parseJoinNode } from "../core/parsers/join.ts";
import type { VideoMeta } from "../core/parsers/lookups.ts";
import { PARSER_SET_VERSION } from "../core/parsers/versions.ts";
import type { JoinNode, JoinQuery, WireNodeResult } from "../core/query/types.ts";
import { localDay } from "../core/util/dates.ts";
import type { Db } from "./db.ts";

export interface IngestContext {
  runId: number;
  /** The channel the run captures. Channel-level nodes and the run's own videos are stored under it. */
  channelId: string;
  /** ISO timestamp of the capture. */
  capturedAt: string;
  /** Capture day that snapshots belong to. Default: the local day of `capturedAt`. */
  snapshotDate?: string;
  taskId?: number | null;
}

/** A join request and its answer: `JoinExchange` from the query client fits, so does a request recorded from a page. */
export interface JoinPayload {
  path?: string;
  request: { nodes: JoinNode[]; connectors?: unknown; allowFailureResultNodes?: boolean; context?: unknown };
  status: number;
  response: unknown;
  /** Spec id and period label per main node key. Without it every node that has a query is read, period "<start>..<end>". */
  nodes?: { key: string; id?: string; period?: string }[];
}

export interface InsightPayload {
  path?: string;
  videoId: string;
  tab: InsightTab;
  request?: unknown;
  status: number;
  response: unknown;
}

/** One request of a channel tab and its answer. */
export interface ChannelInsightPayload {
  path?: string;
  tab: ChannelInsightTab;
  /** The request's options: `default`, or a content type or period. */
  variant: string;
  /** 0 for the tab's page, 1 for the continuation it asked for. */
  part?: number;
  request?: unknown;
  status: number;
  response: unknown;
}

/** One page of the comment list and its answer. */
export interface CommentsPayload {
  path?: string;
  /** 0 for the first page, then 1, 2 ... for each continuation. */
  page: number;
  request?: unknown;
  status: number;
  response: unknown;
}

export interface IngestCounts {
  totals: number;
  daily: number;
  breakdowns: number;
  trafficDetails: number;
  retention: number;
  insightSeries: number;
  videos: number;
  audienceActivity: number;
  insightLists: number;
  channelSeries: number;
  comments: number;
}

export interface IngestResult {
  rawId: number | null;
  /** The same request and answer were already stored for this run. Derived rows were rewritten all the same. */
  duplicate: boolean;
  counts: IngestCounts;
  errors: { key: string; message: string }[];
}

const zeroCounts = (): IngestCounts => ({
  totals: 0,
  daily: 0,
  breakdowns: 0,
  trafficDetails: 0,
  retention: 0,
  insightSeries: 0,
  videos: 0,
  audienceActivity: 0,
  insightLists: 0,
  channelSeries: 0,
  comments: 0,
});

function snapshotOf(ctx: IngestContext): string {
  return ctx.snapshotDate ?? localDay(new Date(ctx.capturedAt));
}

function withoutContext(request: unknown): unknown {
  if (!request || typeof request !== "object" || Array.isArray(request)) return request;
  const { context: _context, ...rest } = request as Record<string, unknown>;
  return rest;
}

export const gzipJson = (x: unknown): Uint8Array => gzipSync(Buffer.from(JSON.stringify(x) ?? "null"));
export const gunzipJson = <T = unknown>(b: Uint8Array | null): T | undefined =>
  b ? (JSON.parse(gunzipSync(b).toString("utf8")) as T) : undefined;

interface RawInput {
  kind: "join" | "insight" | "channel_insight" | "comments";
  path: string;
  status: number;
  request: unknown;
  response: unknown;
  meta: unknown;
}

/** Stores one raw exchange. Returns the existing row when the same request and answer were stored for the run. */
export function storeRaw(db: Db, ctx: IngestContext, input: RawInput): { id: number; duplicate: boolean } {
  const requestJson = JSON.stringify(withoutContext(input.request)) ?? "null";
  const bodyJson = JSON.stringify(input.response) ?? "null";
  const sha256 = createHash("sha256").update(requestJson).update("\n").update(bodyJson).digest("hex");
  const existing = db
    .prepare("SELECT id FROM raw_payloads WHERE run_id = :run AND sha256 = :sha")
    .get<{ id: number }>({ run: ctx.runId, sha: sha256 });
  if (existing) return { id: existing.id, duplicate: true };
  const r = db
    .prepare(
      `INSERT INTO raw_payloads (run_id, task_id, kind, url_path, snapshot_date, captured_at, http_status,
         request_gz, body_gz, meta_json, sha256, bytes)
       VALUES (:run, :task, :kind, :path, :snap, :at, :status, :req, :body, :meta, :sha, :bytes)`,
    )
    .run({
      run: ctx.runId,
      task: ctx.taskId ?? null,
      kind: input.kind,
      path: input.path,
      snap: snapshotOf(ctx),
      at: ctx.capturedAt,
      status: input.status,
      req: gzipSync(Buffer.from(requestJson)),
      body: gzipSync(Buffer.from(bodyJson)),
      meta: JSON.stringify(input.meta ?? {}),
      sha: sha256,
      bytes: Buffer.byteLength(bodyJson),
    });
  return { id: r.lastInsertRowid, duplicate: false };
}

// Derived writes

function registerMetrics(db: Db, units: Record<string, string>, at: string): void {
  const stmt = db.prepare(
    `INSERT INTO metrics (key, unit, first_seen) VALUES (:key, :unit, :at)
     ON CONFLICT(key) DO UPDATE SET unit = CASE WHEN metrics.unit = 'unknown' THEN excluded.unit ELSE metrics.unit END`,
  );
  for (const [key, unit] of Object.entries(units)) stmt.run({ key, unit: unit || "unknown", at });
}

function ensureVideo(db: Db, channelId: string, videoId: string, at: string): void {
  db.prepare(
    `INSERT INTO videos (id, channel_id, first_seen_at, last_seen_at) VALUES (:id, :ch, :at, :at)
     ON CONFLICT(id) DO UPDATE SET last_seen_at = max(videos.last_seen_at, excluded.last_seen_at)`,
  ).run({ id: videoId, ch: channelId, at });
}

/** Inserts or updates a video of the channel. Missing fields keep their stored values. */
export function upsertVideo(
  db: Db,
  channelId: string,
  meta: Omit<Partial<VideoMeta>, "kind"> & { videoId: string; kind?: string | null },
  seenAt: string,
): void {
  db.prepare(
    `INSERT INTO videos (id, channel_id, title, published_at, duration_s, kind, privacy, first_seen_at, last_seen_at)
     VALUES (:id, :ch, :title, :pub, :dur, coalesce(:kind, 'unknown'), :privacy, :at, :at)
     ON CONFLICT(id) DO UPDATE SET
       title = coalesce(excluded.title, videos.title),
       published_at = coalesce(excluded.published_at, videos.published_at),
       duration_s = coalesce(excluded.duration_s, videos.duration_s),
       kind = CASE WHEN :kind IS NULL THEN videos.kind ELSE excluded.kind END,
       privacy = coalesce(excluded.privacy, videos.privacy),
       last_seen_at = max(videos.last_seen_at, excluded.last_seen_at)`,
  ).run({
    id: meta.videoId,
    ch: channelId,
    title: meta.title ?? null,
    pub: meta.publishedAt ?? null,
    dur: meta.durationS ?? null,
    kind: meta.kind ?? null,
    privacy: meta.privacy ?? null,
    at: seenAt,
  });
}

function entityOf(e: Entity, ctx: IngestContext): { type: string; id: string } {
  return { type: e.type, id: e.type === "CHANNEL" ? ctx.channelId : (e.id as string) };
}

/** Writes the records of one parsed join node. Daily rows and totals are upserts; a snapshot group is replaced. */
export function writeParsedJoin(db: Db, ctx: IngestContext, parsed: ParsedJoinNode, period: string): IngestCounts {
  const counts = zeroCounts();
  const snap = snapshotOf(ctx);
  const at = ctx.capturedAt;
  registerMetrics(db, parsed.units, at);
  const seen = new Set<string>();
  const video = (e: { type: string; id: string }) => {
    if (e.type === "VIDEO" && !seen.has(e.id)) {
      seen.add(e.id);
      ensureVideo(db, ctx.channelId, e.id, at);
    }
  };
  const base = { period, snap, rs: parsed.range.start, re: parsed.range.end, run: ctx.runId, at };

  const totals = db.prepare(
    `INSERT INTO metric_totals (entity_type, entity_id, period, snapshot_date, metric_key, value, range_start, range_end, run_id, captured_at)
     VALUES (:t, :id, :period, :snap, :m, :v, :rs, :re, :run, :at)
     ON CONFLICT DO UPDATE SET value = excluded.value, range_start = excluded.range_start, range_end = excluded.range_end,
       run_id = excluded.run_id, captured_at = excluded.captured_at`,
  );
  for (const rec of parsed.totals) {
    const e = entityOf(rec.entity, ctx);
    video(e);
    for (const v of rec.values) {
      totals.run({ ...base, t: e.type, id: e.id, m: v.metric, v: v.value });
      counts.totals++;
    }
  }

  const daily = db.prepare(
    `INSERT INTO metric_daily (entity_type, entity_id, dimension_key, dimension_value, metric_key, day, value, run_id, updated_at)
     VALUES (:t, :id, :dk, :dv, :m, :day, :v, :run, :at)
     ON CONFLICT DO UPDATE SET value = excluded.value, run_id = excluded.run_id, updated_at = excluded.updated_at`,
  );
  for (const rec of parsed.daily) {
    const e = entityOf(rec.entity, ctx);
    video(e);
    daily.run({
      t: e.type,
      id: e.id,
      dk: rec.dimension,
      dv: rec.dimensionValue,
      m: rec.metric,
      day: rec.day,
      v: rec.value,
      run: ctx.runId,
      at,
    });
    counts.daily++;
  }

  if (parsed.breakdowns.length || parsed.shape.kind === "breakdown") {
    const shape = parsed.shape as { entity: Entity; dimension: string };
    const e = entityOf(shape.entity, ctx);
    video(e);
    const del = db.prepare(
      `DELETE FROM breakdown_rows WHERE entity_type = :t AND entity_id = :id AND period = :period AND dimension_key = :dk
         AND snapshot_date = :snap AND metric_key = :m`,
    );
    for (const m of Object.keys(parsed.units)) del.run({ t: e.type, id: e.id, period, dk: shape.dimension, snap, m });
    const ins = db.prepare(
      `INSERT INTO breakdown_rows (entity_type, entity_id, period, dimension_key, snapshot_date, dimension_value, dimension_label,
         metric_key, value, rank, range_start, range_end, run_id, captured_at)
       VALUES (:t, :id, :period, :dk, :snap, :dv, :label, :m, :v, :rank, :rs, :re, :run, :at)`,
    );
    for (const rec of parsed.breakdowns)
      for (const v of rec.values) {
        ins.run({
          ...base,
          t: e.type,
          id: e.id,
          dk: rec.dimension,
          dv: rec.dimensionValue,
          label: rec.label,
          m: v.metric,
          v: v.value,
          rank: rec.rank,
        });
        counts.breakdowns++;
      }
  }

  if (parsed.shape.kind === "traffic_details") {
    const e = entityOf(parsed.shape.entity, ctx);
    video(e);
    const sourceTypes = new Set(parsed.trafficDetails.map((r) => r.sourceType));
    if (parsed.shape.sourceType) sourceTypes.add(parsed.shape.sourceType);
    const del = db.prepare(
      `DELETE FROM traffic_source_details WHERE entity_type = :t AND entity_id = :id AND period = :period AND source_type = :src
         AND snapshot_date = :snap AND metric_key = :m`,
    );
    for (const src of sourceTypes)
      for (const m of Object.keys(parsed.units)) del.run({ t: e.type, id: e.id, period, src, snap, m });
    const ins = db.prepare(
      `INSERT INTO traffic_source_details (entity_type, entity_id, period, source_type, snapshot_date, detail, detail_kind, detail_label,
         metric_key, value, rank, range_start, range_end, run_id, captured_at)
       VALUES (:t, :id, :period, :src, :snap, :detail, :kind, :label, :m, :v, :rank, :rs, :re, :run, :at)
       ON CONFLICT DO UPDATE SET value = excluded.value, rank = min(rank, excluded.rank)`,
    );
    for (const rec of parsed.trafficDetails)
      for (const v of rec.values) {
        ins.run({
          ...base,
          t: e.type,
          id: e.id,
          src: rec.sourceType,
          detail: rec.detail,
          kind: rec.detailKind,
          label: rec.label,
          m: v.metric,
          v: v.value,
          rank: rec.rank,
        });
        counts.trafficDetails++;
      }
  }

  const ownPerVideo = parsed.shape.kind === "per_video_totals" || parsed.shape.kind === "per_video_daily";
  for (const v of parsed.videos) {
    if (v.channelId === ctx.channelId || (ownPerVideo && v.channelId === null)) {
      upsertVideo(db, ctx.channelId, v, at);
      counts.videos++;
    }
  }
  return counts;
}

const add = (a: IngestCounts, b: IngestCounts) => {
  for (const k of Object.keys(a) as (keyof IngestCounts)[]) a[k] += b[k];
};

/** Reads every main node of a join answer and writes its records. Returns per-node parse errors instead of throwing. */
export function deriveJoin(
  db: Db,
  ctx: IngestContext,
  payload: JoinPayload,
): { counts: IngestCounts; errors: IngestResult["errors"] } {
  const counts = zeroCounts();
  const errors: IngestResult["errors"] = [];
  if (payload.status !== 200) return { counts, errors };
  const results = new Map<string, WireNodeResult>();
  for (const r of (payload.response as { results?: WireNodeResult[] } | undefined)?.results ?? [])
    if (r?.key) results.set(r.key, r);
  const queries = new Map<string, JoinQuery>();
  const lookupKeys: string[] = [];
  for (const n of payload.request.nodes ?? []) {
    if ("query" in n.value) queries.set(n.key, n.value.query);
    else lookupKeys.push(n.key);
  }
  const meta = new Map((payload.nodes ?? []).map((n) => [n.key, n]));
  const mains = payload.nodes ? payload.nodes.map((n) => n.key) : [...queries.keys()];
  for (const key of mains) {
    const query = queries.get(key);
    const result = results.get(key);
    if (!query || !result?.value?.resultTable) continue;
    const lookups: Record<string, unknown> = {};
    for (const lk of lookupKeys) {
      if (!lk.startsWith(`${key}_`)) continue;
      const value = results.get(lk)?.value;
      if (!value) continue;
      if ("getTrafficSources" in value) lookups.traffic_sources = value;
      else if ("getCreatorVideos" in value) lookups.videos = value;
      else if ("getCreatorChannels" in value) lookups.channels = value;
      else if ("getCreatorPlaylists" in value) lookups.playlists = value;
      else if ("getPlaces" in value) lookups.places = value;
    }
    try {
      const parsed = parseJoinNode(query, result.value, lookups);
      const period = meta.get(key)?.period ?? `${parsed.range.start}..${parsed.range.end}`;
      add(counts, writeParsedJoin(db, ctx, parsed, period));
    } catch (e) {
      errors.push({ key, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return { counts, errors };
}

/** Writes the retention curve and the chart series of one insight tab. */
export function deriveInsight(
  db: Db,
  ctx: IngestContext,
  payload: InsightPayload,
): { counts: IngestCounts; errors: IngestResult["errors"] } {
  const counts = zeroCounts();
  if (payload.status !== 200) return { counts, errors: [] };
  let parsed: ReturnType<typeof parseInsightTab>;
  try {
    parsed = parseInsightTab(payload.response, payload.tab);
  } catch (e) {
    return { counts, errors: [{ key: payload.tab, message: e instanceof Error ? e.message : String(e) }] };
  }
  const snap = snapshotOf(ctx);
  const at = ctx.capturedAt;
  ensureVideo(db, ctx.channelId, payload.videoId, at);
  if (parsed.retention) {
    db.prepare("DELETE FROM retention_points WHERE video_id = :v AND snapshot_date = :snap").run({
      v: payload.videoId,
      snap,
    });
    const ins = db.prepare(
      `INSERT INTO retention_points (video_id, snapshot_date, idx, position, pct_watching, identified_by, run_id, captured_at)
       VALUES (:v, :snap, :idx, :pos, :pct, :by, :run, :at)`,
    );
    for (const p of parsed.retention.points) {
      ins.run({
        v: payload.videoId,
        snap,
        idx: p.idx,
        pos: p.position,
        pct: p.pct,
        by: parsed.retention.identifiedBy,
        run: ctx.runId,
        at,
      });
      counts.retention++;
    }
  }
  db.prepare("DELETE FROM insight_series WHERE video_id = :v AND tab = :tab AND snapshot_date = :snap").run({
    v: payload.videoId,
    tab: payload.tab,
    snap,
  });
  const ins = db.prepare(
    `INSERT INTO insight_series (video_id, tab, snapshot_date, chart_idx, series_idx, idx, metric, explore_type, time_period,
       series_kind, label, x, y, y_low, y_high, run_id, captured_at)
     VALUES (:v, :tab, :snap, :c, :s, :i, :metric, :et, :tp, :kind, :label, :x, :y, :lo, :hi, :run, :at)`,
  );
  for (const chart of parsed.charts) {
    if (chart.isRetention) continue;
    for (const s of chart.series)
      s.points.forEach((p, i) => {
        ins.run({
          v: payload.videoId,
          tab: payload.tab,
          snap,
          c: chart.index,
          s: s.index,
          i,
          metric: chart.metric,
          et: chart.exploreType,
          tp: chart.timePeriod,
          kind: s.kind,
          label: s.label,
          x: p.x,
          y: p.y,
          lo: p.low ?? null,
          hi: p.high ?? null,
          run: ctx.runId,
          at,
        });
        counts.insightSeries++;
      });
  }
  return { counts, errors: [] };
}

/**
 * Writes what one channel tab answer holds: the online-times grid, the rows of its list cards and its chart series.
 * Each is replaced as a whole per channel, tab request and capture day, so a second capture on the same day overwrites
 * the first. A page that holds none of them (the research tab's page before its grid) writes nothing.
 */
export function deriveChannelInsight(
  db: Db,
  ctx: IngestContext,
  payload: ChannelInsightPayload,
): { counts: IngestCounts; errors: IngestResult["errors"] } {
  const counts = zeroCounts();
  if (payload.status !== 200) return { counts, errors: [] };
  let parsed: ReturnType<typeof parseChannelInsightTab>;
  try {
    parsed = parseChannelInsightTab(payload.response, payload.tab);
  } catch (e) {
    return { counts, errors: [{ key: payload.tab, message: e instanceof Error ? e.message : String(e) }] };
  }
  const snap = snapshotOf(ctx);
  const at = ctx.capturedAt;
  const ch = ctx.channelId;
  const tv = payload.variant || "default";
  if (parsed.heatmap) {
    const h = parsed.heatmap;
    db.prepare("DELETE FROM audience_activity WHERE channel_id = :ch AND snapshot_date = :snap").run({ ch, snap });
    const ins = db.prepare(
      `INSERT INTO audience_activity (channel_id, snapshot_date, weekday, hour, level, level_token, day_label, label,
         utc_offset_minutes, timezone_text, run_id, captured_at)
       VALUES (:ch, :snap, :d, :h, :level, :token, :dl, :label, :off, :tz, :run, :at)`,
    );
    for (const c of h.cells) {
      ins.run({
        ch,
        snap,
        d: c.day,
        h: c.hour,
        level: c.level,
        token: c.levelToken,
        dl: h.days[c.day]?.label ?? null,
        label: c.label,
        off: h.utcOffsetMinutes,
        tz: h.sublabel,
        run: ctx.runId,
        at,
      });
      counts.audienceActivity++;
    }
  }
  if (parsed.lists.length) {
    db.prepare(
      "DELETE FROM insight_lists WHERE channel_id = :ch AND tab = :tab AND tab_variant = :tv AND snapshot_date = :snap",
    ).run({ ch, tab: payload.tab, tv, snap });
    const ins = db.prepare(
      `INSERT INTO insight_lists (channel_id, tab, tab_variant, card_key, variant, snapshot_date, idx, item_kind, item_id,
         item_title, item_subtitle, value, value_text, share, card_label, card_sublabel, dimension, metric, time_period,
         run_id, captured_at)
       VALUES (:ch, :tab, :tv, :card, :variant, :snap, :idx, :kind, :id, :title, :sub, :value, :vt, :share, :cl, :cs,
         :dim, :metric, :tp, :run, :at)
       ON CONFLICT DO UPDATE SET item_kind = excluded.item_kind, item_id = excluded.item_id, item_title = excluded.item_title,
         item_subtitle = excluded.item_subtitle, value = excluded.value, value_text = excluded.value_text, share = excluded.share`,
    );
    for (const l of parsed.lists)
      for (const r of l.rows) {
        ins.run({
          ch,
          tab: payload.tab,
          tv,
          card: l.cardKey,
          variant: l.variant,
          snap,
          idx: r.idx,
          kind: r.itemKind,
          id: r.itemId,
          title: r.title,
          sub: r.subtitle,
          value: r.value,
          vt: r.valueText,
          share: r.share,
          cl: l.label,
          cs: l.sublabel,
          dim: l.dimension,
          metric: l.metric,
          tp: l.timePeriod,
          run: ctx.runId,
          at,
        });
        counts.insightLists++;
      }
  }
  if (parsed.charts.length) {
    db.prepare(
      "DELETE FROM channel_insight_series WHERE channel_id = :ch AND tab = :tab AND tab_variant = :tv AND snapshot_date = :snap",
    ).run({ ch, tab: payload.tab, tv, snap });
    const ins = db.prepare(
      `INSERT INTO channel_insight_series (channel_id, tab, tab_variant, snapshot_date, chart_idx, series_idx, idx, card_key,
         metric, explore_type, time_period, series_kind, label, x, y, y_low, y_high, run_id, captured_at)
       VALUES (:ch, :tab, :tv, :snap, :c, :s, :i, :card, :metric, :et, :tp, :kind, :label, :x, :y, :lo, :hi, :run, :at)`,
    );
    for (const chart of parsed.charts)
      for (const s of chart.series)
        s.points.forEach((p, i) => {
          ins.run({
            ch,
            tab: payload.tab,
            tv,
            snap,
            c: chart.index,
            s: s.index,
            i,
            card: chart.cardKey,
            metric: chart.metric,
            et: chart.exploreType,
            tp: chart.timePeriod,
            kind: s.kind,
            label: s.label,
            x: p.x,
            y: p.y,
            lo: p.low ?? null,
            hi: p.high ?? null,
            run: ctx.runId,
            at,
          });
          counts.channelSeries++;
        });
  }
  return { counts, errors: [] };
}

/** What one comment page held, for the capture's paging. */
export interface CommentsPageResult {
  /** Comments on the page, top comments and inline replies. */
  comments: number;
  /** Of those, the ones stored before with the same like and reply counts. */
  unchanged: number;
  /** Token for the next page, null at the end. */
  continuation: string | null;
}

/** Columns a later capture may change. The newer sighting wins, so payloads can be read again in any order. */
const COMMENT_MUTABLE = [
  "video_title",
  "author_name",
  "author_url",
  "text",
  "like_count",
  "reply_count",
  "owner_authored",
  "hearted",
  "liked",
  "has_attachment",
  "edited",
  "published_text",
  "run_id",
];
const newer = (col: string) =>
  `${col} = CASE WHEN excluded.last_seen_at >= comments.last_seen_at THEN excluded.${col} ELSE comments.${col} END`;

/**
 * Upserts the comments of one page under the run's channel and marks each thread answered when a reply by the channel
 * is stored. The published time is estimated from Studio's relative text and the capture time; the estimate of the
 * earliest sighting is kept, because a younger relative text has the finer unit.
 */
export function deriveComments(
  db: Db,
  ctx: IngestContext,
  payload: CommentsPayload,
): { counts: IngestCounts; errors: IngestResult["errors"]; page: CommentsPageResult } {
  const counts = zeroCounts();
  const page: CommentsPageResult = { comments: 0, unchanged: 0, continuation: null };
  if (payload.status !== 200) return { counts, errors: [], page };
  let parsed: ReturnType<typeof parseCommentsPage>;
  try {
    parsed = parseCommentsPage(payload.response);
  } catch (e) {
    return {
      counts,
      errors: [{ key: `page ${payload.page}`, message: e instanceof Error ? e.message : String(e) }],
      page,
    };
  }
  page.continuation = parsed.continuation;
  const at = ctx.capturedAt;
  const before = db.prepare("SELECT like_count AS likes, reply_count AS replies FROM comments WHERE comment_id = :id");
  const upsert = db.prepare(
    `INSERT INTO comments (comment_id, channel_id, parent_id, video_id, video_title, author_name, author_url, text,
       like_count, reply_count, owner_authored, hearted, liked, has_attachment, edited, answered, published_text,
       published_at, published_estimated, first_seen_at, last_seen_at, run_id)
     VALUES (:id, :ch, :parent, :video, :title, :author, :url, :text, :likes, :replies, :owner, :hearted, :liked,
       :attachment, :edited, 0, :ptext, :pat, 1, :at, :at, :run)
     ON CONFLICT(comment_id) DO UPDATE SET
       parent_id = coalesce(comments.parent_id, excluded.parent_id),
       video_id = coalesce(CASE WHEN excluded.last_seen_at >= comments.last_seen_at THEN excluded.video_id END, comments.video_id),
       ${COMMENT_MUTABLE.map(newer).join(",\n       ")},
       published_at = CASE WHEN excluded.published_at IS NOT NULL
         AND (comments.published_at IS NULL OR excluded.first_seen_at < comments.first_seen_at)
         THEN excluded.published_at ELSE comments.published_at END,
       first_seen_at = min(comments.first_seen_at, excluded.first_seen_at),
       last_seen_at = max(comments.last_seen_at, excluded.last_seen_at)
     WHERE comments.channel_id = excluded.channel_id`,
  );
  const tops: string[] = [];
  for (const c of parsed.comments) {
    page.comments++;
    const prev = before.get<{ likes: number | null; replies: number }>({ id: c.commentId });
    if (prev && prev.likes === c.likeCount && prev.replies === c.replyCount) page.unchanged++;
    const time = estimatePublished(c.publishedText, at);
    upsert.run({
      id: c.commentId,
      ch: ctx.channelId,
      parent: c.parentId,
      video: c.videoId,
      title: c.videoTitle,
      author: c.authorName,
      url: c.authorUrl,
      text: c.text,
      likes: c.likeCount,
      replies: c.replyCount,
      owner: c.ownerAuthored ? 1 : 0,
      hearted: c.hearted ? 1 : 0,
      liked: c.liked ? 1 : 0,
      attachment: c.hasAttachment ? 1 : 0,
      edited: time.edited ? 1 : 0,
      ptext: c.publishedText,
      pat: time.at,
      at,
      run: ctx.runId,
    });
    if (!c.parentId) tops.push(c.commentId);
    counts.comments++;
  }
  const answered = db.prepare(
    `UPDATE comments SET answered = EXISTS (
       SELECT 1 FROM comments r WHERE r.parent_id = comments.comment_id AND r.owner_authored = 1
     ) WHERE comment_id = :id`,
  );
  for (const id of tops) answered.run({ id });
  return { counts, errors: [], page };
}

function markParsed(db: Db, rawId: number, errors: IngestResult["errors"]): void {
  db.prepare("UPDATE raw_payloads SET parser_version = :v, parse_error = :e WHERE id = :id").run({
    id: rawId,
    v: PARSER_SET_VERSION,
    e: errors.length ? errors.map((x) => `${x.key}: ${x.message}`).join("\n") : null,
  });
}

/** Stores a join exchange raw, then writes its records. Running it twice for the same run changes nothing. */
export function ingestJoinExchange(db: Db, ctx: IngestContext, payload: JoinPayload): IngestResult {
  return db.transaction(() => {
    const raw = storeRaw(db, ctx, {
      kind: "join",
      path: payload.path ?? "/youtubei/v1/yta_web/join",
      status: payload.status,
      request: payload.request,
      response: payload.response,
      meta: { nodes: payload.nodes ?? null },
    });
    const { counts, errors } = deriveJoin(db, ctx, payload);
    markParsed(db, raw.id, errors);
    return { rawId: raw.id, duplicate: raw.duplicate, counts, errors };
  });
}

/** Stores an insight exchange raw, then writes the retention curve and chart series. Idempotent like the join ingest. */
export function ingestInsightExchange(db: Db, ctx: IngestContext, payload: InsightPayload): IngestResult {
  return db.transaction(() => {
    const raw = storeRaw(db, ctx, {
      kind: "insight",
      path: payload.path ?? "/youtubei/v1/browse",
      status: payload.status,
      request: payload.request ?? null,
      response: payload.response,
      meta: { videoId: payload.videoId, tab: payload.tab },
    });
    const { counts, errors } = deriveInsight(db, ctx, payload);
    markParsed(db, raw.id, errors);
    return { rawId: raw.id, duplicate: raw.duplicate, counts, errors };
  });
}

/** Stores one channel tab exchange raw, then writes the grid, list rows and chart series. Idempotent like the others. */
export function ingestChannelInsightExchange(db: Db, ctx: IngestContext, payload: ChannelInsightPayload): IngestResult {
  return db.transaction(() => {
    const raw = storeRaw(db, ctx, {
      kind: "channel_insight",
      path: payload.path ?? "/youtubei/v1/browse",
      status: payload.status,
      request: payload.request ?? null,
      response: payload.response,
      meta: { channelTab: payload.tab, variant: payload.variant || "default", part: payload.part ?? 0 },
    });
    const { counts, errors } = deriveChannelInsight(db, ctx, payload);
    markParsed(db, raw.id, errors);
    return { rawId: raw.id, duplicate: raw.duplicate, counts, errors };
  });
}

/**
 * Stores one comment page raw (without pictures, tracking values and action tokens, see `stripCommentsPayload`), then
 * upserts its comments. Idempotent like the others; `page` tells the capture whether to ask for the next page.
 */
export function ingestCommentsExchange(
  db: Db,
  ctx: IngestContext,
  payload: CommentsPayload,
): IngestResult & { page: CommentsPageResult } {
  return db.transaction(() => {
    const raw = storeRaw(db, ctx, {
      kind: "comments",
      path: payload.path ?? COMMENTS_PATH,
      status: payload.status,
      request: payload.request ?? null,
      response: stripCommentsPayload(payload.response),
      meta: { page: payload.page },
    });
    const { counts, errors, page } = deriveComments(db, ctx, payload);
    markParsed(db, raw.id, errors);
    return { rawId: raw.id, duplicate: raw.duplicate, counts, errors, page };
  });
}

export interface ReparseOptions {
  runId?: number;
  /** Only payloads last read by an older parser set (or never read). Ignored when `runId` is given. */
  staleOnly?: boolean;
}

export interface ReparseResult {
  payloads: number;
  counts: IngestCounts;
  errors: { rawId: number; key: string; message: string }[];
}

/** Runs the current parsers over stored raw payloads and rewrites the derived rows. Idempotent. */
export function reparse(db: Db, options: ReparseOptions = {}): ReparseResult {
  const where: string[] = [];
  const params: Record<string, number> = {};
  if (options.runId !== undefined) {
    where.push("r.run_id = :run");
    params.run = options.runId;
  } else if (options.staleOnly) {
    where.push("(r.parser_version IS NULL OR r.parser_version < :v)");
    params.v = PARSER_SET_VERSION;
  }
  const rows = db
    .prepare(
      `SELECT r.id, r.run_id, r.task_id, r.kind, r.url_path, r.snapshot_date, r.captured_at, r.http_status, r.request_gz, r.body_gz,
         r.meta_json, c.channel_id
       FROM raw_payloads r JOIN capture_runs c ON c.id = r.run_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY r.id`,
    )
    .all<{
      id: number;
      run_id: number;
      task_id: number | null;
      kind: string;
      url_path: string;
      snapshot_date: string;
      captured_at: string;
      http_status: number;
      request_gz: Uint8Array | null;
      body_gz: Uint8Array | null;
      meta_json: string;
      channel_id: string;
    }>(params);
  const out: ReparseResult = { payloads: 0, counts: zeroCounts(), errors: [] };
  for (const row of rows) {
    const ctx: IngestContext = {
      runId: row.run_id,
      channelId: row.channel_id,
      capturedAt: row.captured_at,
      snapshotDate: row.snapshot_date,
      taskId: row.task_id,
    };
    const meta = JSON.parse(row.meta_json || "{}") as {
      nodes?: JoinPayload["nodes"] | null;
      videoId?: string;
      tab?: InsightTab;
      channelTab?: ChannelInsightTab;
      variant?: string;
      part?: number;
      page?: number;
    };
    const response = gunzipJson(row.body_gz);
    const result = db.transaction(() => {
      let r: { counts: IngestCounts; errors: IngestResult["errors"] };
      if (row.kind === "join") {
        const request = gunzipJson<JoinPayload["request"]>(row.request_gz) ?? { nodes: [] };
        r = deriveJoin(db, ctx, {
          request,
          status: row.http_status,
          response,
          ...(meta.nodes ? { nodes: meta.nodes } : {}),
        });
      } else if (row.kind === "insight" && meta.videoId && meta.tab) {
        r = deriveInsight(db, ctx, { videoId: meta.videoId, tab: meta.tab, status: row.http_status, response });
      } else if (row.kind === "channel_insight" && meta.channelTab) {
        r = deriveChannelInsight(db, ctx, {
          tab: meta.channelTab,
          variant: meta.variant ?? "default",
          part: meta.part ?? 0,
          status: row.http_status,
          response,
        });
      } else if (row.kind === "comments") {
        r = deriveComments(db, ctx, { page: meta.page ?? 0, status: row.http_status, response });
      } else {
        r = { counts: zeroCounts(), errors: [{ key: row.kind, message: "unknown payload kind" }] };
      }
      markParsed(db, row.id, r.errors);
      return r;
    });
    out.payloads++;
    add(out.counts, result.counts);
    for (const e of result.errors) out.errors.push({ rawId: row.id, ...e });
  }
  return out;
}
