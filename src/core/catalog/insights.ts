/** The four insight tabs of a video ("Video analytics" pages), each loaded by one `browse` request. */
export const INSIGHT_TABS = ["overview", "reach", "audience", "engagement"] as const;
export type InsightTab = (typeof INSIGHT_TABS)[number];

export const INSIGHT_BROWSE_IDS: Readonly<Record<InsightTab, string>> = {
  overview: "FEanalytics_hub_video_overview",
  reach: "FEanalytics_hub_video_reach",
  audience: "FEanalytics_hub_video_audience",
  engagement: "FEanalytics_hub_video_engagement",
};

/** Bytes that precede the 11-character video id in the base64 `params` value of an insight `browse` request. */
export const INSIGHT_PARAMS_PREFIX: readonly number[] = [0xc2, 0x0c, 0x0f, 0x0a, 0x0d, 0x0a, 0x0b];

/** The `explore_type` route parameter that marks the audience retention card in an insight response. */
export const RETENTION_EXPLORE_TYPE = "AUDIENCE_RETENTION";

export function isInsightTab(x: string): x is InsightTab {
  return (INSIGHT_TABS as readonly string[]).includes(x);
}

export function tabFromBrowseId(browseId: string): InsightTab | null {
  for (const tab of INSIGHT_TABS) if (INSIGHT_BROWSE_IDS[tab] === browseId) return tab;
  return null;
}

/** The channel analytics tabs ("Channel analytics" pages), each loaded by one `browse` request. */
export const CHANNEL_INSIGHT_TABS = ["overview", "content", "audience", "research"] as const;
export type ChannelInsightTab = (typeof CHANNEL_INSIGHT_TABS)[number];

export const CHANNEL_INSIGHT_BROWSE_IDS: Readonly<Record<ChannelInsightTab, string>> = {
  overview: "FEanalytics_hub_channel_overview",
  content: "FEanalytics_hub_channel_content",
  audience: "FEanalytics_hub_channel_audience",
  research: "FEanalytics_hub_channel_research",
};

/**
 * Protobuf field numbers of a channel tab's `params` value. The value is a message in field 200 that holds the channel
 * id at 1.2 and, per tab, an optional message with filters: the period of the overview, content and audience tabs, and
 * the content type of the content tab.
 */
export const CHANNEL_PARAMS_FIELD = 200;
export const CHANNEL_TAB_FILTER_FIELD: Readonly<Record<ChannelInsightTab, number>> = {
  overview: 7,
  content: 6,
  audience: 8,
  research: 4,
};

/** Period values the tabs offer in their period chips, as sent in the filter message. */
export const CHANNEL_PERIOD_VALUES: Readonly<Record<string, number>> = {
  "7d": 8,
  "28d": 2,
  "90d": 3,
  "365d": 13,
  lifetime: 5,
};

/** Content type values the content tab offers in its chips. The tab's default (no value) follows the channel. */
export const CHANNEL_CONTENT_TYPES: Readonly<Record<string, number>> = { all: 1, videos: 2, posts: 5 };

/** The `accessibilityId` of the "when your viewers are on YouTube" card on the audience tab. */
export const AUDIENCE_ONLINE_CARD = "audience_online";

export function isChannelInsightTab(x: string): x is ChannelInsightTab {
  return (CHANNEL_INSIGHT_TABS as readonly string[]).includes(x);
}

export function channelTabFromBrowseId(browseId: string): ChannelInsightTab | null {
  for (const tab of CHANNEL_INSIGHT_TABS) if (CHANNEL_INSIGHT_BROWSE_IDS[tab] === browseId) return tab;
  return null;
}
