import { CREATOR_CHANNELS_PATH } from "../core/avatar.ts";
import { checkCompatibility, isKnownDimension, isKnownMetric } from "../core/catalog/index.ts";
import {
  channelTabFromBrowseId,
  INSIGHT_BROWSE_IDS,
  type InsightTab,
  tabFromBrowseId,
} from "../core/catalog/insights.ts";
import { COMMENTS_PATH } from "../core/comments/request.ts";
import { decodeChannelParams, decodeContinuation } from "../core/insights/channel-request.ts";
import { decodeInsightParams } from "../core/insights/request.ts";
import { BROWSE_PATH, JOIN_PATH, type TransportResponse } from "../core/query/transport.ts";
import type { Connector, JoinNode, JoinQuery, WireDimensionColumn, WireMetricColumn } from "../core/query/types.ts";
import { addDays, dayIdToIso, isoToDayId } from "../core/util/dates.ts";
import { fakeChannelTab, fakeResearchGrid } from "./fake-channel-tabs.ts";
import { fakeCommentPageCount, fakeCommentsPage, fakeCommentsToken } from "./fake-comments.ts";
import {
  CHANNEL_SELF,
  daysBetween,
  type FakeStudioProfile,
  type ProfileVideo,
  profileDetails,
  profileRetention,
  profileShares,
  profileViews,
  retentionDrift,
} from "./fake-profile.ts";
import { between, unit } from "./random.ts";

/**
 * A stand-in for YouTube Studio's analytics endpoints, with made-up videos and numbers. It answers the join, insight
 * and comment list requests this project sends with the same wire shapes Studio uses, including its error behaviour: an
 * unknown enum name gives HTTP 400 naming the nodes, an invalid metric and dimension combination fails every node of
 * the request. Every number is derived from a seed, so two instances with the same options answer identically.
 */

export interface FakeVideo {
  videoId: string;
  title: string;
  /** ISO day. */
  publishedDay: string;
  durationS: number;
  kind: "video" | "short" | "live";
  privacy: "PUBLIC";
}

export interface FakeStudioOptions {
  channelId?: string;
  channelTitle?: string;
  videoCount?: number;
  /** Last day with data (ISO). */
  endDay?: string;
  /** Number of days with data, ending on `endDay`. */
  days?: number;
  seed?: string;
  /**
   * The picture `get_creator_channels` names. The default is on a host the avatar download refuses, so nothing leaves
   * the process unless a test passes an allowed URL and its own fetch.
   */
  avatarUrl?: string | null;
  /** Numbers of the videos (1 is the oldest) that are live streams instead of long videos. */
  liveVideos?: readonly number[];
  /** Numbers of the videos whose video-list entry states no kind, as an answer to the plain mask does. */
  unmarkedVideos?: readonly number[];
  /** Refuse the kind fields of the video-list mask with HTTP 400, as Studio would refuse a field it does not know. */
  refuseKindMask?: boolean;
  /**
   * Invented content to answer with instead of the generated defaults: the videos (those published after `endDay` are
   * left out, so an earlier `endDay` gives an earlier state of the channel), the shape of their numbers, the names in
   * traffic details and on the channel tabs, and the comment list. `videoCount`, `liveVideos` and `unmarkedVideos` are
   * ignored with a profile.
   */
  profile?: FakeStudioProfile;
  /**
   * Daily numbers of a profile already worked out, shared by fakes of the same profile, seed and channel at different
   * `endDay`s so each day is computed once. Its values do not depend on `endDay`.
   */
  profileCache?: FakeProfileCache;
}

export interface FakeProfileCache {
  views: Map<string, number>;
  cells: Map<string, Map<string, number>>;
  lastCell: Map<string, { set: string; cell: Cell }>;
  sums: Map<string, { views: number[]; values: number[][] }>;
}

const metricSets = new WeakMap<readonly string[], string>();

export const newFakeProfileCache = (): FakeProfileCache => ({
  views: new Map(),
  cells: new Map(),
  lastCell: new Map(),
  sums: new Map(),
});

/** The video-list mask fields the fake states a kind in. */
const KIND_MASK_FIELDS = ["contentType", "publicShorts", "livestream"] as const;

export const FAKE_AVATAR_URL = "https://avatar.example/fake-channel=s88-c-k";

export const FAKE_CHANNEL_ID = "UCFakeChannel00000000001";
export const fakeVideoId = (n: number) => `FakeVid${String(n).padStart(4, "0")}`;
export const fakeChannelId = (n: number) => `UCFakeChannel${String(n).padStart(11, "0")}`;
export const fakePlaylistId = (n: number) => `PLFakePlaylist${String(n).padStart(4, "0")}`;
export const fakePlaceId = (n: number) => `FakePlace${String(n).padStart(4, "0")}`;

const TOPICS = [
  "How a gearbox works",
  "Inside a jet engine",
  "Why bridges hum",
  "The lock that cannot be picked",
  "How a fridge moves heat",
  "Inside a mechanical watch",
  "How elevators stay safe",
  "Why ships float",
  "The pump in every car",
  "How a turbine spins",
];

const STRING_DIMENSIONS = new Set([
  "COUNTRY",
  "VIDEO",
  "CITY",
  "TRAFFIC_SOURCE_DETAIL",
  "PLAYLIST",
  "SUBTITLE_LANGUAGE",
]);

const BREAKDOWN_VALUES: Record<string, readonly string[]> = {
  TRAFFIC_SOURCE_TYPE: [
    "YT_RELATED",
    "YT_SEARCH",
    "SUBSCRIBER",
    "YT_CHANNEL",
    "EXT_URL",
    "UNKNOWN_MOBILE_OR_DIRECT",
    "PLAYLIST",
    "NOTIFICATION",
    "YT_OTHER_PAGE",
    "END_SCREEN",
  ],
  COUNTRY: ["US", "GB", "IN", "DE", "CA", "AU", "FR", "BR", "NL", "PL"],
  DEVICE_PLATFORM_TYPE: ["MOBILE", "DESKTOP", "TV", "TABLET"],
  SUBSCRIBED_TO_UPLOADER_STATE: ["NOT_SUBSCRIBED", "SUBSCRIBED"],
  VIEWER_AGE: ["AGE_18_24", "AGE_25_34", "AGE_35_44", "AGE_45_54", "AGE_55_64"],
  VIEWER_GENDER: ["FEMALE", "MALE"],
  CITY: [1, 2, 3, 4, 5, 6].map(fakePlaceId),
};

