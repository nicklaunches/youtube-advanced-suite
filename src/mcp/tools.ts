import { DIMENSION_LABELS, METRIC_LABELS, TRAFFIC_SOURCES, trafficSourceInfo } from "../core/catalog/index.ts";
import { addDays, daysBetween } from "../core/util/dates.ts";
import { summarize } from "../server/summary.ts";
import { type CommentRow, channelComments, commentSpan, commentsCapturedAt } from "../storage/comments.ts";
import type { Db } from "../storage/db.ts";
import {
  type ChannelRow,
  channelOverview,
  type DailyPoint,
  dailySeries,
  getChannel,
  getVideo,
  latestBreakdowns,
  latestTotals,
  listChannels,
  listVideos,
  type MetricMap,
  retentionCurve,
  type TrafficDetailRow,
  trafficSources,
  VIEWS,
  type VideoRow,
  WATCH_TIME,
} from "../storage/queries.ts";
import {
  channelAudience,
  channelList,
  channelTrafficDetails,
  dailySpan,
  isAdditive,
  listMetrics,
  listRuns,
  type MetricInfo,
  retentionSnapshots,
  topVideos,
  truncatedBreakdowns,
  truncatedDetailSources,
  videoDurations,
  videoSumDaily,
} from "../storage/views.ts";
import type { ToolDefinition } from "./protocol.ts";
import { ToolError } from "./protocol.ts";
import type { JsonSchema, ObjectSchema } from "./schema.ts";
import {
  change,
  freshness,
  MAX_DAYS,
  Metrics,
  type Period,
  percentOf,
  resolvePeriod,
  scrubPaths,
  sharePercent,
  truncateText,
} from "./values.ts";

export interface ToolContext {
  /** The open read-only database; throws a ToolError the model can read when there is none. */
  db(): Db;
  now?: () => Date;
}

export const TOOL_PREFIX = "yt_";

export const CAPS = {
  channels: 50,
  topVideos: 25,
  videos: 100,
  seriesPoints: 400,
  seriesMetrics: 6,
  retentionPoints: 200,
  trafficDetails: 100,
  audienceRows: 50,
  comments: 50,
  commentChars: 1000,
  runs: 50,
  breakdowns: 12,
  lists: 30,
} as const;

const DAY = "^\\d{4}-\\d{2}-\\d{2}$";
const METRIC_KEY = "^[A-Z][A-Z0-9_]{0,63}$";

const p = {
  channel: {
    type: "string",
    minLength: 1,
    maxLength: 64,
    pattern: "^[A-Za-z0-9_@.-]+$",
    description:
      "Channel id (starts with UC) or alias, as yt_list_channels gives them. Optional when only one channel is stored.",
  },
  video: {
    type: "string",
    pattern: "^[A-Za-z0-9_-]{11}$",
    description: "An 11-character video id, as yt_list_videos gives them.",
  },
  days: {
    type: "integer",
    minimum: 1,
    maximum: MAX_DAYS,
    description:
      "The last N days up to the newest captured day (default 28). Studio's own presets are 7, 28, 90 and 365.",
  },
  start: {
    type: "string",
    pattern: DAY,
    format: "date",
    description: "First day of a custom period, YYYY-MM-DD, with end. Replaces days.",
  },
  end: {
    type: "string",
    pattern: DAY,
    format: "date",
    description: "Last day of a custom period, YYYY-MM-DD, inclusive.",
  },
} satisfies Record<string, JsonSchema>;

const schema = (properties: Record<string, JsonSchema>, required: string[] = []): ObjectSchema => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

type VideoInfo = Pick<VideoRow, "id" | "channelId" | "title" | "kind" | "publishedAt" | "durationS">;

const channelBrief = (c: ChannelRow) => ({ id: c.id, alias: c.alias, title: c.title, handle: c.handle });

function pickChannel(db: Db, arg: unknown): ChannelRow {
  if (typeof arg === "string") {
    const c = getChannel(db, arg);
    if (!c)
      throw new ToolError(`Unknown channel "${arg}". Call yt_list_channels for the stored channels' ids and aliases.`);
    return c;
  }
  const all = listChannels(db);
  if (all.length === 1) return all[0] as ChannelRow;
  if (!all.length)
    throw new ToolError(
      "No channel is stored yet. The user has to run `plaudo-yt login` and `plaudo-yt capture` in a terminal first.",
    );
  throw new ToolError(
    `Several channels are stored; pass channel (one of ${all.map((c) => c.alias ?? c.id).join(", ")}). yt_list_channels lists them.`,
  );
}

function pickVideo(db: Db, id: string): VideoRow {
  const v = getVideo(db, id);
  if (!v)
    throw new ToolError(`Unknown video "${id}". Call yt_list_videos (it can search titles) for the stored video ids.`);
  return v;
}

const periodOut = (p: Period) => ({ from: p.from, to: p.to, days: p.days, previous: p.previous });

function noData(what: string): never {
  throw new ToolError(
    `No daily numbers are stored for ${what} yet, so there is no period to read. Check yt_capture_status.`,
  );
}

/** Change against the previous period for every metric in either summary. */
function compare(m: Metrics, current: MetricMap, previous: MetricMap | null) {
  const keys = [...new Set([...Object.keys(current), ...Object.keys(previous ?? {})])].sort();
  return Object.fromEntries(
    keys.map((k) => [k, change(m.value(k, current[k]), previous ? m.value(k, previous[k]) : null)] as const),
  );
}

