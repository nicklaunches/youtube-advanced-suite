import type { FakeVideo } from "./fake-studio.ts";
import { between, unit } from "./random.ts";

/**
 * A content profile for `FakeStudio`: invented videos with their own titles and pull, the places, sites, creators,
 * playlists and comments a demo channel's answers name, and the shape of its numbers. Without one the fake keeps its
 * generic defaults.
 */

export interface ProfileVideo extends FakeVideo {
  /** Relative pull: about 1 is average, a few videos are far above or below. */
  strength: number;
  /** What viewers type into YouTube search to find it, most common first. */
  searchTerms: readonly string[];
}

export interface ProfileCreatorVideo {
  videoId: string;
  title: string;
  durationS: number;
  /** Views and age shown on the audience and research cards. */
  views: number;
  daysAgo: number;
}

/** Another (invented) channel: suggested next to this channel's videos and watched by its audience. */
export interface ProfileCreator {
  channelId: string;
  name: string;
  subscribers: number;
  videos: readonly ProfileCreatorVideo[];
}

export interface ProfileWeighted {
  value: string;
  weight: number;
}

export interface ProfilePlace {
  placeId: string;
  name: string;
  weight: number;
}

export interface ProfilePlaylist {
  playlistId: string;
  title: string;
}

/** A day on which a video got a burst of views from outside (a share, a feature), fading over a few days. */
export interface ProfileSpike {
  videoId: string;
  day: string;
  factor: number;
}

export interface ProfileAuthor {
  name: string;
  handle: string;
}

export interface ProfileReply {
  id: string;
  /** Null for the channel itself. */
  author: ProfileAuthor | null;
  text: string;
  /** ISO time. */
  at: string;
  likes?: number;
}

export interface ProfileThread extends ProfileReply {
  videoId: string;
  hearted?: boolean;
  liked?: boolean;
  replies: readonly ProfileReply[];
}

export interface FakeStudioProfile {
  handle: string;
  videos: readonly ProfileVideo[];
  /** Views a video of strength 1 gets on an ordinary day of its tail; launch days get several times more. */
  scale: number;
  /** Views by weekday, Sunday first, around 1. */
  weekly: readonly number[];
  spikes: readonly ProfileSpike[];
  /** External sources by name. */
  sites: readonly string[];
  creators: readonly ProfileCreator[];
  /** Channel names for the "Channels your audience watches" card. */
  competitors: readonly { name: string; subscribers: number }[];
  playlists: readonly ProfilePlaylist[];
  /** ISO country codes and their weight. */
  countries: readonly ProfileWeighted[];
  /** Country names for the Top geographies card, in the same order as `countries`. */
  countryNames: readonly string[];
  places: readonly ProfilePlace[];
  /** VIEWER_GENDER values (MALE, FEMALE, USER_SPECIFIED) and their weight. */
  genders: readonly ProfileWeighted[];
  threads: readonly ProfileThread[];
  /** The capture time the comment list's relative times are written against. */
  now: string;
}

const DAY_MS = 86_400_000;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** Views of one video on one day: a launch burst that fades in days, a long tail, the weekly rhythm and the spikes. */
export function profileViews(p: FakeStudioProfile, seed: string, video: ProfileVideo, day: string): number {
  const age = daysBetween(video.publishedDay, day);
  const short = video.kind === "short";
  const tau = short ? between(1.2, 2.6, seed, "tau", video.videoId) : between(2.5, 6, seed, "tau", video.videoId);
  const launch = (short ? 24 : 9) * Math.exp(-age / tau);
  const tail = (short ? 0.3 : 0.9) * (1 + age / 45) ** -0.7;
  let v = p.scale * video.strength * (short ? 1.5 : 1) * (launch + tail);
  if (age === 0) v *= 0.55;
  v *= p.weekly[weekday(day)] ?? 1;
  v *= between(0.86, 1.14, seed, "noise", video.videoId, day);
  for (const s of p.spikes)
    if (s.videoId === video.videoId && day >= s.day) v *= 1 + (s.factor - 1) * Math.exp(-daysBetween(s.day, day) / 3.5);
  return Math.round(v);
}

