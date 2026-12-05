import { type ChannelInsightTab, INSIGHT_TABS, type InsightTab } from "../catalog/insights.ts";
import { DETAIL_SOURCE_TYPES } from "../catalog/traffic.ts";
import { channelTabRequests } from "../insights/channel-request.ts";
import { type Batch, planBatches } from "../query/batch.ts";
import { dateRange, MAX_PAGE_SIZE, type QuerySpec, trafficSourceRestrict, videoRestrict } from "../query/builder.ts";
import { addDays } from "../util/dates.ts";
import { chunkRange, daysPerChunk, publishStartDay } from "./dates.ts";
import {
  breakdownLookups,
  dailyVideoMetrics,
  detailLookups,
  detailMetrics,
  metricsFor,
  type Preset,
  presetShape,
} from "./presets.ts";

export interface VideoSelection {
  /** Exactly these videos. */
  videos?: string[];
  /** The newest N videos. */
  latest?: number;
  /** Videos published on or after this day. */
  since?: string;
  /** Upper bound on selected videos. */
  maxVideos?: number;
}

export const DEFAULT_MAX_VIDEOS = 20;
/** Requests one run sends at most, unless the caller sets another cap. */
export const DEFAULT_REQUEST_CAP = 300;
/** Quick: most videos never asked for retention that a run adds to its selection. */
export const BACKFILL_VIDEOS = 10;
/** Without `--video`, `--latest` or `--since`: videos published in this many days, else the newest few. */
export const DEFAULT_RECENT_DAYS = 28;
export const DEFAULT_FALLBACK_LATEST = 3;

export interface SelectedVideo {
  id: string;
  /** First day of the video's own ranges ("lifetime" starts here). */
  from: string;
}

/** Everything a run is planned from. Stored on the run, so a resumed run plans the same tasks. */
export interface CaptureScope {
  preset: Preset;
  /** Last day of every range (inclusive), the run's capture day. */
  today: string;
  /** No range starts before this day. */
  floor: string;
  /** `--from/--to`: one custom range instead of lifetime and 28 days, and a fixed daily window. */
  custom: { from: string; to: string } | null;
  selection: VideoSelection;
  /** Rows per request (Studio's maximum by default); smaller pages truncate sooner. */
  pageSize?: number;
  /** Filled in after the video list is read. */
  resolved?: {
    channelDailyFrom: string;
    videoDailyFrom: string;
    videoCount: number;
    selected: SelectedVideo[];
    /** Videos outside the selection that get the insight tabs only, to fill in their retention. Absent on older runs. */
    backfill?: Backfill;
  };
}

/**
 * The videos a run adds for their retention: in `quick` up to 10 that a capture never asked (oldest published first);
 * in `standard` and `full` every video with no stored curve (the never asked first, then the oldest check first). Both
 * stay inside the request cap; `leftOut` counts the candidates that did not fit and wait for a later run.
 */
export interface Backfill {
  reason: "never_asked" | "no_curve";
  videos: SelectedVideo[];
  leftOut: number;
}

/** What the database knows about a video's retention, for the backfill. */
export interface RetentionState extends KnownVideo {
  hasCurve: boolean;
  /** The newest retention check, null when no capture asked. */
  check: { checkedAt: string; outcome: "ok" | "empty" } | null;
}

export interface TaskKey {
  kind: "read:join" | "read:insight" | "read:comments";
  entityType: "CHANNEL" | "VIDEO";
  entityId: string;
  step: string;
  period: string | null;
}

export interface PlannedJoin {
  type: "join";
  task: TaskKey;
  spec: QuerySpec;
  /** Large tables (the daily series): sent a few to a request instead of 25. */
  heavy: boolean;
}

export interface PlannedInsight {
  type: "insight";
  task: TaskKey;
  videoId: string;
  tab: InsightTab;
}

/** One channel analytics tab (overview, content, audience, research) in one request variant. */
export interface PlannedChannelInsight {
  type: "channel_insight";
  task: TaskKey;
  tab: ChannelInsightTab;
  variant: string;
}

/** The channel's comment list, newest first, read page by page up to `maxPages`. */
export interface PlannedComments {
  type: "comments";
  task: TaskKey;
  maxPages: number;
}

export type PlannedItem = PlannedJoin | PlannedInsight | PlannedChannelInsight | PlannedComments;

export const COMMENTS_STEP = "comments";

/** Step name of a channel tab task: `insight:<tab>`, plus `:<variant>` for a variant other than the default. */
export const channelTabStep = (tab: ChannelInsightTab, variant: string): string =>
  variant === "default" ? `insight:${tab}` : `insight:${tab}:${variant}`;

/** Nodes per request for heavy specs. */
export const HEAVY_MAX_NODES = 4;

