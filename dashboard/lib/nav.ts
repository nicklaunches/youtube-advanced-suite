import type { Channel } from "./api.ts";

/** Query parameters that follow the user from view to view. */
export const SHARED_PARAMS = ["channel", "days", "start", "end"] as const;

/**
 * Query parameters that name something inside one channel, or a place in its lists; a channel switch drops them. Table
 * sorts, filters and "Show all", card variants and `zone` name columns, words and choices, so they stay, as `q` does.
 */
export const CHANNEL_SCOPED_PARAMS = ["id", "compare", "videos", "snapshot", "pages"] as const;

export const CHANNEL_STORAGE_KEY = "plaudo-yt.channel";

/** URLSearchParams or Next's read-only version of it. */
export type SearchLike = Pick<URLSearchParams, "get" | "toString">;

export type ParamPatch = Record<string, string | number | null | undefined>;

/** The channel's views, the tabs of the top bar. */
export type ChannelView = "overview" | "traffic" | "retention" | "audience" | "comments" | "history";

export interface ViewLink {
  key: ChannelView;
  path: string;
  label: string;
}

/** The views in the top bar, in order. A video is not a tab: it is a place of its own under the view it was opened from. */
export const VIEWS: ViewLink[] = [
  { key: "overview", path: "/", label: "Overview" },
  { key: "traffic", path: "/traffic", label: "Traffic" },
  { key: "retention", path: "/retention", label: "Retention" },
  { key: "audience", path: "/audience", label: "Audience" },
  { key: "comments", path: "/comments", label: "Comments" },
  { key: "history", path: "/history", label: "History" },
];

const OVERVIEW = VIEWS[0] as ViewLink;

export const VIDEO_PATH = "/video";

/** The tabs of one video, in order. */
export type VideoTab = "summary" | "retention" | "traffic" | "comments" | "history";

export const VIDEO_TABS: { key: VideoTab; label: string }[] = [
  { key: "summary", label: "Summary" },
  { key: "retention", label: "Retention" },
  { key: "traffic", label: "Traffic" },
  { key: "comments", label: "Comments" },
  { key: "history", label: "History" },
];

export function isVideoPath(pathname: string): boolean {
  return pathname === VIDEO_PATH || pathname.startsWith(`${VIDEO_PATH}/`);
}

export function isActivePath(pathname: string, path: string): boolean {
  return path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(`${path}/`);
}

/** The channel view at `pathname`; null on a video's pages and on unknown paths. */
export function viewOfPath(pathname: string): ViewLink | null {
  return VIEWS.find((v) => isActivePath(pathname, v.path)) ?? null;
}

export function viewLabel(pathname: string): string {
  if (isVideoPath(pathname)) return "Video";
  return viewOfPath(pathname)?.label ?? OVERVIEW.label;
}

/** `?tab=` of a video's page: one of the video's tabs, Summary when missing or unknown. */
export function parseVideoTab(value: string | null | undefined): VideoTab {
  return VIDEO_TABS.find((t) => t.key === value)?.key ?? "summary";
}

/** `?from=` of a video's page: the channel view the video was opened from, Overview when missing or unknown. */
export function parseFromView(value: string | null | undefined): ViewLink {
  return VIEWS.find((v) => v.key === value) ?? OVERVIEW;
}

/** The top bar tab to mark as current: the view itself, or on a video's pages the view the video was opened from. */
export function activeView(pathname: string, search: SearchLike | null): ChannelView | null {
  if (isVideoPath(pathname)) return search ? parseFromView(search.get("from")).key : null;
  return viewOfPath(pathname)?.key ?? null;
}

/** The video tab a video link opens from a channel view: the same subject where the video has one, else Summary. */
export function videoTabFor(view: ChannelView): VideoTab {
  return view === "retention" || view === "traffic" || view === "comments" ? view : "summary";
}

export const channelKey = (c: Channel) => c.alias ?? c.id;

export const channelName = (c: Channel) => c.title ?? c.alias ?? c.id;

function withQuery(path: string, params: URLSearchParams): string {
  const s = params.toString();
  return s ? `${path}?${s}` : path;
}