/** -1 for the weakest videos, 1 for the strongest. */
const quality = (v: ProfileVideo) => Math.tanh((v.strength - 1.5) / 2);

/** How much lower a video's retention curve sits on `day` than on its first day: up to 5% after a few months. */
export function retentionDrift(video: FakeVideo, day: string): number {
  return 1 - 0.05 * (1 - Math.exp(-Math.max(0, daysBetween(video.publishedDay, day)) / 40));
}

/**
 * The retention curve of a video as Studio plots it, 100 points. Long videos lose viewers in the first seconds, then
 * fade slowly with a few rewatched moments and drop at the end screen; Shorts dip, flatten and rise again where viewers
 * loop. Later captures sit a little lower: the first viewers are the most loyal.
 */
export function profileRetention(seed: string, video: ProfileVideo, endDay: string): { x: number; y: number }[] {
  const id = video.videoId;
  const q = quality(video);
  const drift = retentionDrift(video, endDay);
  const ys: number[] = [];
  if (video.kind === "short") {
    const dip = between(72, 86, seed, "dip", id) + 6 * q;
    const end = between(54, 68, seed, "end", id) + 8 * q;
    const loop = between(3, 9, seed, "loop", id);
    for (let i = 0; i < 100; i++) {
      const f = i / 99;
      let y: number;
      if (f < 0.12) y = 100 - (100 - dip) * (f / 0.12) ** 0.7;
      else if (f < 0.9) y = dip - (dip - end) * ((f - 0.12) / 0.78);
      else y = end + loop * ((f - 0.9) / 0.1);
      ys.push(f < 0.12 ? y : y * drift);
    }
  } else {
    const hook = between(60, 72, seed, "hook", id) + 8 * q;
    const end = between(26, 38, seed, "end", id) + 9 * q;
    const k = between(1.1, 2.4, seed, "k", id);
    const bumps = Array.from({ length: 1 + Math.floor(unit(seed, "bumps", id) * 3) }, (_, b) => ({
      at: between(0.2, 0.85, seed, "bump-at", id, b),
      height: between(2, 7, seed, "bump-h", id, b),
      width: between(0.015, 0.045, seed, "bump-w", id, b),
    }));
    for (let i = 0; i < 100; i++) {
      const f = i / 99;
      let y: number;
      if (f < 0.06) y = 100 - (100 - hook) * (f / 0.06) ** 0.55;
      else {
        const t = (f - 0.06) / 0.94;
        y = end + ((hook - end) * (Math.exp(-k * t) - Math.exp(-k))) / (1 - Math.exp(-k));
        for (const b of bumps) y += b.height * Math.exp(-(((f - b.at) / b.width) ** 2));
        y *= drift;
      }
      if (f > 0.95) y *= 1 - 0.35 * ((f - 0.95) / 0.05) ** 1.5;
      ys.push(y);
    }
  }
  return ys.map((y, i) => ({
    x: Math.round(video.durationS * (i / 99) * 10) / 10,
    y: Math.round((y + between(-0.5, 0.5, seed, "retn", id, i)) * 10) / 10,
  }));
}