const page = (scope: CaptureScope) => scope.pageSize ?? MAX_PAGE_SIZE;

export const customLabel = (c: { from: string; to: string }) => `${c.from}..${c.to}`;

function specId(task: TaskKey): string {
  return `${task.entityType === "CHANNEL" ? "channel" : task.entityId}:${task.step}`;
}

function join(task: Omit<TaskKey, "kind">, spec: Omit<QuerySpec, "id" | "period">, heavy = false): PlannedJoin {
  const t: TaskKey = { kind: "read:join", ...task };
  return { type: "join", task: t, spec: { id: specId(t), ...spec, ...(t.period ? { period: t.period } : {}) }, heavy };
}

interface Period {
  label: string;
  from: string;
  to: string;
}

function channelPeriods(scope: CaptureScope): Period[] {
  if (scope.custom) return [{ label: customLabel(scope.custom), ...scope.custom }];
  return [
    { label: "lifetime", from: scope.floor, to: scope.today },
    { label: "28d", from: addDays(scope.today, -27), to: scope.today },
  ];
}

/** Phase 1, the whole channel: the video list with lifetime totals per video, channel totals, channel breakdowns. */
export function planChannelPhase(scope: CaptureScope, channelId: string): PlannedJoin[] {
  const ch = { entityType: "CHANNEL" as const, entityId: channelId };
  const out: PlannedJoin[] = [
    join(
      { ...ch, step: "videos:lifetime", period: "lifetime" },
      {
        dimensions: ["VIDEO"],
        metrics: metricsFor(["VIDEO"]),
        range: dateRange(scope.floor, scope.today),
        limit: page(scope),
        lookups: ["videos"],
      },
    ),
  ];
  if (scope.custom) {
    const label = customLabel(scope.custom);
    out.push(
      join(
        { ...ch, step: `videos:${label}`, period: label },
        {
          dimensions: ["VIDEO"],
          metrics: metricsFor(["VIDEO"]),
          range: dateRange(scope.custom.from, scope.custom.to),
          limit: page(scope),
        },
      ),
    );
  }
  const periods = channelPeriods(scope);
  for (const p of periods)
    out.push(
      join(
        { ...ch, step: `totals:${p.label}`, period: p.label },
        { dimensions: [], metrics: metricsFor([]), range: dateRange(p.from, p.to) },
      ),
    );
  for (const d of presetShape(scope.preset).channelDimensions)
    for (const p of periods)
      out.push(
        join(
          { ...ch, step: `dim:${d}:${p.label}`, period: p.label },
          {
            dimensions: [d],
            metrics: metricsFor([d]),
            range: dateRange(p.from, p.to),
            limit: page(scope),
            lookups: breakdownLookups(d),
          },
        ),
      );
  return out;
}

/**
 * Phase 2, after the video list: the channel analytics tabs and the comment list of the preset, the channel's daily
 * series, every video's daily series (channel-wide, in day chunks that fit one page), and per selected video the insight
 * tabs and the breakdowns of the preset.
 */
export function planVideoPhase(scope: CaptureScope, channelId: string): PlannedItem[] {
  const r = scope.resolved;
  if (!r) throw new Error("the video phase needs the resolved scope");
  const ch = { entityType: "CHANNEL" as const, entityId: channelId };
  const shape = presetShape(scope.preset);
  const out: PlannedItem[] = [];
  const dailyEnd = scope.custom?.to ?? scope.today;

  for (const t of shape.channelTabs)
    out.push({
      type: "channel_insight",
      task: { kind: "read:insight", ...ch, step: channelTabStep(t.tab, t.variant), period: null },
      tab: t.tab,
      variant: t.variant,
    });
  if (shape.commentPages > 0)
    out.push({
      type: "comments",
      task: { kind: "read:comments", ...ch, step: COMMENTS_STEP, period: null },
      maxPages: shape.commentPages,
    });

  for (const c of chunkRange(scope.custom?.from ?? r.channelDailyFrom, dailyEnd, daysPerChunk(1, page(scope))))
    out.push(
      join(
        { ...ch, step: `daily:${c.from}..${c.to}`, period: null },
        { dimensions: ["DAY"], metrics: metricsFor(["DAY"]), range: dateRange(c.from, c.to), limit: page(scope) },
      ),
    );
  for (const c of chunkRange(scope.custom?.from ?? r.videoDailyFrom, dailyEnd, daysPerChunk(r.videoCount, page(scope))))
    out.push(
      join(
        { ...ch, step: `videos:daily:${c.from}..${c.to}`, period: null },
        {
          dimensions: ["DAY", "VIDEO"],
          metrics: dailyVideoMetrics(),
          range: dateRange(c.from, c.to),
          limit: page(scope),
        },
        true,
      ),
    );

  for (const v of r.selected) {
    const ve = { entityType: "VIDEO" as const, entityId: v.id };
    const period = scope.custom ? { label: customLabel(scope.custom), ...scope.custom } : null;
    const label = period?.label ?? "lifetime";
    const range = period ? dateRange(period.from, period.to) : dateRange(v.from, scope.today);
    for (const d of shape.videoDimensions)
      out.push(
        join(
          { ...ve, step: `dim:${d}:${label}`, period: label },
          {
            dimensions: [d],
            metrics: metricsFor([d]),
            restricts: [videoRestrict([v.id])],
            range,
            limit: page(scope),
            lookups: breakdownLookups(d),
          },
        ),
      );
    if (shape.insights)
      for (const tab of INSIGHT_TABS)
        out.push({
          type: "insight",
          task: { kind: "read:insight", ...ve, step: `insight:${tab}`, period: null },
          videoId: v.id,
          tab,
        });
  }
  if (shape.insights)
    for (const v of r.backfill?.videos ?? [])
      for (const tab of INSIGHT_TABS)
        out.push({
          type: "insight",
          task: { kind: "read:insight", entityType: "VIDEO", entityId: v.id, step: `insight:${tab}`, period: null },
          videoId: v.id,
          tab,
        });
  return out;
}

