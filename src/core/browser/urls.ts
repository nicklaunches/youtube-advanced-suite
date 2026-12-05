export const STUDIO_ORIGIN = "https://studio.youtube.com";
export const STUDIO_HOME = `${STUDIO_ORIGIN}/`;

const CHANNEL_ID = /^UC[\w-]{22}$/;
const CHANNEL_IN_PATH = /\/channel\/(UC[\w-]{22})(?:\/|$)/;

export function isChannelId(s: string): boolean {
  return CHANNEL_ID.test(s);
}

/** A channel's Studio start page; throws for anything that is not a channel id, so no other address can be built. */
export function studioChannelUrl(channelId: string): string {
  if (!isChannelId(channelId)) throw new RangeError("not a channel id");
  return `${STUDIO_ORIGIN}/channel/${channelId}`;
}

/** True for Google's sign-in pages, where Studio sends a signed-out session. */
export function isSignInUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.hostname === "accounts.google.com" || u.hostname.endsWith(".accounts.google.com");
  } catch {
    return false;
  }
}

/** The channel id in a Studio URL such as `/channel/<id>/analytics/...`, else null. */
export function channelIdFromStudioUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname !== "studio.youtube.com") return null;
    return CHANNEL_IN_PATH.exec(u.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * The channel-level explore page with a one-metric table by video. Loading it makes Studio send one `join` request,
 * which is recorded for its context block and headers.
 */
export function channelExploreUrl(channelId: string): string {
  if (!isChannelId(channelId)) throw new RangeError("not a channel id");
  const metric = "EXTERNAL_VIEWS";
  const params = new URLSearchParams([
    ["entity_type", "CHANNEL"],
    ["entity_id", channelId],
    ["time_period", "4_weeks"],
    ["explore_type", "TABLE_AND_CHART"],
    ["metric", metric],
    ["granularity", "DAY"],
    ["t_metrics", metric],
    ["dimension", "VIDEO"],
    ["o_column", metric],
    ["o_direction", "ANALYTICS_ORDER_DIRECTION_DESC"],
  ]);
  return `${STUDIO_ORIGIN}/channel/${channelId}/analytics/tab-overview/period-default/explore?${params}`;
}
