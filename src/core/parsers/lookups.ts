/** Side tables that Studio joins to a node through connectors. Read leniently: a bad entry is skipped, never fatal. */

export interface VideoMeta {
  videoId: string;
  channelId: string | null;
  title: string | null;
  /** ISO timestamp. */
  publishedAt: string | null;
  durationS: number | null;
  privacy: string | null;
  /** What Studio says the video is; null when the answer does not say (then the stored kind is kept). */
  kind: VideoKind | null;
}

export type VideoKind = "video" | "short" | "live";

export interface TrafficSourceMeta {
  /** The full TRAFFIC_SOURCE_DETAIL value, e.g. "YT_RELATED.<video id>". */
  key: string;
  videoId: string | null;
  channelId: string | null;
  playlistId: string | null;
  title: string | null;
}

export interface Lookups {
  trafficSources: Map<string, TrafficSourceMeta>;
  videos: Map<string, VideoMeta>;
  channels: Map<string, string | null>;
  playlists: Map<string, string | null>;
  places: Map<string, string | null>;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown): string | null => (typeof x === "string" && x ? x : null);
const num = (x: unknown): number | null => {
  const n = typeof x === "string" ? Number(x) : typeof x === "number" ? x : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

function list(value: unknown, outer: string, inner: string): Record<string, unknown>[] {
  if (!isObj(value) || !isObj(value[outer])) return [];
  const arr = (value[outer] as Record<string, unknown>)[inner];
  return Array.isArray(arr) ? arr.filter(isObj) : [];
}

const OFF = /^(|false|0|.*_UNSPECIFIED|.*_NONE)$/i;

/**
 * The kind a video-list entry states, from the fields `VIDEO_KIND_MASK` asks for: the content type when it names one
 * (`...SHORT...`, `...LIVE...`, `...VIDEO...`), else a live stream block with any field set, else the Shorts flag
 * `publicShorts.isShortsRenderable` (true for a Short, false for a video). Null when none of them is in the answer,
 * as in every answer to the plain mask. Never guessed from the length.
 */
export function videoKindOf(v: Record<string, unknown>): VideoKind | null {
  const type = str(v.contentType)?.toUpperCase();
  if (type?.includes("SHORT")) return "short";
  if (type?.includes("LIVE")) return "live";
  if (type?.includes("VIDEO") || type?.includes("UPLOAD")) return "video";
  const live = isObj(v.livestream) ? v.livestream : null;
  const set = (x: unknown): boolean =>
    x === true || (typeof x === "string" && !OFF.test(x)) || (isObj(x) && Object.values(x).some(set));
  if (live && Object.values(live).some(set)) return "live";
  const shorts = isObj(v.publicShorts) ? v.publicShorts.isShortsRenderable : undefined;
  if (shorts === true) return "short";
  if (shorts === false) return "video";
  return null;
}

export function parseVideoList(value: unknown): VideoMeta[] {
  const out: VideoMeta[] = [];
  for (const v of list(value, "getCreatorVideos", "videos")) {
    const videoId = str(v.videoId);
    if (!videoId) continue;
    const published = num(v.timePublishedSeconds);
    out.push({
      videoId,
      channelId: str(v.channelId),
      title: str(v.title),
      publishedAt: published === null ? null : new Date(published * 1000).toISOString(),
      durationS: num(v.lengthSeconds),
      privacy: str(v.privacy),
      kind: videoKindOf(v),
    });
  }
  return out;
}

/** Reads the side tables returned with one node. Keys are the lookup names used by the query builder. */
export function parseLookups(lookups: Partial<Record<string, unknown>> = {}): Lookups {
  const out: Lookups = {
    trafficSources: new Map(),
    videos: new Map(),
    channels: new Map(),
    playlists: new Map(),
    places: new Map(),
  };
  for (const t of list(lookups.traffic_sources, "getTrafficSources", "trafficSources")) {
    const value = isObj(t.value) ? t.value : {};
    const id = isObj(value.id) ? value.id : {};
    const key = str(t.key) ?? str(id.detail);
    if (!key) continue;
    const metadata = isObj(value.metadata) ? value.metadata : {};
    out.trafficSources.set(key, {
      key,
      videoId: str(value.videoId),
      channelId: str(value.channelId),
      playlistId: str(value.playlistId),
      title: str(metadata.title),
    });
  }
  for (const v of parseVideoList(lookups.videos)) out.videos.set(v.videoId, v);
  for (const c of list(lookups.channels, "getCreatorChannels", "channels")) {
    const id = str(c.channelId);
    if (id) out.channels.set(id, str(c.title));
  }
  for (const p of list(lookups.playlists, "getCreatorPlaylists", "playlists")) {
    const id = str(p.playlistId);
    if (id) out.playlists.set(id, str(p.title));
  }
  for (const p of list(lookups.places, "getPlaces", "places")) {
    const id = str(p.placeId);
    if (id) out.places.set(id, str(p.name));
  }
  return out;
}