/** Studio's traffic source mix of a long video and of a Short. Search grows as a video ages; Shorts live in the feed. */
const LONG_SOURCES: readonly ProfileWeighted[] = [
  { value: "SUBSCRIBER", weight: 0.3 },
  { value: "YT_RELATED", weight: 0.29 },
  { value: "YT_SEARCH", weight: 0.17 },
  { value: "UNKNOWN_MOBILE_OR_DIRECT", weight: 0.05 },
  { value: "YT_CHANNEL", weight: 0.04 },
  { value: "EXT_URL", weight: 0.04 },
  { value: "PLAYLIST", weight: 0.03 },
  { value: "NOTIFICATION", weight: 0.03 },
  { value: "END_SCREEN", weight: 0.03 },
  { value: "YT_OTHER_PAGE", weight: 0.02 },
];
const SHORT_SOURCES: readonly ProfileWeighted[] = [
  { value: "SHORTS", weight: 0.72 },
  { value: "YT_SEARCH", weight: 0.06 },
  { value: "SUBSCRIBER", weight: 0.05 },
  { value: "YT_CHANNEL", weight: 0.05 },
  { value: "YT_RELATED", weight: 0.04 },
  { value: "UNKNOWN_MOBILE_OR_DIRECT", weight: 0.03 },
  { value: "NOTIFICATION", weight: 0.02 },
  { value: "EXT_URL", weight: 0.01 },
  { value: "PLAYLIST", weight: 0.01 },
];
const DEVICES = {
  long: [
    { value: "MOBILE", weight: 0.52 },
    { value: "DESKTOP", weight: 0.24 },
    { value: "TV", weight: 0.2 },
    { value: "TABLET", weight: 0.04 },
  ],
  short: [
    { value: "MOBILE", weight: 0.9 },
    { value: "TABLET", weight: 0.04 },
    { value: "DESKTOP", weight: 0.04 },
    { value: "TV", weight: 0.02 },
  ],
};
const AGES: readonly ProfileWeighted[] = [
  { value: "AGE_13_17", weight: 0.04 },
  { value: "AGE_18_24", weight: 0.17 },
  { value: "AGE_25_34", weight: 0.3 },
  { value: "AGE_35_44", weight: 0.23 },
  { value: "AGE_45_54", weight: 0.14 },
  { value: "AGE_55_64", weight: 0.08 },
  { value: "AGE_65_PLUS", weight: 0.04 },
];
const BROWSE = ["Home", "Subscriptions", "Watch later"];
const NOTIFICATIONS = ["New upload notifications", "Recommended video notifications"];
const OTHER_PAGES = ["History", "Library"];

/** Weights of a breakdown for one video, before the per-video variation. Null for a dimension the profile leaves alone. */
function baseWeights(p: FakeStudioProfile, dimension: string, video: ProfileVideo, endDay: string) {
  const short = video.kind === "short";
  switch (dimension) {
    case "TRAFFIC_SOURCE_TYPE": {
      const search = Math.min(1.7, 0.7 + daysBetween(video.publishedDay, endDay) / 150);
      return (short ? SHORT_SOURCES : LONG_SOURCES).map((s) =>
        s.value === "YT_SEARCH" ? { ...s, weight: s.weight * search } : s,
      );
    }
    case "COUNTRY":
      return p.countries;
    case "CITY":
      return p.places.map((c) => ({ value: c.placeId, weight: c.weight }));
    case "VIEWER_GENDER":
      return p.genders;
    case "VIEWER_AGE":
      return AGES;
    case "DEVICE_PLATFORM_TYPE":
      return short ? DEVICES.short : DEVICES.long;
    case "SUBSCRIBED_TO_UPLOADER_STATE": {
      const sub = short ? 0.06 : 0.18;
      return [
        { value: "NOT_SUBSCRIBED", weight: 1 - sub },
        { value: "SUBSCRIBED", weight: sub },
      ];
    }
    default:
      return null;
  }
}

/** Places with fewer views than this share of a video are left out of its table, as Studio leaves out small rows. */
const SMALLEST_SHARE: Record<string, number> = { COUNTRY: 0.012, CITY: 0.012 };

/** Studio's city table covers only the views it can place, not every view. */
const CITY_COVERAGE = 0.62;

/** How a video's views split across a breakdown's values, or null when the profile has no opinion on it. */
export function profileShares(
  p: FakeStudioProfile,
  seed: string,
  dimension: string,
  video: ProfileVideo,
  endDay: string,
): { value: string; share: number }[] | null {
  const base = baseWeights(p, dimension, video, endDay);
  if (!base) return null;
  const raw = base.map((w) => ({
    value: w.value,
    weight: w.weight * between(0.8, 1.2, seed, dimension, video.videoId, w.value),
  }));
  const sum = raw.reduce((s, w) => s + w.weight, 0);
  const total = dimension === "CITY" ? CITY_COVERAGE : 1;
  const shares = raw.map((w) => ({ value: w.value, share: (w.weight / sum) * total }));
  const floor = SMALLEST_SHARE[dimension];
  return floor ? shares.filter((s) => s.share >= floor * between(0.6, 1.6, seed, "floor", video.videoId)) : shares;
}