/** Studio requests one backfilled video costs: its insight tabs, nothing else. */
export const BACKFILL_REQUESTS_PER_VIDEO = INSIGHT_TABS.length;

/**
 * Picks the backfill (see `Backfill`) from the stored videos, leaving out the selected ones. None for the `channel`
 * preset, and none when the selection is explicit (`videos`, `latest` or `since` keep their exact meaning). `room` is
 * how many videos still fit under the request cap.
 */
export function selectBackfill(
  states: readonly RetentionState[],
  selected: readonly SelectedVideo[],
  scope: Pick<CaptureScope, "preset" | "selection" | "floor">,
  room: number,
): Backfill | undefined {
  if (!presetShape(scope.preset).insights) return undefined;
  const sel = scope.selection;
  if (sel.videos?.length || sel.latest !== undefined || sel.since) return undefined;
  const chosen = new Set(selected.map((v) => v.id));
  const oldest = (a: RetentionState, b: RetentionState) =>
    (a.publishedAt ?? "\uffff").localeCompare(b.publishedAt ?? "\uffff") || a.id.localeCompare(b.id);
  const open = states.filter((v) => !chosen.has(v.id) && !v.hasCurve && VIDEO_ID.test(v.id));
  const never = open.filter((v) => !v.check).sort(oldest);
  const quick = scope.preset === "quick";
  const asked = quick
    ? []
    : open
        .filter((v) => v.check)
        .sort((a, b) => (a.check?.checkedAt ?? "").localeCompare(b.check?.checkedAt ?? "") || oldest(a, b));
  const candidates = [...never, ...asked];
  const take = Math.max(0, Math.min(candidates.length, Math.floor(room), quick ? BACKFILL_VIDEOS : candidates.length));
  const fromOf = (publishedAt: string | null) => {
    const d = publishStartDay(publishedAt);
    return d && d > scope.floor ? d : scope.floor;
  };
  return {
    reason: quick ? "never_asked" : "no_curve",
    videos: candidates.slice(0, take).map((v) => ({ id: v.id, from: fromOf(v.publishedAt) })),
    leftOut: candidates.length - take,
  };
}

/** Source types with views, per entity, that phase 3 drills into. */
export interface DetailSources {
  channel: readonly string[];
  videos: ReadonlyMap<string, readonly string[]>;
}

/** Every source type that has a detail table: the upper bound used by a dry run. */
export function allDetailSources(scope: CaptureScope): DetailSources {
  return {
    channel: DETAIL_SOURCE_TYPES,
    videos: new Map((scope.resolved?.selected ?? []).map((v) => [v.id, DETAIL_SOURCE_TYPES])),
  };
}