const SEARCH_TERMS = [
  "how it works",
  "engine explained",
  "gearbox animation",
  "cross section view",
  "how does it spin",
  "machine inside",
];
const SITES = ["example.com", "example.org", "example.net", "Fake Chat App"];

type Unit = "counts" | "milliseconds" | "percentages" | "ratios";

/** Units of the metrics the fake computes on purpose. Any other known metric is treated as a count. */
const UNITS: Record<string, Unit> = {
  EXTERNAL_WATCH_TIME: "milliseconds",
  AVERAGE_WATCH_TIME: "milliseconds",
  AVERAGE_WATCH_PERCENTAGE: "percentages",
  VIDEO_THUMBNAIL_IMPRESSIONS_VTR: "percentages",
  SHORTS_FEED_IMPRESSIONS_VTR: "percentages",
  LIKES_PER_LIKES_PLUS_DISLIKES_PERCENT: "percentages",
  ENDSCREEN_ELEMENT_CLICK_RATE: "percentages",
  CO_VIEW_RATE: "percentages",
  AVERAGE_VIEWS_PER_VIEWER: "ratios",
};

/** Metrics that are averages: aggregated weighted by views, not summed. */
const AVERAGED = new Set([
  "AVERAGE_WATCH_TIME",
  ...Object.keys(UNITS).filter((k) => UNITS[k] === "percentages" || UNITS[k] === "ratios"),
]);

const COUNT_RATES: Record<string, number> = {
  ENGAGED_VIEWS: 0.92,
  VIDEO_THUMBNAIL_IMPRESSIONS: 14,
  SHORTS_FEED_IMPRESSIONS: 3,
  ESTIMATED_UNIQUE_VIEWERS: 0.8,
  NEW_VIEWERS: 0.55,
  RETURNING_VIEWERS: 0.25,
  SUBSCRIBERS_GAINED: 0.012,
  SUBSCRIBERS_LOST: 0.003,
  RATINGS_LIKES: 0.04,
  RATINGS_DISLIKES: 0.002,
  TOTAL_COMMENTS: 0.004,
  SHARINGS: 0.005,
  PLAYLIST_SAVES_ADDED: 0.003,
  NONSUBSCRIBER_VIEWS: 0.85,
  FIRST_VIEWS: 0.6,
};

const unitOf = (metric: string): Unit => UNITS[metric] ?? "counts";

interface Cell {
  views: number;
  values: Map<string, number>;
}

function badRequest(message: string, violations?: { field: string; description: string }[]): TransportResponse {
  const error: Record<string, unknown> = { code: 400, message, status: "INVALID_ARGUMENT" };
  if (violations?.length)
    error.details = [{ "@type": "type.googleapis.com/google.rpc.BadRequest", fieldViolations: violations }];
  return { status: 400, json: { error } };
}