function applyPatch(params: URLSearchParams, patch: ParamPatch): URLSearchParams {
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined || v === "") params.delete(k);
    else params.set(k, String(v));
  }
  return params;
}

/** A link to another view that keeps the channel and period of `search`. */
export function viewHref(search: SearchLike, path: string, extra: ParamPatch = {}): string {
  const p = new URLSearchParams();
  for (const k of SHARED_PARAMS) {
    const v = search.get(k);
    if (v) p.set(k, v);
  }
  return withQuery(path, applyPatch(p, extra));
}

/** The current URL with `patch` applied. */
export function patchHref(pathname: string, search: SearchLike, patch: ParamPatch): string {
  return withQuery(pathname, applyPatch(new URLSearchParams(search.toString()), patch));
}

/** A video's page on `tab`, remembering the view it was opened from; the defaults (Summary, Overview) are left out. */
export function videoHref(
  search: SearchLike,
  id: string,
  { tab = "summary", from = "overview" }: { tab?: VideoTab; from?: ChannelView } = {},
): string {
  return viewHref(search, VIDEO_PATH, {
    id,
    tab: tab === "summary" ? null : tab,
    from: from === "overview" ? null : from,
  });
}

/**
 * The link a video gets on the page at `pathname`: from a channel view, the video's matching tab with that view to come
 * back to; on a video's pages, another video opens on the same tab and keeps the same way back.
 */
export function videoLinkHref(pathname: string, search: SearchLike, id: string): string {
  if (isVideoPath(pathname))
    return videoHref(search, id, {
      tab: parseVideoTab(search.get("tab")),
      from: parseFromView(search.get("from")).key,
    });
  const from = viewOfPath(pathname)?.key ?? "overview";
  return videoHref(search, id, { tab: videoTabFor(from), from });
}

/** Another tab of the video on the page: the tab's own controls are dropped, the video and the way back stay. */
export function videoTabHref(search: SearchLike, tab: VideoTab): string {
  return videoHref(search, search.get("id") ?? "", {
    tab,
    from: parseFromView(search.get("from")).key,
  });
}

/** The way back out of a video: the view it was opened from, with the channel and period kept. */
export function videoBackLink(search: SearchLike): { href: string; label: string } {
  const view = parseFromView(search.get("from"));
  return { href: viewHref(search, view.path), label: view.label };
}

const LEGACY_VIDEO_TABS: Record<string, VideoTab> = { "/retention": "retention", "/traffic": "traffic" };

/**
 * The video page that replaced an old one-video address (`/retention?id=` or `/traffic?id=`), keeping its other
 * parameters; null for any other address. The way back is the view the old address belonged to.
 */
export function legacyVideoHref(pathname: string, search: SearchLike): string | null {
  const tab = LEGACY_VIDEO_TABS[pathname.replace(/\/+$/, "")];
  if (!tab || !search.get("id")) return null;
  const given = search.get("from");
  const from = given && VIEWS.some((v) => v.key === given) ? given : tab;
  return patchHref(VIDEO_PATH, search, { tab, from: from === "overview" ? null : from });
}

/**
 * The same view for another channel: every other parameter stays, the channel-scoped ones go. A video belongs to one
 * channel, so from a video's pages the switch lands on the view the video was opened from.
 */
export function channelSwitchHref(pathname: string, search: SearchLike, key: string): string {
  if (isVideoPath(pathname)) return viewHref(search, parseFromView(search.get("from")).path, { channel: key });
  const p = new URLSearchParams(search.toString());
  for (const k of CHANNEL_SCOPED_PARAMS) p.delete(k);
  p.set("channel", key);
  return withQuery(pathname, p);
}

/** Up to two letters for a channel without a picture: the first letters of its first two words. */
export function channelInitials(name: string): string {
  const words = name
    .replace(/^@/, "")
    .split(/[\s._-]+/)
    .filter((w) => /\p{L}|\p{N}/u.test(w));
  const letters = words
    .slice(0, 2)
    .map((w) => [...w].find((ch) => /\p{L}|\p{N}/u.test(ch)) ?? "")
    .join("");
  return letters.toLocaleUpperCase() || "?";
}
