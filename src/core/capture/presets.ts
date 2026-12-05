import { compatibleMetrics, probedDimensions } from "../catalog/index.ts";
import type { ChannelInsightTab } from "../catalog/insights.ts";
import { type DetailLookup, trafficSourceInfo } from "../catalog/traffic.ts";
import type { Lookup } from "../query/builder.ts";

export const PRESETS = ["channel", "quick", "standard", "full"] as const;
export type Preset = (typeof PRESETS)[number];

export function isPreset(x: string): x is Preset {
  return (PRESETS as readonly string[]).includes(x);
}

/**
 * Viewer metrics that the query returns as zero for custom date ranges, although Studio shows values for them [spike].
 * They are never asked for, so no zero is stored as a fact; the insight tabs carry them where Studio shows them.
 */
export const UNRELIABLE_RANGE_METRICS: ReadonlySet<string> = new Set([
  "ESTIMATED_UNIQUE_VIEWERS",
  "NEW_VIEWERS",
  "RETURNING_VIEWERS",
  "OCCASIONAL_VIEWERS",
  "FREQUENT_VIEWERS",
  "AVERAGE_VIEWS_PER_VIEWER",
]);

/** Every probed metric the compatibility table vouches for with all of `dimensions`, minus the unreliable ones. */
export function metricsFor(dimensions: readonly string[]): string[] {
  return compatibleMetrics(dimensions).filter((m) => !UNRELIABLE_RANGE_METRICS.has(m));
}

/** The per-video daily series asks for fewer metrics: it is the largest table by far (days times videos). */
const DAILY_VIDEO_WANTED = [
  "EXTERNAL_VIEWS",
  "ENGAGED_VIEWS",
  "EXTERNAL_WATCH_TIME",
  "AVERAGE_WATCH_TIME",
  "AVERAGE_WATCH_PERCENTAGE",
  "VIDEO_THUMBNAIL_IMPRESSIONS",
  "VIDEO_THUMBNAIL_IMPRESSIONS_VTR",
  "SUBSCRIBERS_NET_CHANGE",
  "RATINGS_LIKES",
  "TOTAL_COMMENTS",
  "SHARINGS",
];

export function dailyVideoMetrics(): string[] {
  const ok = new Set(metricsFor(["DAY", "VIDEO"]));
  return DAILY_VIDEO_WANTED.filter((m) => ok.has(m));
}

/** Traffic details can run to thousands of rows (search terms, referring videos); below `full` they get the headline metrics. */
export function detailMetrics(preset: Preset): string[] {
  const all = metricsFor(["TRAFFIC_SOURCE_DETAIL"]);
  if (preset === "full") return all;
  const ok = new Set(all);
  return DAILY_VIDEO_WANTED.filter((m) => ok.has(m));
}

/** Breakdowns of `standard` (and of the channel-wide part of `channel` and `quick`). */
export const STANDARD_DIMENSIONS: readonly string[] = [
  "TRAFFIC_SOURCE_TYPE",
  "COUNTRY",
  "DEVICE_PLATFORM_TYPE",
  "VIEWER_AGE",
  "VIEWER_GENDER",
  "SUBSCRIBED_TO_UPLOADER_STATE",
];

/** Dimensions that are not breakdowns of their own: time, the video list, and traffic details (a separate step). */
const NOT_BREAKDOWNS = new Set(["DAY", "WEEK_MONDAY", "VIDEO", "TRAFFIC_SOURCE_DETAIL"]);

/** Every probed breakdown with at least one usable metric, for `full`. */
export function fullDimensions(): string[] {
  return probedDimensions().filter((d) => !NOT_BREAKDOWNS.has(d) && metricsFor([d]).length > 0);
}

export interface PresetShape {
  /** Breakdowns asked for the whole channel. */
  channelDimensions: readonly string[];
  /** Breakdowns asked per selected video. */
  videoDimensions: readonly string[];
  /** The four insight tabs (cards and retention) per selected video. */
  insights: boolean;
  /** Traffic source details, for the source types that had views. */
  details: boolean;
  /** Channel analytics tabs, each with the request variant (`default`, or a content type or period). */
  channelTabs: readonly ChannelTabStep[];
  /** Most pages of the comment list to read, newest first (10 threads a page); 0 reads none. */
  commentPages: number;
  /**
   * Most video thumbnails to download after the analytics tasks, newest videos first; 0 downloads none. They come from
   * YouTube's image host without the session and are not Studio requests.
   */
  thumbnails: number;
}

export interface ChannelTabStep {
  tab: ChannelInsightTab;
  variant: string;
}

/** The audience tab alone: the online-times grid and the audience list cards, one request. */
const AUDIENCE_TAB: readonly ChannelTabStep[] = [{ tab: "audience", variant: "default" }];
const QUICK_TABS: readonly ChannelTabStep[] = [
  { tab: "overview", variant: "default" },
  { tab: "content", variant: "default" },
  ...AUDIENCE_TAB,
];
const STANDARD_TABS: readonly ChannelTabStep[] = [...QUICK_TABS, { tab: "research", variant: "default" }];
const FULL_TABS: readonly ChannelTabStep[] = [
  ...STANDARD_TABS,
  { tab: "content", variant: "all" },
  { tab: "content", variant: "videos" },
];

export function presetShape(preset: Preset): PresetShape {
  switch (preset) {
    case "channel":
      return {
        channelDimensions: STANDARD_DIMENSIONS,
        videoDimensions: [],
        insights: false,
        details: false,
        channelTabs: AUDIENCE_TAB,
        commentPages: 0,
        thumbnails: 0,
      };
    case "quick":
      return {
        channelDimensions: STANDARD_DIMENSIONS,
        videoDimensions: [],
        insights: true,
        details: false,
        channelTabs: QUICK_TABS,
        commentPages: 5,
        thumbnails: 50,
      };
    case "standard":
      return {
        channelDimensions: STANDARD_DIMENSIONS,
        videoDimensions: STANDARD_DIMENSIONS,
        insights: true,
        details: true,
        channelTabs: STANDARD_TABS,
        commentPages: 15,
        thumbnails: 150,
      };
    case "full":
      return {
        channelDimensions: fullDimensions(),
        videoDimensions: fullDimensions(),
        insights: true,
        details: true,
        channelTabs: FULL_TABS,
        commentPages: 30,
        thumbnails: 400,
      };
  }
}

/** Side tables that label a breakdown's rows. */
export function breakdownLookups(dimension: string): Lookup[] {
  return dimension === "CITY" ? ["places"] : [];
}

const DETAIL_LOOKUPS: Record<Exclude<DetailLookup, null>, Lookup> = {
  video: "videos",
  channel: "channels",
  playlist: "playlists",
};

/** Side tables that label the detail rows of a traffic source type (titles of referring videos, channels, playlists). */
export function detailLookups(sourceType: string): Lookup[] {
  const l = trafficSourceInfo(sourceType).lookup;
  return l ? ["traffic_sources", DETAIL_LOOKUPS[l]] : ["traffic_sources"];
}