/** Phase 3: traffic source details for the channel (28 days, or the custom range) and for each selected video. */
export function planDetailPhase(scope: CaptureScope, channelId: string, sources: DetailSources): PlannedJoin[] {
  if (!presetShape(scope.preset).details) return [];
  const r = scope.resolved;
  const out: PlannedJoin[] = [];
  const wanted = (types: readonly string[]) => DETAIL_SOURCE_TYPES.filter((t) => types.includes(t));
  const chPeriod = scope.custom
    ? { label: customLabel(scope.custom), ...scope.custom }
    : { label: "28d", from: addDays(scope.today, -27), to: scope.today };
  for (const t of wanted(sources.channel))
    out.push(
      join(
        { entityType: "CHANNEL", entityId: channelId, step: `detail:${t}:${chPeriod.label}`, period: chPeriod.label },
        {
          dimensions: ["TRAFFIC_SOURCE_DETAIL"],
          metrics: detailMetrics(scope.preset),
          restricts: [trafficSourceRestrict([t])],
          range: dateRange(chPeriod.from, chPeriod.to),
          limit: page(scope),
          lookups: detailLookups(t),
        },
      ),
    );
  for (const v of r?.selected ?? []) {
    const label = scope.custom ? customLabel(scope.custom) : "lifetime";
    const range = scope.custom ? dateRange(scope.custom.from, scope.custom.to) : dateRange(v.from, scope.today);
    for (const t of wanted(sources.videos.get(v.id) ?? []))
      out.push(
        join(
          { entityType: "VIDEO", entityId: v.id, step: `detail:${t}:${label}`, period: label },
          {
            dimensions: ["TRAFFIC_SOURCE_DETAIL"],
            metrics: detailMetrics(scope.preset),
            restricts: [videoRestrict([v.id]), trafficSourceRestrict([t])],
            range,
            limit: page(scope),
            lookups: detailLookups(t),
          },
        ),
      );
  }
  return out;
}

export interface KnownVideo {
  id: string;
  publishedAt: string | null;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * Picks the videos that get per-video steps. `--video` wins; else `--since` and `--latest` filter the known list,
 * newest first; with neither, the videos of the last 28 days, or the newest three when there are none. At most
 * `maxVideos`. The `channel` preset selects none.
 */
export function selectVideos(
  known: readonly KnownVideo[],
  scope: Pick<CaptureScope, "preset" | "selection" | "today" | "floor">,
): SelectedVideo[] {
  if (scope.preset === "channel") return [];
  const sel = scope.selection;
  const cap = sel.maxVideos ?? DEFAULT_MAX_VIDEOS;
  const fromOf = (publishedAt: string | null) => {
    const d = publishStartDay(publishedAt);
    return d && d > scope.floor ? d : scope.floor;
  };
  const byId = new Map(known.map((v) => [v.id, v]));
  if (sel.videos?.length)
    return [...new Set(sel.videos)]
      .filter((id) => VIDEO_ID.test(id))
      .slice(0, cap)
      .map((id) => ({ id, from: fromOf(byId.get(id)?.publishedAt ?? null) }));
  const newest = [...known].sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
  let list = newest;
  if (sel.since) list = list.filter((v) => (v.publishedAt ?? "").slice(0, 10) >= (sel.since as string));
  if (sel.latest !== undefined) list = list.slice(0, sel.latest);
  if (!sel.since && sel.latest === undefined) {
    const recent = addDays(scope.today, -(DEFAULT_RECENT_DAYS - 1));
    list = newest.filter((v) => (v.publishedAt ?? "").slice(0, 10) >= recent);
    if (!list.length) list = newest.slice(0, DEFAULT_FALLBACK_LATEST);
  }
  return list.slice(0, cap).map((v) => ({ id: v.id, from: fromOf(v.publishedAt) }));
}

export interface BatchGroups {
  batches: Batch[];
  rejected: ReturnType<typeof planBatches>["rejected"];
}

/** The requests a list of joins becomes: light specs 25 nodes to a request, heavy ones a few. */
export function groupBatches(joins: readonly PlannedJoin[]): BatchGroups {
  const light = planBatches(
    joins.filter((j) => !j.heavy).map((j) => j.spec),
    { unknown: "solo" },
  );
  const heavy = planBatches(
    joins.filter((j) => j.heavy).map((j) => j.spec),
    { unknown: "solo", maxNodes: HEAVY_MAX_NODES },
  );
  return { batches: [...light.batches, ...heavy.batches], rejected: [...light.rejected, ...heavy.rejected] };
}

export interface RequestEstimate {
  specs: number;
  joinRequests: number;
  insightRequests: number;
  /** Comment pages at most: the run stops paging at the end of the list or at a page it already has. */
  commentRequests: number;
  total: number;
}

/** Requests the items need when nothing fails (a failed batch is retried node by node, which costs more). */
export function estimateRequests(items: readonly PlannedItem[]): RequestEstimate {
  const joins = items.filter((i): i is PlannedJoin => i.type === "join");
  const insights = items.reduce(
    (n, i) => n + (i.type === "insight" ? 1 : i.type === "channel_insight" ? channelTabRequests(i.tab) : 0),
    0,
  );
  const comments = items.reduce((n, i) => n + (i.type === "comments" ? i.maxPages : 0), 0);
  const joinRequests = groupBatches(joins).batches.length;
  return {
    specs: joins.length,
    joinRequests,
    insightRequests: insights,
    commentRequests: comments,
    total: joinRequests + insights + comments,
  };
}