/** Daily points grouped into weeks (Monday first) or months, each summed the way the overview sums a range. */
function bucket(daily: DailyPoint[], metrics: MetricInfo[], granularity: string, from: string, to: string) {
  if (granularity === "day") return daily.map((d) => ({ start: d.day, end: d.day, days: 1, values: d.values }));
  const groups = new Map<string, DailyPoint[]>();
  for (const d of daily) {
    let key: string;
    if (granularity === "week") {
      const weekday = (new Date(`${d.day}T00:00:00Z`).getUTCDay() + 6) % 7;
      key = addDays(d.day, -weekday);
    } else key = `${d.day.slice(0, 7)}-01`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  return [...groups.entries()].map(([key, points]) => {
    const end = granularity === "week" ? addDays(key, 6) : addDays(`${addDays(key, 32).slice(0, 7)}-01`, -1);
    const s = summarize(points, metrics, key < from ? from : key, end > to ? to : end);
    return { start: s.from, end: s.to, days: s.daysWithData, values: s.values };
  });
}

function retentionKeyPoints(points: { position: number; pct: number }[], durationS: number | null) {
  const length = durationS ?? points.at(-1)?.position ?? 0;
  const at = (fraction: number) => {
    if (!points.length || length <= 0) return null;
    const target = fraction * length;
    let best = points[0] as { position: number; pct: number };
    for (const pt of points) if (Math.abs(pt.position - target) < Math.abs(best.position - target)) best = pt;
    return Math.round(best.pct * 10) / 10;
  };
  return { at25Percent: at(0.25), at50Percent: at(0.5), at75Percent: at(0.75), atEnd: at(1) };
}

function downsample<T>(list: T[], n: number): T[] {
  if (list.length <= n) return list;
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(list[Math.round((i * (list.length - 1)) / (n - 1))] as T);
  return out;
}

function commentOut(c: CommentRow, omitNames: boolean) {
  return {
    id: c.id,
    ...(omitNames ? {} : { author: c.authorName }),
    byChannel: c.ownerAuthored,
    ...truncateText(c.text, CAPS.commentChars),
    likes: c.likeCount,
    hearted: c.hearted,
    likedByChannel: c.liked,
    edited: c.edited,
    hasImage: c.hasAttachment,
    publishedAt: c.publishedAt,
    publishedText: c.publishedText,
    firstSeenAt: c.firstSeenAt,
  };
}

/** The read-only tools over the local database, in the order `tools/list` gives them. */
export function analyticsTools(ctx: ToolContext): ToolDefinition[] {
  const now = () => (ctx.now ? ctx.now() : new Date());

  const tools: Omit<ToolDefinition, "annotations">[] = [
    {
      name: "yt_list_channels",
      title: "List channels",
      description:
        "Lists the YouTube channels whose Studio analytics are stored on this computer: id, alias, title, handle, number of stored videos, and when each was last captured. Call this first to learn the channel ids and aliases the other tools take, and how old the data is.",
      inputSchema: schema({}),
      run() {
        const db = ctx.db();
        const at = now();
        const channels = channelList(db)
          .slice(0, CAPS.channels)
          .map((c) => {
            const f = freshness(db, c.id, at);
            return {
              ...channelBrief(c),
              videoCount: c.videoCount,
              capturedAt: f.capturedAt,
              dataThrough: f.dataThrough,
              lastRun: f.lastRun,
            };
          });
        return { now: at.toISOString(), count: channels.length, channels };
      },
    },
    {
      name: "yt_channel_overview",
      title: "Channel overview for a period",
      description:
        "Headline numbers of a channel for a period (views, watch time in hours, subscribers, impressions, click-through rate, average view duration and the rest that were captured), each with the previous period of the same length and the change, plus the channel's lifetime totals and its top videos in the period. Periods end on the newest captured day unless start and end are given.",
      inputSchema: schema({
        channel: p.channel,
        days: p.days,
        start: p.start,
        end: p.end,
        top: { type: "integer", minimum: 0, maximum: CAPS.topVideos, description: "How many top videos (default 10)." },
        topBy: {
          type: "string",
          pattern: METRIC_KEY,
          description: "Metric key that ranks the top videos (default EXTERNAL_VIEWS; see yt_describe_metrics).",
        },
      }),
      run(args) {
        const db = ctx.db();
        const ch = pickChannel(db, args.channel);
        const span = dailySpan(db, "CHANNEL", ch.id);
        const period = resolvePeriod(args, span.last);
        if (!period) noData(`channel ${ch.alias ?? ch.id}`);
        const metrics = listMetrics(db);
        const m = new Metrics(db);
        const overview = channelOverview(db, ch.id, { from: period.from, to: period.to });
        let daily = overview?.daily ?? [];
        let prevDaily = dailySeries(db, "CHANNEL", ch.id, period.previous);
        let source = "channel";
        if (!daily.length) {
          const sums = videoSumDaily(db, ch.id, period);
          if (sums.length) {
            daily = sums;
            prevDaily = videoSumDaily(db, ch.id, period.previous);
            source = "sum_of_videos";
          }
        }
        const current = summarize(daily, metrics, period.from, period.to);
        const previous = prevDaily.length
          ? summarize(prevDaily, metrics, period.previous.from, period.previous.to)
          : null;
        const topBy = (args.topBy as string | undefined) ?? VIEWS;
        const top = (args.top as number | undefined) ?? 10;
        const lifetime = (overview?.totals ?? []).find((t) => t.period === "lifetime") ?? null;
        return {
          channel: { ...channelBrief(ch), videoCount: overview?.videoCount ?? 0 },
          period: periodOut(period),
          dailySource: source,
          daysWithData: current.daysWithData,
          previousDaysWithData: previous?.daysWithData ?? 0,
          totals: compare(m, current.values, previous?.values ?? null),
          lifetime: lifetime ? { asOf: lifetime.snapshotDate, values: m.map(lifetime.values) } : null,
          topBy,
          topVideos: topVideos(db, ch.id, { from: period.from, to: period.to, metric: topBy, limit: top }).map((v) => ({
            videoId: v.videoId,
            title: v.title,
            kind: v.kind,
            publishedAt: v.publishedAt,
            durationSeconds: v.durationS,
            daysWithData: v.days,
            values: m.map(v.values),
          })),
          units: m.units(),
          freshness: freshness(db, ch.id, now()),
        };
      },
    },
    {
      name: "yt_daily_series",
      title: "Daily numbers of a channel or a video",
      description:
        "Day-by-day values of one to six metrics for a channel, or for one video when video is given, over a period. granularity week or month sums the days (rates such as click-through rate are weighted, not added). Use it for trends, spikes and comparisons over time. At most 400 points: pick week or month for long periods.",
      inputSchema: schema({
        channel: p.channel,
        video: p.video,
        metrics: {
          type: "array",
          items: { type: "string", pattern: METRIC_KEY },
          minItems: 1,
          maxItems: CAPS.seriesMetrics,
          uniqueItems: true,
          description: 'Metric keys (default ["EXTERNAL_VIEWS"]); yt_describe_metrics lists them.',
        },
        days: p.days,
        start: p.start,
        end: p.end,
        granularity: { type: "string", enum: ["day", "week", "month"], description: "Default day." },
      }),
      run(args) {
        const db = ctx.db();
        const m = new Metrics(db);
        const keys = (args.metrics as string[] | undefined) ?? [VIEWS];
        const unknown = keys.filter((k) => !m.known.has(k));
        if (unknown.length)
          throw new ToolError(
            `Unknown metric ${unknown.join(", ")}. Call yt_describe_metrics for the stored metric keys.`,
          );
        const video = typeof args.video === "string" ? pickVideo(db, args.video) : null;
        const ch = video ? (getChannel(db, video.channelId) as ChannelRow) : pickChannel(db, args.channel);
        if (video && typeof args.channel === "string" && pickChannel(db, args.channel).id !== video.channelId)
          throw new ToolError(`Video ${video.id} belongs to another channel.`);
        const span = dailySpan(db, video ? "VIDEO" : "CHANNEL", video ? video.id : ch.id);
        const period = resolvePeriod(args, span.last);
        if (!period) noData(video ? `video ${video.id}` : `channel ${ch.alias ?? ch.id}`);
        const granularity = (args.granularity as string | undefined) ?? "day";
        let daily = dailySeries(db, video ? "VIDEO" : "CHANNEL", video ? video.id : ch.id, period);
        let source = video ? "video" : "channel";
        if (!video && !daily.length) {
          daily = videoSumDaily(db, ch.id, period);
          source = "sum_of_videos";
        }
        const metrics = listMetrics(db);
        const buckets = bucket(daily, metrics, granularity, period.from, period.to);
        if (buckets.length > CAPS.seriesPoints)
          throw new ToolError(
            `That is ${buckets.length} points; at most ${CAPS.seriesPoints} fit in one answer. Use granularity week or month, or a shorter period.`,
          );
        const total = summarize(daily, metrics, period.from, period.to);
        return {
          scope: video
            ? { type: "video", id: video.id, title: video.title, channelId: ch.id }
            : { type: "channel", ...channelBrief(ch) },
          source,
          period: periodOut(period),
          granularity,
          metrics: keys,
          daysWithData: total.daysWithData,
          note: "Days without stored numbers are left out, not zero.",
          points: buckets.map((b) => ({
            ...(granularity === "day" ? { day: b.start } : { start: b.start, end: b.end, daysWithData: b.days }),
            values: m.map(b.values, keys),
          })),
          periodTotals: m.map(
            total.values,
            keys.filter((k) => k in total.values),
          ),
          units: m.units(),
          freshness: freshness(db, ch.id, now()),
        };
      },
    },
    {
      name: "yt_list_videos",
      title: "List videos with their numbers",
      description:
        "The channel's stored videos with views, watch time (hours), impressions and click-through rate. Without a period the numbers are lifetime totals from the newest capture; with days or start and end they are sums of the daily numbers in that period (no click-through rate then), which answers questions such as which videos grew most. Search matches titles; sort, kind, limit and offset page through the list.",
      inputSchema: schema({
        channel: p.channel,
        search: { type: "string", minLength: 1, maxLength: 100, description: "Case-insensitive text in the title." },
        kind: { type: "string", enum: ["video", "short", "live", "unknown"], description: "Only this kind." },
        sort: {
          type: "string",
          enum: ["published", "views", "watch_time", "impressions", "ctr", "title"],
          description: "Default: published (newest first) for lifetime numbers, views for a period.",
        },
        days: p.days,
        start: p.start,
        end: p.end,
        limit: { type: "integer", minimum: 1, maximum: CAPS.videos, description: "Default 20." },
        offset: { type: "integer", minimum: 0, maximum: 100000, description: "Default 0." },
      }),
      run(args) {
        const db = ctx.db();
        const ch = pickChannel(db, args.channel);
        const m = new Metrics(db);
        const byPeriod = args.days !== undefined || args.start !== undefined || args.end !== undefined;
        const period = byPeriod ? resolvePeriod(args, dailySpan(db, "CHANNEL", ch.id).last) : null;
        if (byPeriod && !period) noData(`channel ${ch.alias ?? ch.id}`);
        const sort = (args.sort as string | undefined) ?? (period ? "views" : "published");
        const sortKey: Record<string, string> = {
          views: VIEWS,
          watch_time: WATCH_TIME,
          impressions: "VIDEO_THUMBNAIL_IMPRESSIONS",
          ctr: "VIDEO_THUMBNAIL_IMPRESSIONS_VTR",
        };
        const headline = [VIEWS, WATCH_TIME, "VIDEO_THUMBNAIL_IMPRESSIONS", "VIDEO_THUMBNAIL_IMPRESSIONS_VTR"];
        let rows: (VideoInfo & { values: MetricMap; asOf: string | null })[];
        if (period) {
          const sums = new Map(topVideos(db, ch.id, { from: period.from, to: period.to }).map((v) => [v.videoId, v]));
          rows = listVideos(db, ch.id).map((v) => ({
            id: v.id,
            channelId: v.channelId,
            title: v.title,
            kind: v.kind,
            publishedAt: v.publishedAt,
            durationS: v.durationS,
            values: sums.get(v.id)?.values ?? {},
            asOf: null,
          }));
        } else
          rows = listVideos(db, ch.id).map((v) => ({
            id: v.id,
            channelId: v.channelId,
            title: v.title,
            kind: v.kind,
            publishedAt: v.publishedAt,
            durationS: v.durationS,
            values: {
              [VIEWS]: v.views,
              [WATCH_TIME]: v.watchTimeMs,
              VIDEO_THUMBNAIL_IMPRESSIONS: v.impressions,
              VIDEO_THUMBNAIL_IMPRESSIONS_VTR: v.ctr,
            },
            asOf: v.snapshotDate,
          }));
        if (typeof args.kind === "string") rows = rows.filter((r) => r.kind === args.kind);
        if (typeof args.search === "string") {
          const q = args.search.toLowerCase();
          rows = rows.filter((r) => (r.title ?? "").toLowerCase().includes(q));
        }
        if (sort === "title") rows.sort((a, b) => (a.title ?? "").localeCompare(b.title ?? ""));
        else if (sort !== "published") {
          const k = sortKey[sort] as string;
          rows.sort((a, b) => (b.values[k] ?? -1) - (a.values[k] ?? -1) || a.id.localeCompare(b.id));
        }
        const offset = (args.offset as number | undefined) ?? 0;
        const limit = (args.limit as number | undefined) ?? 20;
        const page = rows.slice(offset, offset + limit);
        return {
          channel: channelBrief(ch),
          basis: period ? "period_sums" : "lifetime_totals",
          ...(period ? { period: periodOut(period) } : {}),
          sort,
          total: rows.length,
          offset,
          returned: page.length,
          videos: page.map((r) => ({
            id: r.id,
            title: r.title,
            kind: r.kind,
            publishedAt: r.publishedAt,
            durationSeconds: r.durationS,
            ...(period ? {} : { asOf: r.asOf }),
            values: m.map(r.values, period ? headline.slice(0, 3) : headline),
          })),
          units: m.units(),
          freshness: freshness(db, ch.id, now()),
        };
      },
    },
    {
      name: "yt_video_summary",
      title: "One video's summary",
      description:
        "Everything important about one video: its details, lifetime totals, the numbers of a period with the change against the previous period, its breakdowns (traffic sources, geography, devices, age and so on, top rows each), retention key points and stored comment counts.",
      inputSchema: schema({ video: p.video, days: p.days, start: p.start, end: p.end }, ["video"]),
      run(args) {
        const db = ctx.db();
        const v = pickVideo(db, args.video as string);
        const m = new Metrics(db);
        const metrics = listMetrics(db);
        const span = dailySpan(db, "VIDEO", v.id);
        const period = resolvePeriod(args, span.last);
        let periodPart: Record<string, unknown> | null = null;
        if (period) {
          const current = summarize(dailySeries(db, "VIDEO", v.id, period), metrics, period.from, period.to);
          const prevDaily = dailySeries(db, "VIDEO", v.id, period.previous);
          const previous = prevDaily.length
            ? summarize(prevDaily, metrics, period.previous.from, period.previous.to)
            : null;
          periodPart = {
            period: periodOut(period),
            daysWithData: current.daysWithData,
            totals: compare(m, current.values, previous?.values ?? null),
          };
        }
        const totals = latestTotals(db, "VIDEO", v.id);
        const cut = truncatedBreakdowns(db, "VIDEO", v.id);
        const breakdowns = latestBreakdowns(db, "VIDEO", v.id)
          .slice(0, CAPS.breakdowns)
          .map((b) => {
            const sum = b.rows.reduce((s, r) => s + (r.values[VIEWS] ?? 0), 0);
            return {
              dimension: b.dimension,
              label: DIMENSION_LABELS[b.dimension] ?? b.dimension,
              period: b.period,
              asOf: b.snapshotDate,
              rows: b.rows.length,
              truncated: cut.has(`${b.dimension}\u0000${b.period}`),
              top: b.rows.slice(0, 5).map((r) => ({
                value: r.value,
                label: b.dimension === "TRAFFIC_SOURCE_TYPE" ? (r.label ?? trafficSourceInfo(r.value).label) : r.label,
                views: r.values[VIEWS] ?? null,
                viewsSharePercent: percentOf(r.values[VIEWS], sum),
              })),
            };
          });
        const curve = retentionCurve(db, v.id);
        const comments = channelComments(db, v.channelId, { videoId: v.id, limit: 1 }).summary;
        return {
          video: {
            id: v.id,
            channelId: v.channelId,
            title: v.title,
            kind: v.kind,
            privacy: v.privacy,
            publishedAt: v.publishedAt,
            durationSeconds: v.durationS,
          },
          lifetime: (() => {
            const t = totals.find((x) => x.period === "lifetime");
            return t ? { asOf: t.snapshotDate, values: m.map(t.values) } : null;
          })(),
          otherTotals: totals
            .filter((t) => t.period !== "lifetime")
            .slice(0, 5)
            .map((t) => ({
              period: t.period,
              from: t.rangeStart,
              to: t.rangeEnd,
              asOf: t.snapshotDate,
              values: m.map(t.values),
            })),
          ...(periodPart ?? { period: null, note: "No daily numbers are stored for this video." }),
          breakdowns,
          retention: curve
            ? {
                asOf: curve.snapshotDate,
                points: curve.points.length,
                watchingPercent: retentionKeyPoints(curve.points, curve.durationS),
                more: "yt_retention_curve has the whole curve",
              }
            : null,
          comments: {
            byViewers: comments.comments,
            viewerThreads: comments.threads,
            answered: comments.answered,
            unanswered: comments.unanswered,
            more: "yt_comments with this video id reads them",
          },
          units: m.units(),
          freshness: freshness(db, v.channelId, now()),
        };
      },
    },
    {
      name: "yt_retention_curve",
      title: "A video's audience retention curve",
      description:
        "The audience retention curve of one video: for positions through the video (in seconds and as a share of its length), the percent of viewers still watching, from the newest capture or the capture day given. points downsamples the curve evenly (default 50, at most 200). Values above 100 near the start mean rewatching.",
      inputSchema: schema(
        {
          video: p.video,
          points: { type: "integer", minimum: 2, maximum: CAPS.retentionPoints, description: "Default 50." },
          snapshot: {
            type: "string",
            pattern: DAY,
            format: "date",
            description: "A capture day (YYYY-MM-DD) to read instead of the newest.",
          },
        },
        ["video"],
      ),
      run(args) {
        const db = ctx.db();
        const v = pickVideo(db, args.video as string);
        const snapshots = retentionSnapshots(db, v.id).map((s) => s.snapshotDate);
        const curve = retentionCurve(
          db,
          v.id,
          typeof args.snapshot === "string" ? { snapshotDate: args.snapshot } : {},
        );
        if (!curve)
          throw new ToolError(
            typeof args.snapshot === "string" && snapshots.length
              ? `No retention curve was captured on ${args.snapshot}; capture days with one: ${snapshots.slice(0, 20).join(", ")}.`
              : `No retention curve is stored for video ${v.id}. Studio shows one only for videos with enough views, and only a quick, standard or full capture reads it.`,
          );
        const length = curve.durationS ?? curve.points.at(-1)?.position ?? 0;
        const pts = downsample(curve.points, (args.points as number | undefined) ?? 50);
        return {
          video: { id: v.id, title: v.title, kind: v.kind, durationSeconds: v.durationS },
          asOf: curve.snapshotDate,
          capturedDays: snapshots.slice(0, 20),
          storedPoints: curve.points.length,
          returnedPoints: pts.length,
          keyPoints: retentionKeyPoints(curve.points, curve.durationS),
          points: pts.map((pt) => ({
            positionSeconds: Math.round(pt.position * 10) / 10,
            positionPercent: length > 0 ? Math.round((pt.position / length) * 1000) / 10 : null,
            watchingPercent: Math.round(pt.pct * 10) / 10,
          })),
          units: {
            positionSeconds: "seconds",
            positionPercent: "percent of the video's length",
            watchingPercent: "percent of viewers still watching",
          },
          freshness: freshness(db, v.channelId, now()),
        };
      },
    },
    {
      name: "yt_traffic_sources",
      title: "Traffic sources",
      description:
        "Where views came from (YouTube search, suggested videos, browse features, external sites, Shorts feed and so on) for a channel, or for one video when video is given: views, watch time, impressions and click-through rate per source, with each source's share of views. Sources with hasDetails have detail rows in yt_traffic_source_details.",
      inputSchema: schema({
        channel: p.channel,
        video: p.video,
        period: {
          type: "string",
          pattern: "^[A-Za-z0-9_.-]{1,40}$",
          description:
            "A stored period label such as lifetime or 28d; default the newest one captured. The answer lists the available ones.",
        },
      }),
      run(args) {
        const db = ctx.db();
        const video = typeof args.video === "string" ? pickVideo(db, args.video) : null;
        const ch = video ? (getChannel(db, video.channelId) as ChannelRow) : pickChannel(db, args.channel);
        const type = video ? "VIDEO" : "CHANNEL";
        const id = video ? video.id : ch.id;
        const m = new Metrics(db);
        const periods = latestBreakdowns(db, type, id, { dimensions: ["TRAFFIC_SOURCE_TYPE"] }).map((b) => b.period);
        const t = trafficSources(db, type, id, typeof args.period === "string" ? { period: args.period } : {});
        if (!t.sources.length && !Object.keys(t.details).length)
          throw new ToolError(
            typeof args.period === "string" && periods.length
              ? `No traffic sources are stored for period ${args.period}; stored periods: ${periods.join(", ")}.`
              : `No traffic sources are stored for this ${video ? "video" : "channel"} yet.${video ? "" : " Each video may have its own: pass video, or read yt_traffic_source_details, which can sum the videos' detail tables."}`,
          );
        const total = t.sources.reduce((s, r) => s + (r.views ?? 0), 0);
        const detailTypes = new Set(Object.keys(t.details));
        if (!video) for (const k of Object.keys(channelTrafficDetails(db, ch.id).details)) detailTypes.add(k);
        return {
          scope: video
            ? { type: "video", id: video.id, title: video.title, channelId: ch.id }
            : { type: "channel", ...channelBrief(ch) },
          period: t.period,
          asOf: t.snapshotDate,
          availablePeriods: periods,
          sources: t.sources.slice(0, 40).map((s) => ({
            sourceType: s.sourceType,
            label: trafficSourceInfo(s.sourceType).label,
            viewsSharePercent: percentOf(s.views, total),
            hasDetails: detailTypes.has(s.sourceType),
            values: m.map(s.values),
          })),
          units: m.units(),
          freshness: freshness(db, ch.id, now()),
        };
      },
    },
    {
      name: "yt_traffic_source_details",
      title: "Detail rows of one traffic source",
      description:
        "The detail rows behind one traffic source, best first: the search terms for YT_SEARCH, the suggesting videos for YT_RELATED, the sites for EXT_URL, playlists, channel pages, hashtags and so on, with views and watch time. For a channel without its own detail tables the rows are sums of the per-video tables, which Studio caps, so they are lower bounds (lowerBound says so).",
      inputSchema: schema(
        {
          channel: p.channel,
          video: p.video,
          source: {
            type: "string",
            pattern: METRIC_KEY,
            description: "A source type from yt_traffic_sources, such as YT_SEARCH.",
          },
          period: {
            type: "string",
            pattern: "^[A-Za-z0-9_.-]{1,40}$",
            description: "A stored period label; default the newest.",
          },
          limit: { type: "integer", minimum: 1, maximum: CAPS.trafficDetails, description: "Default 25." },
        },
        ["source"],
      ),
      run(args) {
        const db = ctx.db();
        const video = typeof args.video === "string" ? pickVideo(db, args.video) : null;
        const ch = video ? (getChannel(db, video.channelId) as ChannelRow) : pickChannel(db, args.channel);
        const source = args.source as string;
        const period = typeof args.period === "string" ? { period: args.period } : {};
        const m = new Metrics(db);
        let rows: (TrafficDetailRow & { videos?: number })[] = [];
        let basis = "table";
        let usedPeriod: string | null = null;
        let asOf: string | null = null;
        let truncated = false;
        let available: string[] = [];
        if (video) {
          const t = trafficSources(db, "VIDEO", video.id, period);
          rows = t.details[source] ?? [];
          usedPeriod = t.period;
          asOf = t.snapshotDate;
          available = Object.keys(t.details);
          truncated =
            !!t.period && truncatedDetailSources(db, { entityType: "VIDEO", entityId: video.id }, t.period).has(source);
        } else {
          const t = trafficSources(db, "CHANNEL", ch.id, period);
          rows = t.details[source] ?? [];
          usedPeriod = t.period;
          asOf = t.snapshotDate;
          available = Object.keys(t.details);
          if (rows.length)
            truncated =
              !!t.period &&
              truncatedDetailSources(db, { entityType: "CHANNEL", entityId: ch.id }, t.period).has(source);
          else {
            const sums = channelTrafficDetails(db, ch.id, period);
            available = [...new Set([...available, ...Object.keys(sums.details)])];
            rows = sums.details[source] ?? [];
            if (rows.length) {
              basis = "sum_of_video_tables";
              usedPeriod = sums.period;
              asOf = null;
              truncated =
                !!sums.period && truncatedDetailSources(db, { channelVideos: ch.id }, sums.period).has(source);
            }
          }
        }
        if (!rows.length)
          throw new ToolError(
            `No detail rows are stored for ${source}${usedPeriod ? ` in period ${usedPeriod}` : ""}. ${available.length ? `Sources with detail rows: ${available.sort().join(", ")}.` : "No source has detail rows yet; a standard or full capture reads them."}`,
          );
        const own = videoDurations(db);
        const info = trafficSourceInfo(source);
        const limit = (args.limit as number | undefined) ?? 25;
        return {
          scope: video
            ? { type: "video", id: video.id, title: video.title, channelId: ch.id }
            : { type: "channel", ...channelBrief(ch) },
          source: { type: source, label: info.label, detailKind: info.detailKind },
          period: usedPeriod,
          asOf,
          basis,
          lowerBound: basis === "sum_of_video_tables",
          truncated,
          total: rows.length,
          returned: Math.min(rows.length, limit),
          rows: rows.slice(0, limit).map((r) => ({
            rank: r.rank,
            detail: r.detail,
            label: r.label,
            kind: r.detailKind,
            ...(r.detailKind === "video" ? { ownVideo: own.has(r.detail) } : {}),
            ...(r.videos !== undefined ? { fromVideos: r.videos } : {}),
            values: m.map(r.values),
          })),
          units: m.units(),
          freshness: freshness(db, ch.id, now()),
        };
      },
    },
    {
      name: "yt_audience",
      title: "Audience",
      description:
        "Who watches the channel and when, as the dashboard's Audience view shows it: breakdowns by geography, age, gender, device, subscription status and the other dimensions captured; Studio's audience list cards (returning and new viewers, top geographies, channels and videos the audience also watches, and so on); and the hours when viewers are on YouTube (levels 1 to 4, 4 busiest, in the time zone the card states). section limits the answer to one part; dimension or card to one table.",
      inputSchema: schema({
        channel: p.channel,
        section: { type: "string", enum: ["all", "breakdowns", "lists", "online_times"], description: "Default all." },
        dimension: {
          type: "string",
          pattern: METRIC_KEY,
          description: "Only this breakdown, such as COUNTRY or VIEWER_AGE.",
        },
        card: {
          type: "string",
          pattern: "^[a-z0-9_.]{1,80}$",
          description: "Only this list card, by its key from a previous answer.",
        },
        limit: { type: "integer", minimum: 1, maximum: CAPS.audienceRows, description: "Rows per table (default 10)." },
      }),
      run(args) {
        const db = ctx.db();
        const ch = pickChannel(db, args.channel);
        const section = (args.section as string | undefined) ?? "all";
        const limit = (args.limit as number | undefined) ?? 10;
        const m = new Metrics(db);
        const out: Record<string, unknown> = { channel: channelBrief(ch) };
        if (section === "all" || section === "breakdowns") {
          const all = latestBreakdowns(db, "CHANNEL", ch.id).filter((b) => b.dimension !== "TRAFFIC_SOURCE_TYPE");
          const dims = [...new Set(all.map((b) => b.dimension))];
          if (typeof args.dimension === "string" && !dims.includes(args.dimension))
            throw new ToolError(
              `No ${args.dimension} breakdown is stored for this channel. Stored: ${dims.join(", ") || "none"}.`,
            );
          const cut = truncatedBreakdowns(db, "CHANNEL", ch.id);
          out.breakdowns = all
            .filter((b) => typeof args.dimension !== "string" || b.dimension === args.dimension)
            .slice(0, CAPS.breakdowns)
            .map((b) => {
              const sum = b.rows.reduce((s, r) => s + (r.values[VIEWS] ?? 0), 0);
              return {
                dimension: b.dimension,
                label: DIMENSION_LABELS[b.dimension] ?? b.dimension,
                period: b.period,
                from: b.rangeStart,
                to: b.rangeEnd,
                asOf: b.snapshotDate,
                truncated: cut.has(`${b.dimension}\u0000${b.period}`),
                rowsStored: b.rows.length,
                rows: b.rows.slice(0, limit).map((r) => ({
                  value: r.value,
                  label: r.label,
                  viewsSharePercent: percentOf(r.values[VIEWS], sum),
                  values: m.map(r.values),
                })),
              };
            });
        }
        const audience =
          section === "all" || section === "lists" || section === "online_times" ? channelAudience(db, ch.id) : null;
        if (audience && (section === "all" || section === "lists")) {
          if (typeof args.card === "string" && !audience.lists.some((l) => l.cardKey === args.card))
            throw new ToolError(
              `No list card ${args.card} is stored. Stored cards: ${[...new Set(audience.lists.map((l) => l.cardKey))].join(", ") || "none"}.`,
            );
          out.lists = audience.lists
            .filter((l) => typeof args.card !== "string" || l.cardKey === args.card)
            .slice(0, CAPS.lists)
            .map((l) => ({
              tab: l.tab,
              card: l.cardKey,
              variant: l.variant,
              title: l.label,
              subtitle: l.sublabel,
              metric: l.metric,
              studioPeriod: l.timePeriod,
              asOf: l.snapshotDate,
              rowsStored: l.rows.length,
              rows: l.rows.slice(0, limit).map((r) => ({
                title: r.title,
                subtitle: r.subtitle,
                kind: r.itemKind,
                id: r.itemId,
                ownVideo: r.own,
                value: r.value,
                valueText: r.valueText,
                sharePercent: sharePercent(r.share),
              })),
            }));
        }
        if (audience && (section === "all" || section === "online_times")) {
          const a = audience.activity;
          out.onlineTimes = a
            ? {
                asOf: a.snapshotDate,
                capturedAt: a.capturedAt,
                utcOffsetMinutes: a.utcOffsetMinutes,
                timezoneText: a.timezoneText,
                levels: "1 to 4, 4 is the busiest; hours 0 to 23",
                days: a.days.map((d) => ({
                  weekday: d.weekday,
                  label: d.label,
                  byHour: Array.from(
                    { length: 24 },
                    (_, h) => a.cells.find((c) => c.weekday === d.weekday && c.hour === h)?.level ?? null,
                  ),
                })),
                busiest: a.cells.filter((c) => c.level === 4).map((c) => ({ weekday: c.weekday, hour: c.hour })),
              }
            : null;
        }
        return { ...out, units: m.units(), freshness: freshness(db, ch.id, now()) };
      },
    },
    {
      name: "yt_comments",
      title: "Comments",
      description:
        "Comments viewers left on the channel's videos, Shorts and posts as last captured, newest first, with the channel's replies: one video, a period, text search, questions only or threads the channel has not answered. Dates are estimates from Studio's relative times. Set omitAuthorNames to leave commenters' names out of the answer. Comments are only read: this tool cannot reply, like, heart or moderate.",
      inputSchema: schema({
        channel: p.channel,
        video: {
          type: "string",
          pattern: "^[A-Za-z0-9_-]{1,64}$",
          description: "Only comments on this video or post id.",
        },
        search: {
          type: "string",
          minLength: 1,
          maxLength: 100,
          description: "Text in the comment, a reply or an author name (literal, case-insensitive).",
        },
        unanswered: { type: "boolean", description: "Only viewers' threads without a reply by the channel." },
        questions: { type: "boolean", description: "Only top comments that hold a question mark." },
        days: {
          ...p.days,
          minimum: 0,
          description: "The last N days up to the newest comment (default 28, 0 for every stored comment).",
        },
        start: p.start,
        end: p.end,
        limit: { type: "integer", minimum: 1, maximum: CAPS.comments, description: "Threads (default 20)." },
        offset: { type: "integer", minimum: 0, maximum: 100000, description: "Default 0." },
        includeReplies: { type: "boolean", description: "Default true." },
        omitAuthorNames: { type: "boolean", description: "Leave commenter names out. Default false." },
      }),
      run(args) {
        const db = ctx.db();
        const ch = pickChannel(db, args.channel);
        const span = commentSpan(db, ch.id);
        let from: string | undefined;
        let to: string | undefined;
        if (args.start !== undefined || args.end !== undefined || (args.days !== undefined && args.days !== 0)) {
          const period = resolvePeriod(args, span.last);
          if (period) ({ from, to } = period);
        } else if (args.days === undefined && span.last) {
          to = span.last;
          from = addDays(span.last, -27);
        }
        const limit = (args.limit as number | undefined) ?? 20;
        const omit = args.omitAuthorNames === true;
        const replies = args.includeReplies !== false;
        const r = channelComments(db, ch.id, {
          ...(typeof args.video === "string" ? { videoId: args.video } : {}),
          ...(from && to ? { from, to } : {}),
          ...(typeof args.search === "string" ? { search: args.search } : {}),
          unanswered: args.unanswered === true,
          questions: args.questions === true,
          limit,
          offset: (args.offset as number | undefined) ?? 0,
        });
        if (typeof args.video === "string" && !r.videos.some((v) => v.id === args.video))
          throw new ToolError(
            `No comments are stored on "${args.video}". ${r.videos.length ? "Call yt_comments without video to see which videos have comments, or yt_list_videos for video ids." : "No comments are stored for this channel yet; a quick, standard or full capture reads them."}`,
          );
        const titles = new Map(r.videos.map((v) => [v.id, v.title]));
        return {
          channel: channelBrief(ch),
          range: from && to ? { from, to, days: daysBetween(from, to) + 1 } : "all stored comments",
          storedSpan: r.span,
          capturedAt: r.capturedAt,
          summary: {
            comments: r.summary.comments,
            threads: r.summary.threads,
            replies: r.summary.replies,
            answered: r.summary.answered,
            unanswered: r.summary.unanswered,
            answeredPercent: sharePercent(r.summary.shareAnswered),
          },
          total: r.total,
          returned: r.threads.length,
          threads: r.threads.map((t) => ({
            ...commentOut(t, omit),
            on: {
              id: t.videoId,
              title: t.videoId ? (titles.get(t.videoId) ?? t.videoTitle) : null,
              kind: t.contentKind,
            },
            replyCount: t.replyCount,
            answered: t.answered,
            ...(replies ? { replies: t.replies.slice(0, 10).map((x) => commentOut(x, omit)) } : {}),
          })),
          freshness: freshness(db, ch.id, now()),
        };
      },
    },
    {
      name: "yt_capture_status",
      title: "Capture runs and data freshness",
      description:
        "How old the stored numbers are: per channel the newest finished capture, the newest day with daily numbers and when comments were last read, plus the latest capture runs with their status, preset, requests, failed and cut-off tasks. Call it before answering about recent days. This server cannot start a capture: the user runs `plaudo-yt capture` or uses the dashboard.",
      inputSchema: schema({
        channel: p.channel,
        limit: { type: "integer", minimum: 1, maximum: CAPS.runs, description: "Runs to list (default 10)." },
      }),
      run(args) {
        const db = ctx.db();
        const at = now();
        const chosen = typeof args.channel === "string" ? [pickChannel(db, args.channel)] : listChannels(db);
        const runs = listRuns(db, {
          limit: (args.limit as number | undefined) ?? 10,
          ...(chosen.length === 1 && typeof args.channel === "string"
            ? { channelId: (chosen[0] as ChannelRow).id }
            : {}),
        });
        return {
          now: at.toISOString(),
          channels: chosen.slice(0, CAPS.channels).map((c) => ({
            ...channelBrief(c),
            freshness: freshness(db, c.id, at),
            commentsCapturedAt: commentsCapturedAt(db, c.id),
          })),
          runs: runs.map((r) => ({
            id: r.id,
            channelId: r.channelId,
            status: r.status,
            trigger: r.trigger,
            preset: r.preset,
            startedAt: r.startedAt,
            finishedAt: r.finishedAt,
            durationSeconds: r.finishedAt
              ? Math.round((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000)
              : null,
            requests: r.requests,
            tasks: r.tasks,
            failedTasks: r.failedTasks,
            truncatedTasks: r.truncatedTasks,
            error: scrubPaths(r.error),
          })),
          statuses:
            "done: finished; partial: finished with failed tasks; needs_login: Studio asked for a sign-in; failed, cancelled; running or planned: not finished",
        };
      },
    },
    {
      name: "yt_describe_metrics",
      title: "Metric keys, labels and units",
      description:
        "The metric keys the other tools take and return (EXTERNAL_VIEWS is views, EXTERNAL_WATCH_TIME is watch time and so on) with Studio's label, the unit answers give them in, and whether period sums add them up; also the breakdown dimensions, traffic source types and the period conventions.",
      inputSchema: schema({}),
      run() {
        const db = ctx.db();
        const m = new Metrics(db);
        return {
          metrics: listMetrics(db).map((x) => ({
            key: x.key,
            label: METRIC_LABELS[x.key] ?? null,
            unit: m.unit(x.key),
            addedUpOverPeriods: isAdditive(x),
          })),
          rates:
            "Click-through rate is weighted by impressions, average view duration is watch time over views, average percentage viewed is weighted by views; none is added up.",
          dimensions: Object.entries(DIMENSION_LABELS).map(([key, label]) => ({ key, label })),
          trafficSources: TRAFFIC_SOURCES.map((s) => ({
            type: s.type,
            label: s.label,
            hasDetails: s.hasDetails,
            detailKind: s.detailKind,
          })),
          periods:
            "days N means the last N days up to the newest captured day; start and end (YYYY-MM-DD, inclusive) give a custom period. Changes compare with the previous period of the same length.",
          conventions:
            "Numbers are plain JSON numbers; watch time is in hours, durations in seconds, rates in percent (5.2 means 5.2%); days are YYYY-MM-DD and times ISO 8601 in UTC. Every answer carries freshness: capturedAt is when the newest finished capture ended, dataThrough the newest day with daily numbers.",
        };
      },
    },
  ];
  return tools.map((t) => ({ ...t, annotations: { title: t.title, ...READ_ONLY } }));
}