/** Detail values (after the dot) of a source type for one video, with their weights. */
export function profileDetails(p: FakeStudioProfile, seed: string, sourceType: string, video: ProfileVideo) {
  const pick = <T>(list: readonly T[], n: number, salt: string): T[] =>
    [...list]
      .map((x, i) => ({ x, r: unit(seed, salt, video.videoId, i) }))
      .sort((a, b) => a.r - b.r)
      .slice(0, n)
      .map((e) => e.x);
  const fading = (values: readonly string[], salt: string) =>
    values.map((value, i) => ({ value, weight: between(0.7, 1.3, seed, salt, video.videoId, i) / (i + 1) ** 0.9 }));
  const others = p.videos.filter((v) => v.videoId !== video.videoId);
  switch (sourceType) {
    case "YT_SEARCH":
      return fading(video.searchTerms, "term");
    case "YT_RELATED": {
      const alike = others.filter((v) => v.kind === video.kind);
      const own = [...alike].sort((a, b) => b.strength - a.strength).slice(0, 3);
      const more = pick(
        alike.filter((v) => !own.includes(v)),
        3,
        "related",
      );
      const theirs = pick(
        p.creators.flatMap((c) => c.videos),
        3,
        "related-creator",
      );
      return [
        ...fading(
          [...own, ...more].map((v) => v.videoId),
          "related-own",
        ),
        ...fading(
          theirs.map((v) => v.videoId),
          "related-theirs",
        ).map((d) => ({ ...d, weight: d.weight * 0.45 })),
      ];
    }
    case "END_SCREEN": {
      const long = others.filter((v) => v.kind !== "short");
      const later = long
        .filter((v) => v.publishedDay > video.publishedDay)
        .sort((a, b) => a.publishedDay.localeCompare(b.publishedDay));
      const targets = later.length ? later.slice(0, 2) : long.slice(0, 2);
      const best = [...long].sort((a, b) => b.strength - a.strength)[0];
      return fading([...new Set([...targets, ...(best ? [best] : [])].map((v) => v.videoId))], "end-screen");
    }
    case "EXT_URL":
      return fading(pick(p.sites, 2 + Math.floor(unit(seed, "sites", video.videoId) * 4), "site"), "site-w");
    case "YT_CHANNEL":
      return [
        { value: CHANNEL_SELF, weight: 0.8 },
        ...fading(
          pick(p.creators, 2, "channel").map((c) => c.channelId),
          "channel-w",
        ).map((d) => ({ ...d, weight: d.weight * 0.15 })),
      ];
    case "PLAYLIST":
      return fading(
        pick(p.playlists, 1 + Math.floor(unit(seed, "lists", video.videoId) * 2), "playlist").map((l) => l.playlistId),
        "playlist-w",
      );
    case "SUBSCRIBER":
      return BROWSE.map((value, i) => ({ value, weight: [0.78, 0.17, 0.05][i] as number }));
    case "NOTIFICATION":
      return NOTIFICATIONS.map((value, i) => ({ value, weight: i === 0 ? 0.85 : 0.15 }));
    case "YT_OTHER_PAGE":
      return OTHER_PAGES.map((value, i) => ({ value, weight: i === 0 ? 0.7 : 0.3 }));
    default:
      return [];
  }
}

/** Stands for the channel's own id in `profileDetails`; the fake puts its channel id in its place. */
export const CHANNEL_SELF = "\u0000self";

/** Studio's English relative time of `at` seen from `now`, as the comment list writes it. */
export function relativeTime(at: string, now: string): string {
  const ms = Math.max(0, Date.parse(now) - Date.parse(at));
  const steps: [string, number][] = [
    ["year", 365 * DAY_MS],
    ["month", 30 * DAY_MS],
    ["week", 7 * DAY_MS],
    ["day", DAY_MS],
    ["hour", 3_600_000],
    ["minute", 60_000],
  ];
  for (const [name, size] of steps) {
    const n = Math.floor(ms / size);
    if (n >= 1) return `${n} ${name}${n === 1 ? "" : "s"} ago`;
  }
  return "1 minute ago";
}

/** A like count as Studio abbreviates it. */
export const compactCount = (n: number) =>
  n >= 1_000_000
    ? `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M`
    : n >= 1000
      ? `${(n / 1e3).toFixed(1).replace(/\.0$/, "")}K`
      : String(n);