export class FakeStudio {
  readonly channelId: string;
  readonly channelTitle: string;
  readonly videos: FakeVideo[];
  readonly endDay: string;
  readonly startDay: string;
  readonly seed: string;
  readonly avatarUrl: string | null;
  readonly unmarked: ReadonlySet<string>;
  readonly refuseKindMask: boolean;
  readonly profile: FakeStudioProfile | null;
  readonly channelHandle: string;
  readonly #cache: {
    views: Map<string, number>;
    cells: Map<string, Map<string, number>>;
    shares: Map<string, { value: string; share: number }[]>;
    retention: Map<string, { x: number; y: number }[]>;
    lastCell: Map<string, { set: string; cell: Cell }>;
    sums: Map<string, { views: number[]; values: number[][] }>;
  };
  /** Every request received, for assertions. */
  readonly requests: { path: string; body: unknown }[] = [];

  constructor(options: FakeStudioOptions = {}) {
    this.channelId = options.channelId ?? FAKE_CHANNEL_ID;
    this.channelTitle = options.channelTitle ?? "Demo Channel";
    this.seed = options.seed ?? "demo";
    this.avatarUrl = options.avatarUrl === undefined ? FAKE_AVATAR_URL : options.avatarUrl;
    this.endDay = options.endDay ?? "2026-11-30";
    const days = options.days ?? 90;
    this.startDay = addDays(this.endDay, -(days - 1));
    const count = options.videoCount ?? 30;
    const live = new Set(options.liveVideos ?? []);
    this.unmarked = new Set((options.unmarkedVideos ?? []).map(fakeVideoId));
    this.refuseKindMask = options.refuseKindMask ?? false;
    this.channelHandle = options.profile?.handle ?? "@demochannel";
    this.#cache = {
      views: options.profileCache?.views ?? new Map(),
      cells: options.profileCache?.cells ?? new Map(),
      shares: new Map(),
      retention: new Map(),
      lastCell: options.profileCache?.lastCell ?? new Map(),
      sums: options.profileCache?.sums ?? new Map(),
    };
    if (options.profile) {
      const end = this.endDay;
      const videos = options.profile.videos.filter((v) => v.publishedDay <= end);
      this.videos = videos;
      this.profile = { ...options.profile, videos };
      return;
    }
    this.profile = null;
    this.videos = Array.from({ length: count }, (_, i) => {
      const n = i + 1;
      const short = n % 3 === 0 && !live.has(n);
      const age = Math.round(((count - i) / count) * (days + 60)) - 5;
      return {
        videoId: fakeVideoId(n),
        title: `${TOPICS[i % TOPICS.length]}${i >= TOPICS.length ? ` (part ${Math.floor(i / TOPICS.length) + 1})` : ""}`,
        publishedDay: addDays(this.endDay, -Math.max(1, age)),
        durationS: short
          ? Math.round(between(18, 58, this.seed, "dur", n))
          : Math.round(between(240, 1500, this.seed, "dur", n)),
        kind: short ? "short" : live.has(n) ? "live" : "video",
        privacy: "PUBLIC",
      };
    });
  }

  video(id: string): FakeVideo | undefined {
    return this.videos.find((v) => v.videoId === id);
  }

  /** Views of one video on one day. Zero before it was published or outside the data window. */
  views(video: FakeVideo, day: string): number {
    if (day < video.publishedDay || day < this.startDay || day > this.endDay) return 0;
    if (this.profile) {
      const key = `${video.videoId}|${day}`;
      let v = this.#cache.views.get(key);
      if (v === undefined) {
        v = profileViews(this.profile, this.seed, video as ProfileVideo, day);
        this.#cache.views.set(key, v);
      }
      return v;
    }
    const age = (Date.parse(day) - Date.parse(video.publishedDay)) / 86_400_000;
    const base = between(150, 2500, this.seed, "base", video.videoId) * (video.kind === "short" ? 2.5 : 1);
    const curve = 0.12 + Math.exp(-age / between(4, 20, this.seed, "tau", video.videoId));
    const noise = between(0.75, 1.25, this.seed, "noise", video.videoId, day);
    return Math.round(base * curve * noise);
  }

  /** All metrics of one video on one day. */
  cell(video: FakeVideo, day: string, metrics: readonly string[]): Cell {
    if (this.profile) return this.profileCell(video as ProfileVideo, day, metrics);
    const views = this.views(video, day);
    const values = new Map<string, number>();
    const pct = between(
      video.kind === "short" ? 70 : 30,
      video.kind === "short" ? 110 : 55,
      this.seed,
      "pct",
      video.videoId,
      day,
    );
    const avgMs = video.durationS * 10 * pct;
    for (const m of metrics) {
      let v: number;
      if (m === "EXTERNAL_VIEWS") v = views;
      else if (m === "EXTERNAL_WATCH_TIME") v = views * avgMs;
      else if (m === "AVERAGE_WATCH_TIME") v = avgMs;
      else if (m === "AVERAGE_WATCH_PERCENTAGE") v = pct;
      else if (m === "VIDEO_THUMBNAIL_IMPRESSIONS_VTR") v = between(2, 9, this.seed, "ctr", video.videoId, day);
      else if (m === "SUBSCRIBERS_NET_CHANGE")
        v = Math.round(views * (COUNT_RATES.SUBSCRIBERS_GAINED ?? 0) - views * (COUNT_RATES.SUBSCRIBERS_LOST ?? 0));
      else if (unitOf(m) === "percentages") v = between(1, 60, this.seed, m, video.videoId, day);
      else if (unitOf(m) === "ratios") v = between(1, 1.6, this.seed, m, video.videoId, day);
      else
        v =
          views *
          (COUNT_RATES[m] ?? between(0.001, 0.05, this.seed, "rate", m)) *
          between(0.8, 1.2, this.seed, m, video.videoId, day);
      values.set(m, v);
    }
    return { views, values };
  }

  /** One video's metrics summed over a range of days (averages weighted by views), from running sums kept per metric set. */
  private rangeTotal(video: FakeVideo, from: string, to: string, metrics: readonly string[]): Cell {
    const first = [from, video.publishedDay, this.startDay].sort()[2] as string;
    const last = to < this.endDay ? to : this.endDay;
    if (first > last) return { views: 0, values: new Map() };
    let set = metricSets.get(metrics);
    if (set === undefined) {
      set = metrics.join(",");
      metricSets.set(metrics, set);
    }
    const key = `${video.videoId}|${set}`;
    let sums = this.#cache.sums.get(key);
    if (!sums) {
      sums = { views: [0], values: metrics.map(() => [0]) };
      this.#cache.sums.set(key, sums);
    }
    const upTo = daysBetween(video.publishedDay, last) + 1;
    for (let i = sums.views.length - 1; i < upTo; i++) {
      const cell = this.cell(video, addDays(video.publishedDay, i), metrics);
      sums.views.push((sums.views[i] as number) + cell.views);
      for (const [k, m] of metrics.entries()) {
        const v = cell.values.get(m) ?? 0;
        const column = sums.values[k] as number[];
        column.push((column[i] as number) + (AVERAGED.has(m) ? v * cell.views : v));
      }
    }
    const a = daysBetween(video.publishedDay, first);
    const views = (sums.views[upTo] as number) - (sums.views[a] as number);
    const values = new Map<string, number>();
    for (const [k, m] of metrics.entries()) {
      const column = sums.values[k] as number[];
      const sum = (column[upTo] as number) - (column[a] as number);
      values.set(m, AVERAGED.has(m) ? (views ? sum / views : 0) : sum);
    }
    return { views, values };
  }

  /** The average share of a video watched on `day`, from its retention curve as it stood that day, so the two agree. */
  private averagePercentage(video: ProfileVideo, day: string): number {
    const key = `${video.videoId}|first-curve-mean`;
    let mean = this.#cache.views.get(key);
    if (mean === undefined) {
      const curve = profileRetention(this.seed, video, video.publishedDay);
      mean = curve.reduce((s, p) => s + p.y, 0) / Math.max(1, curve.length);
      this.#cache.views.set(key, mean);
    }
    return mean * retentionDrift(video, day);
  }

  private profileCell(video: ProfileVideo, day: string, metrics: readonly string[]): Cell {
    const key = `${video.videoId}|${day}`;
    let set = metricSets.get(metrics);
    if (set === undefined) {
      set = metrics.join(",");
      metricSets.set(metrics, set);
    }
    const same = this.#cache.lastCell.get(key);
    if (same?.set === set) return same.cell;
    const views = this.views(video, day);
    const known = this.#cache.cells.get(key) ?? new Map<string, number>();
    this.#cache.cells.set(key, known);
    const values = new Map<string, number>();
    const id = video.videoId;
    const short = video.kind === "short";
    const derived = (m: string): number => {
      const cached = known.get(m);
      if (cached !== undefined) return cached;
      let v: number;
      switch (m) {
        case "EXTERNAL_VIEWS":
          v = views;
          break;
        case "AVERAGE_WATCH_PERCENTAGE":
          v = this.averagePercentage(video, day) * between(0.96, 1.04, this.seed, "pct", id, day);
          break;
        case "AVERAGE_WATCH_TIME":
          v = video.durationS * 10 * derived("AVERAGE_WATCH_PERCENTAGE");
          break;
        case "EXTERNAL_WATCH_TIME":
          v = views * derived("AVERAGE_WATCH_TIME");
          break;
        case "VIDEO_THUMBNAIL_IMPRESSIONS_VTR": {
          const age = daysBetween(video.publishedDay, day);
          v = short
            ? between(2, 4.5, this.seed, "ctr", id, day)
            : (3 + 1.4 * Math.sqrt(video.strength) + 2.2 * Math.exp(-age / 5)) *
              between(0.88, 1.12, this.seed, "ctr", id, day);
          break;
        }
        case "VIDEO_THUMBNAIL_IMPRESSIONS":
          v = (views * (short ? 0.3 : 0.72) * 100) / derived("VIDEO_THUMBNAIL_IMPRESSIONS_VTR");
          break;
        case "SHORTS_FEED_IMPRESSIONS":
          v = short ? views * 1.35 : 0;
          break;
        case "ENGAGED_VIEWS":
          v = views * (short ? 0.74 : 0.93);
          break;
        case "SUBSCRIBERS_GAINED":
          v = views * (short ? 0.004 : 0.011) * between(0.7, 1.3, this.seed, m, id, day);
          break;
        case "SUBSCRIBERS_LOST":
          v = views * (short ? 0.0012 : 0.0025) * between(0.7, 1.3, this.seed, m, id, day);
          break;
        case "SUBSCRIBERS_NET_CHANGE":
          v = Math.round(derived("SUBSCRIBERS_GAINED")) - Math.round(derived("SUBSCRIBERS_LOST"));
          break;
        case "RATINGS_LIKES":
          v = views * (short ? 0.032 : 0.041) * between(0.8, 1.2, this.seed, m, id, day);
          break;
        default:
          if (unitOf(m) === "percentages") v = between(1, 60, this.seed, m, id, day);
          else if (unitOf(m) === "ratios") v = between(1, 1.6, this.seed, m, id, day);
          else
            v =
              views *
              (COUNT_RATES[m] ?? between(0.001, 0.05, this.seed, "rate", m)) *
              between(0.8, 1.2, this.seed, m, id, day);
      }
      known.set(m, v);
      return v;
    };
    for (const m of metrics) values.set(m, derived(m));
    const cell = { views, values };
    this.#cache.lastCell.set(key, { set, cell });
    return cell;
  }

  handle(path: string, body: unknown): TransportResponse {
    this.requests.push({ path, body });
    if (path === JOIN_PATH)
      return this.join(body as { nodes?: JoinNode[]; connectors?: Connector[]; allowFailureResultNodes?: boolean });
    if (path === BROWSE_PATH)
      return this.browse(body as { browseId?: string; params?: string; continuation?: string; context?: unknown });
    if (path === CREATOR_CHANNELS_PATH) return this.creatorChannels(body as { channelIds?: string[] });
    if (path === COMMENTS_PATH) return this.comments(body as Record<string, unknown>);
    return { status: 404, json: { error: { code: 404, message: "Not Found", status: "NOT_FOUND" } } };
  }

  /** The channel's name, handle and pictures, as `get_creator_channels` answers. */
  creatorChannels(body: { channelIds?: string[] }): TransportResponse {
    const sizes = [48, 88, 176];
    const channels = (body.channelIds ?? [])
      .filter((id) => id === this.channelId)
      .map((channelId) => ({
        channelId,
        title: this.channelTitle,
        channelHandle: this.channelHandle,
        ...(this.avatarUrl
          ? {
              thumbnailDetails: {
                thumbnails: sizes.map((n) => ({
                  url: this.avatarUrl?.replace(/=s\d+/, `=s${n}`),
                  width: n,
                  height: n,
                })),
              },
            }
          : {}),
        responseStatus: { statusCode: "CREATOR_ENTITY_STATUS_OK" },
      }));
    return { status: 200, json: { channels } };
  }

  /**
   * The comment list, newest first, three pages of made-up comments. Like Studio, it refuses sort orders and moderation
   * states it does not know with a 400, and answers an empty list for another channel.
   */
  comments(body: Record<string, unknown>): TransportResponse {
    if (typeof body.continuation === "string") {
      const page = Array.from({ length: fakeCommentPageCount(this) }, (_, i) => i + 1).find(
        (n) => n > 1 && fakeCommentsToken(n) === body.continuation,
      );
      if (!page) return badRequest("Request contains an invalid argument.");
      return { status: 200, json: fakeCommentsPage(this, page) };
    }
    const filter = (body.commentsFilter ?? {}) as { sortBy?: unknown };
    if (
      !["NEWEST", "MOST_RELEVANT"].includes(String(body.sortOrder)) ||
      !["SORT_BY_NEWEST", "SORT_BY_MOST_RELEVANT"].includes(String(filter.sortBy)) ||
      body.moderationState !== "PUBLISHED"
    )
      return badRequest("Request contains an invalid argument.");
    if (body.channelId !== this.channelId)
      return { status: 200, json: { contents: { itemSectionRenderer: { contents: [] } } } };
    return { status: 200, json: fakeCommentsPage(this, 1) };
  }

  // join

  join(body: { nodes?: JoinNode[]; connectors?: Connector[]; allowFailureResultNodes?: boolean }): TransportResponse {
    const nodes = body.nodes ?? [];
    const violations: { field: string; description: string }[] = [];
    nodes.forEach((n, i) => {
      if (!("query" in n.value)) return;
      const q = n.value.query;
      const bad = (field: string, name: string) =>
        violations.push({
          field: `nodes[${i}].value.query.${field}`,
          description: `Invalid value at 'nodes[${i}].value.query.${field}', "${name}"`,
        });
      for (const [j, d] of q.dimensions.entries()) if (!isKnownDimension(d.type)) bad(`dimensions[${j}].type`, d.type);
      for (const [j, m] of q.metrics.entries()) if (!isKnownMetric(m.type)) bad(`metrics[${j}].type`, m.type);
      q.orders.forEach((o, j) => {
        if ("metric" in o && !isKnownMetric(o.metric.type)) bad(`orders[${j}].metric.type`, o.metric.type);
        if ("dimension" in o && !isKnownDimension(o.dimension.type))
          bad(`orders[${j}].dimension.type`, o.dimension.type);
      });
    });
    if (this.refuseKindMask)
      nodes.forEach((n, i) => {
        if (!("getCreatorVideos" in n.value)) return;
        for (const f of KIND_MASK_FIELDS)
          if (f in n.value.getCreatorVideos.mask)
            violations.push({
              field: `nodes[${i}].value.get_creator_videos.mask`,
              description: `Invalid JSON payload received. Unknown name "${f}" at 'nodes[${i}].value.get_creator_videos.mask': Cannot find field.`,
            });
      });
    if (violations.length) return badRequest(violations.map((v) => v.description).join("\n"), violations);

    const keys = new Set(nodes.map((n) => n.key));
    for (const c of body.connectors ?? []) {
      if (!keys.has(c.extractorParams.resultKey) || !keys.has(c.fillerParams.targetKey))
        return badRequest("Request contains an invalid argument.");
    }
    const invalid = nodes.some((n) => {
      if (!("query" in n.value)) return false;
      const q = n.value.query;
      return (
        checkCompatibility(
          q.dimensions.map((d) => d.type),
          q.metrics.map((m) => m.type),
        ).status === "invalid"
      );
    });
    if (invalid && !body.allowFailureResultNodes) return badRequest("Request contains an invalid argument.");
    if (invalid)
      return {
        status: 200,
        json: { results: nodes.map((n) => ({ key: n.key, value: { failure: { errorCode: "INVALID_ARGUMENT" } } })) },
      };

    const tables = new Map<string, ReturnType<FakeStudio["table"]>>();
    for (const n of nodes) if ("query" in n.value) tables.set(n.key, this.table(n.value.query));
    const results: { key: string; value: unknown }[] = [];
    for (const n of nodes) {
      if ("query" in n.value) {
        results.push({
          key: n.key,
          value: { resultTable: (tables.get(n.key) as ReturnType<FakeStudio["table"]>).wire },
        });
        continue;
      }
      const source = (body.connectors ?? []).find((c) => c.fillerParams.targetKey === n.key);
      results.push({ key: n.key, value: this.lookup(n.value, source, tables, results) });
    }
    return { status: 200, json: { results } };
  }

  private table(q: JoinQuery) {
    const dims = q.dimensions.map((d) => d.type);
    const metrics = q.metrics.map((m) => m.type);
    const start = dayIdToIso(q.timeRange.dateIdRange.inclusiveStart);
    const end = addDays(dayIdToIso(q.timeRange.dateIdRange.exclusiveEnd), -1);
    const restrict = (type: string) => q.restricts.find((r) => r.dimension.type === type)?.inValues;
    const videoIds = restrict("VIDEO");
    const sourceTypes = restrict("TRAFFIC_SOURCE_TYPE");
    const videos = videoIds ? this.videos.filter((v) => videoIds.includes(v.videoId)) : this.videos;
    const breakdown = dims.find((d) => d !== "DAY" && d !== "VIDEO");

    const groups = new Map<string, { dims: string[]; views: number; sums: Map<string, number> }>();
    const add = (dimValues: string[], share: number, cell: Cell) => {
      const key = dimValues.join("\u0000");
      let g = groups.get(key);
      if (!g) {
        g = { dims: dimValues, views: 0, sums: new Map() };
        groups.set(key, g);
      }
      const views = cell.views * share;
      g.views += views;
      for (const [m, v] of cell.values) {
        const contribution = AVERAGED.has(m) ? v * views : v * share;
        g.sums.set(m, (g.sums.get(m) ?? 0) + contribution);
      }
    };
    // A profile's shares do not change from day to day, so each video's range is summed once before the split.
    const aggregated = this.profile !== null && !dims.includes("DAY");
    if (aggregated)
      for (const video of videos) {
        const total = this.rangeTotal(video, start, end, metrics);
        if (!total.views) continue;
        const shares = breakdown ? this.shares(breakdown, video, sourceTypes) : [{ value: "", share: 1 }];
        for (const { value, share } of shares)
          if (share > 0)
            add(
              dims.map((d) => (d === "VIDEO" ? video.videoId : value)),
              share,
              total,
            );
      }
    for (let day = start; day <= end && !aggregated; day = addDays(day, 1)) {
      for (const video of videos) {
        const cell = this.cell(video, day, metrics);
        if (!cell.views) continue;
        const shares = breakdown ? this.shares(breakdown, video, sourceTypes) : [{ value: "", share: 1 }];
        for (const { value, share } of shares) {
          if (share <= 0) continue;
          const dimValues = dims.map((d) =>
            d === "DAY" ? String(isoToDayId(day)) : d === "VIDEO" ? video.videoId : value,
          );
          add(dimValues, share, cell);
        }
      }
    }
    if (!dims.length && !groups.size) groups.set("", { dims: [], views: 0, sums: new Map() });

    const finish = (g: { views: number; sums: Map<string, number> }, m: string): number => {
      const s = g.sums.get(m) ?? 0;
      if (AVERAGED.has(m)) return g.views ? Math.round((s / g.views) * 100) / 100 : 0;
      return Math.round(s);
    };
    let rows = [...groups.values()].map((g) => ({ dims: g.dims, values: metrics.map((m) => finish(g, m)) }));
    for (const o of [...q.orders].reverse()) {
      const asc = o.direction === "ANALYTICS_ORDER_DIRECTION_ASC" ? 1 : -1;
      if ("dimension" in o) {
        const i = dims.indexOf(o.dimension.type);
        if (i >= 0) rows.sort((a, b) => asc * String(a.dims[i]).localeCompare(String(b.dims[i])));
      } else {
        const i = metrics.indexOf(o.metric.type);
        if (i >= 0) rows.sort((a, b) => asc * ((a.values[i] ?? 0) - (b.values[i] ?? 0)));
      }
    }
    const all = rows;
    if (q.limit) rows = rows.slice(q.limit.pageOffset, q.limit.pageOffset + q.limit.pageSize);

    const dimensionColumns: WireDimensionColumn[] = dims.map((d, i) => {
      const values = rows.map((r) => r.dims[i] as string);
      if (d === "DAY") return { dimension: { type: d }, dateIds: { values: values.map(Number) } };
      if (STRING_DIMENSIONS.has(d)) return { dimension: { type: d }, strings: values.length ? { values } : {} };
      return { dimension: { type: d }, enumValues: values.length ? { values } : {} };
    });
    const metricColumns: WireMetricColumn[] = q.metrics.map((wm, i) => {
      const u = unitOf(wm.type);
      const total = dims.length
        ? AVERAGED.has(wm.type)
          ? (all[0]?.values[i] ?? 0)
          : all.reduce((s, r) => s + (r.values[i] ?? 0), 0)
        : (rows[0]?.values[i] ?? 0);
      let values = rows.map((r) => r.values[i] ?? 0);
      if (wm.asPercentagesOfTotal) values = values.map((v) => (total ? Math.round((v / total) * 10000) / 100 : 0));
      return {
        metric: {
          type: wm.type,
          asPercentagesOfTotal: !!wm.asPercentagesOfTotal,
          includeTotal: !!wm.includeTotal,
          cumulative: !!wm.cumulative,
        },
        [wm.asPercentagesOfTotal ? "percentages" : u]: { values, total },
      } as WireMetricColumn;
    });
    const wire: Record<string, unknown> = { metricColumns };
    if (dims.length) wire.dimensionColumns = dimensionColumns;
    return { wire, dims, rows };
  }

  /** How a video's traffic splits across the values of a breakdown dimension. */
  private shares(dimension: string, video: FakeVideo, sourceTypes?: string[]): { value: string; share: number }[] {
    if (this.profile) {
      const key = `${dimension}|${video.videoId}|${sourceTypes?.join(",") ?? ""}`;
      let s = this.#cache.shares.get(key);
      if (!s) {
        s = this.profileSharesOf(this.profile, dimension, video as ProfileVideo, sourceTypes) ?? undefined;
        if (s) this.#cache.shares.set(key, s);
      }
      return s ?? [];
    }
    if (dimension === "TRAFFIC_SOURCE_DETAIL") {
      const out: { value: string; share: number }[] = [];
      const types = (BREAKDOWN_VALUES.TRAFFIC_SOURCE_TYPE as string[]).filter(
        (t) => !sourceTypes || sourceTypes.includes(t),
      );
      for (const t of types) {
        const typeShare = this.weight("TRAFFIC_SOURCE_TYPE", t, video);
        const details = this.details(t, video);
        const ws = details.map((d) => unit(this.seed, "detail", video.videoId, d) + 0.1);
        const sum = ws.reduce((a, b) => a + b, 0);
        for (const [i, d] of details.entries())
          out.push({ value: `${t}.${d}`, share: (typeShare * (ws[i] as number)) / sum });
      }
      return out;
    }
    const values = BREAKDOWN_VALUES[dimension] ?? [1, 2, 3].map((n) => `${dimension}_VALUE_${n}`);
    const filtered =
      dimension === "TRAFFIC_SOURCE_TYPE" && sourceTypes ? values.filter((v) => sourceTypes.includes(v)) : values;
    return filtered.map((value) => ({ value, share: this.weight(dimension, value, video) }));
  }

  private profileSharesOf(
    p: FakeStudioProfile,
    dimension: string,
    video: ProfileVideo,
    sourceTypes?: string[],
  ): { value: string; share: number }[] | null {
    if (dimension !== "TRAFFIC_SOURCE_DETAIL") {
      const s = profileShares(p, this.seed, dimension, video, this.endDay);
      return s && dimension === "TRAFFIC_SOURCE_TYPE" && sourceTypes
        ? s.filter((x) => sourceTypes.includes(x.value))
        : s;
    }
    const out: { value: string; share: number }[] = [];
    for (const t of profileShares(p, this.seed, "TRAFFIC_SOURCE_TYPE", video, this.endDay) ?? []) {
      if (sourceTypes && !sourceTypes.includes(t.value)) continue;
      const details = profileDetails(p, this.seed, t.value, video);
      const sum = details.reduce((a, d) => a + d.weight, 0);
      for (const d of details)
        out.push({
          value: `${t.value}.${d.value === CHANNEL_SELF ? this.channelId : d.value}`,
          share: (t.share * d.weight) / sum,
        });
    }
    return out;
  }

  /** How a video's views split across the values of a breakdown dimension. */
  breakdown(dimension: string, video: FakeVideo): { value: string; share: number }[] {
    return this.shares(dimension, video);
  }

  /** The traffic source types a video has views from. */
  sourceTypes(video: FakeVideo): string[] {
    return this.shares("TRAFFIC_SOURCE_TYPE", video)
      .filter((s) => s.share > 0)
      .map((s) => s.value);
  }

  private weight(dimension: string, value: string, video: FakeVideo): number {
    const values = BREAKDOWN_VALUES[dimension] ?? [value];
    const raw = (v: string, i: number) => (unit(this.seed, dimension, video.videoId, v) + 0.2) / (i + 1);
    const sum = values.reduce((s, v, i) => s + raw(v, i), 0);
    return raw(value, Math.max(0, values.indexOf(value))) / sum;
  }

  /** Detail values (the part after the dot) a source type has for a video. */
  details(sourceType: string, video: FakeVideo): string[] {
    if (this.profile)
      return profileDetails(this.profile, this.seed, sourceType, video as ProfileVideo).map((d) =>
        d.value === CHANNEL_SELF ? this.channelId : d.value,
      );
    const n = Number(video.videoId.slice(-4));
    const others = (k: number) =>
      [1, 2, 3, 4, 5]
        .map((j) => fakeVideoId(((n + j * k - 1) % this.videos.length) + 1))
        .filter((id) => id !== video.videoId);
    switch (sourceType) {
      case "YT_SEARCH":
        return SEARCH_TERMS;
      case "YT_RELATED":
      case "END_SCREEN":
        return [...others(sourceType === "YT_RELATED" ? 1 : 3), "FakeVid9999"];
      case "EXT_URL":
        return SITES;
      case "YT_CHANNEL":
        return [this.channelId, fakeChannelId(2)];
      case "PLAYLIST":
        return [fakePlaylistId(1), fakePlaylistId(2)];
      case "NOTIFICATION":
      case "SUBSCRIBER":
      case "YT_OTHER_PAGE":
        return ["home", "subscriptions", "history"].map((s) => `fake-${s}`);
      default:
        return [];
    }
  }

  private lookup(
    value: Exclude<JoinNode["value"], { query: JoinQuery }>,
    connector: Connector | undefined,
    tables: Map<string, ReturnType<FakeStudio["table"]>>,
    results: { key: string; value: unknown }[],
  ): unknown {
    const ids = (): string[] => {
      if (!connector) return [];
      const p = connector.extractorParams;
      if ("resultTableExtractorParams" in p) {
        const t = tables.get(p.resultKey);
        const i = t?.dims.indexOf(p.resultTableExtractorParams.dimension.type) ?? -1;
        return t && i >= 0 ? [...new Set(t.rows.map((r) => r.dims[i] as string))] : [];
      }
      const ts = results.find((r) => r.key === p.resultKey)?.value as
        | { getTrafficSources?: { trafficSources?: { value: Record<string, unknown> }[] } }
        | undefined;
      const field = {
        ANALYTICS_REFERRER_VIDEO: "videoId",
        ANALYTICS_REFERRER_CHANNEL: "channelId",
        ANALYTICS_REFERRER_PLAYLIST: "playlistId",
      }[p.referrerExtractorParams.type];
      return (ts?.getTrafficSources?.trafficSources ?? [])
        .map((s) => (field ? s.value[field] : undefined))
        .filter((x): x is string => typeof x === "string");
    };
    if ("getTrafficSources" in value) {
      return {
        getTrafficSources: {
          trafficSources: ids().map((key) => {
            const dot = key.indexOf(".");
            const typeId = key.slice(0, dot);
            const detail = key.slice(dot + 1);
            const v: Record<string, unknown> = { id: { typeId, detail } };
            if (/^FakeVid\d{4}$/.test(detail)) v.videoId = detail;
            else if (/^UCFakeChannel\d{11}$/.test(detail)) v.channelId = detail;
            else if (/^PLFakePlaylist\d{4}$/.test(detail)) v.playlistId = detail;
            else if (typeId === "EXT_URL") v.metadata = { title: detail };
            return { key, value: v };
          }),
        },
      };
    }
    if ("getCreatorVideos" in value) {
      return {
        getCreatorVideos: {
          videos: ids().map((id) => {
            const v = this.video(id);
            const other = this.profile?.creators.flatMap((c) =>
              c.videos.filter((x) => x.videoId === id).map((x) => ({ ...x, channelId: c.channelId })),
            )[0];
            if (!v && other)
              return {
                videoId: other.videoId,
                title: other.title,
                channelId: other.channelId,
                lengthSeconds: String(other.durationS),
              };
            if (!v)
              return {
                videoId: id,
                title: "A video on another channel",
                channelId: fakeChannelId(2),
                lengthSeconds: "300",
              };
            return {
              videoId: v.videoId,
              title: v.title,
              channelId: this.channelId,
              lengthSeconds: String(v.durationS),
              timePublishedSeconds: String(Date.parse(`${v.publishedDay}T15:00:00Z`) / 1000),
              privacy: v.privacy,
              status: "VIDEO_STATUS_PROCESSED",
              ...(this.unmarked.has(v.videoId) ? {} : this.kindFields(v, value.getCreatorVideos.mask)),
            };
          }),
        },
      };
    }
    if ("getCreatorChannels" in value)
      return {
        getCreatorChannels: {
          channels: ids().map((id) => ({
            channelId: id,
            title:
              id === this.channelId
                ? this.channelTitle
                : (this.profile?.creators.find((c) => c.channelId === id)?.name ?? "Another Demo Channel"),
          })),
        },
      };
    if ("getCreatorPlaylists" in value)
      return {
        getCreatorPlaylists: {
          playlists: ids().map((id, i) => ({
            playlistId: id,
            title: this.profile?.playlists.find((l) => l.playlistId === id)?.title ?? `Demo playlist ${i + 1}`,
          })),
        },
      };
    if ("getPlaces" in value)
      return {
        getPlaces: {
          places: ids().map((id, i) => ({
            placeId: id,
            name: this.profile?.places.find((p) => p.placeId === id)?.name ?? `Demo City ${i + 1}`,
          })),
        },
      };
    return {};
  }

  /**
   * The kind fields of a video-list entry, only those the mask asks for. A Short says so in its Shorts flag, a live
   * stream fills its live stream block, and every entry carries no content type: the parser must manage without one.
   */
  private kindFields(v: FakeVideo, mask: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if ("publicShorts" in mask) out.publicShorts = { isShortsRenderable: v.kind === "short" };
    if ("livestream" in mask && v.kind === "live")
      out.livestream = {
        isLivestream: true,
        actualStartTimeSeconds: String(Date.parse(`${v.publishedDay}T15:00:00Z`) / 1000),
      };
    return out;
  }

  // browse

  browse(body: { browseId?: string; params?: string; continuation?: string; context?: unknown }): TransportResponse {
    if (body.continuation) {
      const c = decodeContinuation(body.continuation);
      const owner = c ? decodeChannelParams(c.params)?.channelId : null;
      if (!c || !owner || channelTabFromBrowseId(c.browseId) !== "research")
        return badRequest("Request contains an invalid argument.");
      return { status: 200, json: owner === this.channelId ? fakeResearchGrid(this) : {} };
    }
    const channelTab = channelTabFromBrowseId(body.browseId ?? "");
    if (channelTab) {
      const owner = decodeChannelParams(body.params ?? "")?.channelId;
      if (!owner) return badRequest("Request contains an invalid argument.");
      if (owner !== this.channelId) return { status: 200, json: { contents: {} } };
      const offset = (body.context as { client?: { utcOffsetMinutes?: unknown } } | undefined)?.client
        ?.utcOffsetMinutes;
      return { status: 200, json: fakeChannelTab(this, channelTab, typeof offset === "number" ? offset : 0) };
    }
    const tab = tabFromBrowseId(body.browseId ?? "");
    const videoId = decodeInsightParams(body.params ?? "");
    if (!tab || !videoId) return badRequest("Request contains an invalid argument.");
    const video = this.video(videoId);
    if (!video) return { status: 200, json: { contents: {} } };
    return { status: 200, json: this.insightResponse(video, tab) };
  }

  /** The 100-point retention curve Studio would show for a video: x in seconds, y in percent still watching. */
  retention(video: FakeVideo): { x: number; y: number }[] {
    if (this.profile) {
      let curve = this.#cache.retention.get(video.videoId);
      if (!curve) {
        curve = profileRetention(this.seed, video as ProfileVideo, this.endDay);
        this.#cache.retention.set(video.videoId, curve);
      }
      return curve;
    }
    const k = between(1.2, 2.6, this.seed, "ret", video.videoId);
    const start = video.kind === "short" ? between(95, 120, this.seed, "ret0", video.videoId) : 100;
    return Array.from({ length: 100 }, (_, i) => {
      const f = i / 99;
      const y = start * (0.25 + 0.75 * Math.exp(-k * f)) * between(0.97, 1.03, this.seed, "retn", video.videoId, i);
      return { x: Math.round(video.durationS * f * 10) / 10, y: Math.round(y * 10) / 10 };
    });
  }

  insightResponse(video: FakeVideo, tab: InsightTab): unknown {
    const timeCard = (metric: string, withRange: boolean) => {
      const days: string[] = [];
      for (
        let d = [video.publishedDay, this.startDay].sort()[1] as string;
        d <= this.endDay && days.length < 33;
        d = addDays(d, 1)
      )
        days.push(d);
      let cum = 0;
      const points = days.map((d) => {
        cum += this.cell(video, d, [metric]).values.get(metric) ?? 0;
        return { domain: Date.parse(`${d}T00:00:00Z`), measure: Math.round(cum) };
      });
      const chart: Record<string, unknown> = {
        series: [{ label: "This video", dataPoints: points, lineColorToken: "C1" }],
      };
      if (withRange)
        chart.rangeSeries = [
          {
            label: "Typical",
            dataPoints: points.map((p) => ({
              domain: p.domain,
              lowerMeasure: Math.round(p.measure * 0.6),
              upperMeasure: Math.round(p.measure * 1.4),
            })),
          },
        ];
      return this.card(chart, { metric, explore_type: "TABLE_AND_CHART", time_period: "since_publish" });
    };
    const retentionCard = () =>
      this.card(
        {
          series: [
            { label: "This video", dataPoints: this.retention(video).map((p) => ({ domain: p.x, measure: p.y })) },
          ],
        },
        { explore_type: "AUDIENCE_RETENTION", time_period: "lifetime" },
      );
    // Studio draws no retention curve for a video in its first two days.
    const curve = this.profile && daysBetween(video.publishedDay, this.endDay) < 2 ? [] : [retentionCard()];
    const cards = {
      overview: [timeCard("EXTERNAL_VIEWS", true), ...curve],
      reach: [timeCard("VIDEO_THUMBNAIL_IMPRESSIONS", false), timeCard("EXTERNAL_VIEWS", true)],
      audience: [timeCard("ESTIMATED_UNIQUE_VIEWERS", false), timeCard("SUBSCRIBERS_NET_CHANGE", false)],
      engagement: [timeCard("EXTERNAL_WATCH_TIME", true), timeCard("RATINGS_LIKES", false), ...curve],
    }[tab];
    return {
      contents: {
        singleColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      { itemSectionRenderer: { contents: [{ adaptiveCardGridViewModel: { items: cards } }] } },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
      browseId: INSIGHT_BROWSE_IDS[tab],
    };
  }

  private card(chart: Record<string, unknown>, routeParams: Record<string, string>) {
    return {
      cardViewModel: {
        bodyContent: { linearLayoutViewModel: { items: [{ lineChartViewModel: chart }] } },
        rendererContext: {
          commandContext: {
            onTap: {
              innertubeCommand: {
                studioWebNavigationCommand: {
                  routeName: "ANALYTICS_EXPLORE",
                  routeParams: Object.entries(routeParams).map(([key, value]) => ({ key, value })),
                },
              },
            },
          },
        },
      },
    };
  }
}
