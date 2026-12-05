import { addDays } from "../core/util/dates.ts";
import { fakeCommentId, fakeReplyId } from "../testing/fake-comments.ts";
import type {
  FakeStudioProfile,
  ProfileCreator,
  ProfileReply,
  ProfileSpike,
  ProfileThread,
  ProfileVideo,
} from "../testing/fake-profile.ts";
import { fakeChannelId, fakePlaceId, fakePlaylistId, fakeVideoId } from "../testing/fake-studio.ts";
import { between, hash32, unit } from "../testing/random.ts";
import { DEMO_CITIES, DEMO_COMPETITORS_HOLLOWSHAFT, DEMO_COMPETITORS_WOBBLY, DEMO_COUNTRIES } from "./audience.ts";
import { HOLLOWSHAFT_LAB, WOBBLY_TABLE_WORKSHOP } from "./channels.ts";
import { HOLLOWSHAFT_COMMENTS } from "./comments-hollowshaft.ts";
import { WOBBLY_COMMENTS } from "./comments-wobbly.ts";
import {
  DEMO_CREATORS_HOLLOWSHAFT,
  DEMO_CREATORS_WOBBLY,
  DEMO_EXTERNAL_SITES,
  DEMO_EXTERNAL_SITES_WOBBLY,
  DEMO_PLAYLISTS_HOLLOWSHAFT,
  DEMO_PLAYLISTS_WOBBLY,
} from "./traffic.ts";
import type { DemoChannel, DemoComment, DemoCreator } from "./types.ts";
import { DEMO_VIEWERS } from "./viewers.ts";

const COUNTRY_CODES: Record<string, string> = {
  "United States": "US",
  "United Kingdom": "GB",
  India: "IN",
  Canada: "CA",
  Australia: "AU",
  Germany: "DE",
  France: "FR",
  Netherlands: "NL",
  Poland: "PL",
  Brazil: "BR",
  Philippines: "PH",
  Indonesia: "ID",
  Sweden: "SE",
  Norway: "NO",
  Mexico: "MX",
  Ireland: "IE",
  Singapore: "SG",
  "South Africa": "ZA",
  "New Zealand": "NZ",
  Spain: "ES",
  Italy: "IT",
  Turkey: "TR",
  Japan: "JP",
  Egypt: "EG",
};

/** Everything about one demo channel that does not change between captures. */
interface ChannelPlan {
  channel: DemoChannel;
  comments: readonly DemoComment[];
  creators: readonly DemoCreator[];
  competitors: readonly string[];
  playlists: readonly string[];
  sites: readonly string[];
  /** Views of an average video on an ordinary day of its tail. */
  scale: number;
  playlistBase: number;
  commentBase: number;
  genders: readonly [number, number, number];
  /** Bursts of outside views: video index, days ago, factor. */
  spikes: readonly [number, number, number][];
}

const PLANS: readonly ChannelPlan[] = [
  {
    channel: HOLLOWSHAFT_LAB,
    comments: HOLLOWSHAFT_COMMENTS,
    creators: DEMO_CREATORS_HOLLOWSHAFT,
    competitors: DEMO_COMPETITORS_HOLLOWSHAFT,
    playlists: DEMO_PLAYLISTS_HOLLOWSHAFT,
    sites: DEMO_EXTERNAL_SITES,
    scale: 260,
    playlistBase: 1000,
    commentBase: 100_000,
    genders: [79, 20, 1],
    spikes: [
      [17, 61, 5],
      [28, 140, 3.4],
      [14, 33, 2.6],
      [5, 9, 2.2],
    ],
  },
  {
    channel: WOBBLY_TABLE_WORKSHOP,
    comments: WOBBLY_COMMENTS,
    creators: DEMO_CREATORS_WOBBLY,
    competitors: DEMO_COMPETITORS_WOBBLY,
    playlists: DEMO_PLAYLISTS_WOBBLY,
    sites: DEMO_EXTERNAL_SITES_WOBBLY,
    scale: 45,
    playlistBase: 2000,
    commentBase: 200_000,
    genders: [63, 36, 1],
    spikes: [
      [4, 19, 6],
      [2, 50, 2.5],
    ],
  },
];

export const DEMO_SEED = "demo";

/** A creator's id and video ids depend on its name only, so the same creator is the same channel next to both. */
const creatorIndex = new Map<string, number>(
  [...new Set(PLANS.flatMap((p) => p.creators.map((c) => c.name)))].map((name, i) => [name, i]),
);

function creatorsOf(plan: ChannelPlan): ProfileCreator[] {
  return plan.creators.map((c) => {
    const i = creatorIndex.get(c.name) as number;
    return {
      channelId: fakeChannelId(300 + i),
      name: c.name,
      subscribers: Math.round(between(6_000, 640_000, DEMO_SEED, "creator-subs", c.name) / 100) * 100,
      videos: c.videoTitles.map((title, k) => {
        const daysAgo = Math.round(between(4, 720, DEMO_SEED, "creator-age", c.name, k));
        return {
          videoId: fakeVideoId(6000 + i * 10 + k),
          title,
          durationS: Math.round(between(260, 1500, DEMO_SEED, "creator-length", c.name, k)),
          views: Math.round(between(3_000, 900_000, DEMO_SEED, "creator-views", c.name, k) / 10) * 10,
          daysAgo,
        };
      }),
    };
  });
}

/** Where a time falls between two others: early times are likelier, as comments come soon after a video goes out. */
const early = (from: number, to: number, u: number, power: number) => from + (to - from) * u ** power;

