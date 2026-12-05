/** What a traffic source detail value names. */
export type DetailKind = "search_term" | "video" | "channel" | "playlist" | "url" | "hashtag" | "other";

/** Which side table can label the detail values of a source type. */
export type DetailLookup = "video" | "channel" | "playlist" | null;

export interface TrafficSourceInfo {
  readonly type: string;
  readonly label: string;
  /** Studio has a detail drill-down (TRAFFIC_SOURCE_DETAIL restricted to this type) for it. */
  readonly hasDetails: boolean;
  readonly detailKind: DetailKind;
  readonly lookup: DetailLookup;
}

const info = (
  type: string,
  label: string,
  hasDetails: boolean,
  detailKind: DetailKind = "other",
  lookup: DetailLookup = null,
): TrafficSourceInfo => ({ type, label, hasDetails, detailKind, lookup });

export const TRAFFIC_SOURCES: readonly TrafficSourceInfo[] = [
  info("YT_SEARCH", "YouTube search", true, "search_term"),
  info("YT_RELATED", "Suggested videos", true, "video", "video"),
  info("EXT_URL", "External", true, "url"),
  info("PLAYLIST", "Playlists", true, "playlist", "playlist"),
  info("END_SCREEN", "End screens", true, "video", "video"),
  info("YT_CHANNEL", "Channel pages", true, "channel", "channel"),
  info("YT_OTHER_PAGE", "Other YouTube features", true),
  info("SUBSCRIBER", "Browse features", true),
  info("NOTIFICATION", "Notifications", true),
  info("SHORTS_CONTENT_LINKS", "Related video", true, "video", "video"),
  info("HASHTAGS", "Hashtag pages", true, "hashtag"),
  info("CAMPAIGN_CARD", "Campaign cards", true),
  info("SHORTS", "Shorts feed", false),
  info("UNKNOWN_MOBILE_OR_DIRECT", "Direct or unknown", false),
  info("SOUND_PAGE", "Sound pages", false),
  info("YT_PLAYLIST_PAGE", "Playlist pages", false),
  info("ADVERTISING", "YouTube advertising", false),
  info("ANNOTATION", "Cards and annotations", false),
  info("NO_LINK_EMBEDDED", "Embedded player", false),
  info("NO_LINK_OTHER", "Other", false),
  info("LIVE_REDIRECT", "Live redirect", false),
  info("PRODUCT_PAGE", "Product pages", false),
  info("VIDEO_REMIXES", "Video remixes", false),
];

const byType = new Map(TRAFFIC_SOURCES.map((s) => [s.type, s]));

/** Source types that have a detail table, in the order a sweep asks for them. */
export const DETAIL_SOURCE_TYPES: readonly string[] = TRAFFIC_SOURCES.filter((s) => s.hasDetails).map((s) => s.type);

export function trafficSourceInfo(type: string): TrafficSourceInfo {
  return byType.get(type) ?? info(type, type, false);
}

/**
 * Splits a TRAFFIC_SOURCE_DETAIL value such as "YT_SEARCH.some words" into its source type and detail.
 * The detail may itself contain dots, so only the first dot separates.
 */
export function splitDetailValue(value: string): { sourceType: string; detail: string } {
  const dot = value.indexOf(".");
  if (dot <= 0) return { sourceType: "", detail: value };
  return { sourceType: value.slice(0, dot), detail: value.slice(dot + 1) };
}
