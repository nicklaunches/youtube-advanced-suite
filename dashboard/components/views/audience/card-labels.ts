import type { InsightList } from "@/lib/api";
import { humanize } from "@/lib/format";

const TAB_LABELS: Record<string, string> = {
  audience: "Audience",
  overview: "Overview",
  content: "Content",
  research: "Research",
};

/** Card titles used when the capture stored none. Cards are told apart by these keys, never by their titles. */
const CARD_LABELS: Record<string, string> = {
  competition: "Channels your audience watches",
  interests: "Videos your audience watches",
  audience_top_geographies: "Top geographies",
  audience_top_language: "Top subtitle languages",
  audience_segments: "Returning and new viewers",
  audience_sticky_videos: "Videos that brought viewers back",
  loyalty: "Videos popular with new and casual viewers",
  device_type: "Device type",
  demographics_age: "Age",
  demographics_gender: "Gender",
  watch_time_from_subscribers: "Watch time from subscribers",
  bell_notifications: "Bell notifications",
  top_content: "Top content",
  how_viewers_find_videos: "How viewers find your videos",
  how_viewers_find_your_shorts: "How viewers find your Shorts",
  how_viewers_engaged: "How viewers engaged",
  watch_behavior_overview: "Watch behaviour",
  latest_video_snapshot: "Latest video",
  "realtime_top_content.updating_live": "Top content, last 48 hours",
  content_research_grid: "Outlier videos in your niche",
};

/** Cards Studio splits in two (top geographies per content type, the two loyalty cards) are shown as one with chips. */
export const groupKey = (l: InsightList) =>
  l.cardKey
    .replace(/^audience_top_geographies_(all|video|shorts)$/, "audience_top_geographies")
    .replace(/^loyalty_(new|casual)$/, "loyalty");

export function variantLabel(l: InsightList): string {
  if (l.cardKey === "loyalty_new") return "New viewers";
  if (l.cardKey === "loyalty_casual") return "Casual viewers";
  const v = l.variant.replace(/#\d+$/, "");
  if (/(ALL_CONTENT|_default)$/.test(v) || v === "default") return "All";
  if (/(_VIDEO|_video)$/.test(v)) return "Videos";
  if (/(_SHORTS|_shorts)$/.test(v)) return "Shorts";
  const m = /^how_viewers_find_your_shorts_(.+)$/.exec(v);
  if (m) return m[1] === "primary" ? "Source types" : humanize(m[1] as string);
  return humanize(v);
}

const VARIANT_ORDER = ["All", "Videos", "Shorts", "New viewers", "Casual viewers", "Source types"];

export const variantRank = (l: InsightList) => {
  const i = VARIANT_ORDER.indexOf(variantLabel(l));
  return i < 0 ? VARIANT_ORDER.length : i;
};

export const cardTitle = (l: InsightList) => l.label ?? CARD_LABELS[groupKey(l)] ?? humanize(groupKey(l));

/** "audience" or "audience:videos" for a tab request; the label shown on its tab. */
export function tabName(k: string): string {
  const [t, v] = k.split(":") as [string, string | undefined];
  return `${TAB_LABELS[t] ?? humanize(t)}${v ? ` (${v === "all" ? "all content" : v})` : ""}`;
}