function threadsOf(plan: ChannelPlan, videos: readonly ProfileVideo[], now: number): ProfileThread[] {
  const published = (v: ProfileVideo) => Date.parse(`${v.publishedDay}T15:00:00Z`);
  const viewer = (...salt: (string | number)[]) =>
    DEMO_VIEWERS[hash32(DEMO_SEED, "viewer", ...salt) % DEMO_VIEWERS.length];
  const out: ProfileThread[] = [];
  for (const [i, c] of plan.comments.entries()) {
    const video = plan.channel.videos[c.videoIndex];
    const v = video && videos.find((x) => x.videoId === video.videoId);
    if (!v) continue;
    const id = plan.commentBase + i + 1;
    const start = published(v) + 20 * 60_000;
    const end = Math.max(start + 60_000, now - 10 * 60_000);
    const at = early(start, end, unit(DEMO_SEED, "comment-at", id), 2.4);
    const author = viewer(id) ?? DEMO_VIEWERS[0];
    const replies: ProfileReply[] = [];
    let last = at;
    for (const [k, text] of (c.replies ?? []).entries()) {
      last = early(last + 30 * 60_000, Math.max(last + 31 * 60_000, end), unit(DEMO_SEED, "reply-at", id, k), 2);
      let who = viewer(id, k);
      if (who?.handle === author?.handle) who = viewer(id, k, "again");
      replies.push({
        id: fakeReplyId(id, replies.length + 1),
        author: who ?? null,
        text,
        at: new Date(Math.min(last, end)).toISOString(),
        likes: Math.floor(unit(DEMO_SEED, "reply-likes", id, k) * 6),
      });
    }
    if (c.ownerReply) {
      const answer = early(at + 2 * 3_600_000, Math.max(at + 3 * 3_600_000, end), unit(DEMO_SEED, "owner-at", id), 3);
      replies.push({
        id: fakeReplyId(id, replies.length + 1),
        author: null,
        text: c.ownerReply,
        at: new Date(Math.min(answer, end)).toISOString(),
        likes: Math.max(1, Math.round((c.likes ?? 2) * between(0.2, 0.6, DEMO_SEED, "owner-likes", id))),
      });
    }
    replies.sort((a, b) => a.at.localeCompare(b.at));
    out.push({
      id: fakeCommentId(id),
      videoId: v.videoId,
      author: author ?? null,
      text: c.text,
      at: new Date(at).toISOString(),
      ...(c.likes ? { likes: c.likes } : {}),
      ...(c.hearted ? { hearted: true } : {}),
      ...(c.hearted || unit(DEMO_SEED, "liked", id) < 0.25 ? { liked: true } : {}),
      replies,
    });
  }
  return out;
}

export interface DemoChannelProfile {
  channel: DemoChannel;
  profile: FakeStudioProfile;
  /** First day of the channel's daily data. */
  startDay: string;
  days: number;
}

/**
 * The content profile of a demo channel as Studio would answer at `now`, for a build whose last capture is on `today`
 * (the local day). Videos and the days they went public count back from `today`; comments written after `now` are left
 * out, so earlier captures see fewer.
 */
export function demoChannelProfile(index: 0 | 1, today: string, now: Date): DemoChannelProfile {
  const plan = PLANS[index] as ChannelPlan;
  const ch = plan.channel;
  const videos: ProfileVideo[] = ch.videos.map((v) => ({
    videoId: v.videoId,
    title: v.title,
    publishedDay: addDays(today, -v.publishedDaysAgo),
    durationS: v.durationS,
    kind: v.kind === "short" ? "short" : "video",
    privacy: "PUBLIC",
    strength: v.strength,
    searchTerms: v.searchTerms,
  }));
  const spikes: ProfileSpike[] = plan.spikes.map(([i, daysAgo, factor]) => ({
    videoId: ch.videos[i]?.videoId as string,
    day: addDays(today, -daysAgo),
    factor,
  }));
  const countries = DEMO_COUNTRIES.map((c) => ({ value: COUNTRY_CODES[c.name] as string, weight: c.weight }));
  const [male, female, other] = plan.genders;
  const nowMs = now.getTime();
  const threads = threadsOf(plan, videos, nowMs).filter((t) => Date.parse(t.at) <= nowMs);
  const profile: FakeStudioProfile = {
    handle: ch.handle,
    videos,
    scale: plan.scale,
    weekly: [1.12, 0.93, 0.92, 0.95, 0.97, 1.01, 1.1],
    spikes,
    sites: plan.sites,
    creators: creatorsOf(plan),
    competitors: plan.competitors.map((name) => ({
      name,
      subscribers: Math.round(between(4_000, 1_200_000, DEMO_SEED, "competitor", name) / 100) * 100,
    })),
    playlists: plan.playlists.map((title, i) => ({ playlistId: fakePlaylistId(plan.playlistBase + i + 1), title })),
    countries,
    countryNames: DEMO_COUNTRIES.map((c) => c.name),
    places: DEMO_CITIES.map((c, i) => ({ placeId: fakePlaceId(1001 + i), name: c.city, weight: c.weight })),
    genders: [
      { value: "MALE", weight: male },
      { value: "FEMALE", weight: female },
      { value: "USER_SPECIFIED", weight: other },
    ],
    threads: threads.map((t) => ({ ...t, replies: t.replies.filter((r) => Date.parse(r.at) <= nowMs) })),
    now: now.toISOString(),
  };
  const days = ch.historyDays;
  return { channel: ch, profile, startDay: addDays(today, -(days - 1)), days };
}

export const DEMO_CHANNEL_COUNT = PLANS.length;
