export type MetricMap = Record<string, number | null>;

export interface RunSummary {
  id: number;
  status: string;
  trigger: string;
  preset: string;
  startedAt: string;
  finishedAt: string | null;
}

export interface Channel {
  id: string;
  alias: string | null;
  title: string | null;
  handle: string | null;
  videoCount: number;
  lastRun: RunSummary | null;
  /** Changes when the stored avatar changes; null or absent when there is none. Only `/api/channels` sends it. */
  avatarVersion?: string | null;
}

export interface DailyPoint {
  day: string;
  values: MetricMap;
}

export interface TotalsSnapshot {
  period: string;
  snapshotDate: string;
  rangeStart: string;
  rangeEnd: string;
  capturedAt: string;
  values: MetricMap;
}

/** Changes when the stored thumbnail changes; null when none is stored. On every API row that names a video. */
export type ThumbnailVersion = string | null;

export interface Video {
  id: string;
  channelId: string;
  title: string | null;
  publishedAt: string | null;
  durationS: number | null;
  kind: string;
  thumbnailVersion?: ThumbnailVersion;
}

export interface BreakdownRow {
  value: string;
  label: string | null;
  rank: number;
  values: MetricMap;
}

export interface Breakdown {
  dimension: string;
  period: string;
  snapshotDate: string;
  rangeStart: string;
  rangeEnd: string;
  rows: BreakdownRow[];
  truncated: boolean;
}

export interface Meta {
  metrics: { key: string; unit: string; label: string | null }[];
  metricLabels: Record<string, string>;
  dimensionLabels: Record<string, string>;
  trafficSources: { type: string; label: string; detailKind: string }[];
}

export interface Health {
  ok: boolean;
  version: string;
  schemaVersion: number;
  capture: { available: boolean; dashboard: boolean };
  /** True when the dashboard can start `plaudo-yt login` for a stored channel (absent on older servers). */
  login?: { dashboard: boolean };
  /** True when the dashboard can show the notice, record its acceptance and add a channel (absent on older servers). */
  setup?: { dashboard: boolean };
  /** True when the dashboard can change the settings in config.json (absent on older servers). */
  settings?: { dashboard: boolean };
  /** The Auto-capture setting; null when the server cannot read it (absent on older servers). */
  autoCapture?: AutoCaptureSetting | null;
  /** How an MCP client starts `plaudo-yt mcp` for this install; null when unknown (absent on older servers). */
  mcp?: { command: string; args: string[] } | null;
  /** True when the server shows the generated demo data (`serve --demo`); absent on older servers. */
  demo?: boolean;
}

/** The tool's public repository and its star count, which the server asks GitHub for; null when unknown. */
export interface GithubRepo {
  repo: string;
  url: string;
  stars: number | null;
}

/** Hours between automatic captures (0 is off), and whether this server was started with `--no-auto-capture`. */
export interface AutoCaptureSetting {
  everyHours: number;
  disabledByServer: boolean;
}

export interface Settings {
  autoCapture: AutoCaptureSetting;
}

/** Where one channel's automatic captures stand. */
export interface AutoCaptureState {
  everyHours: number;
  status: "off" | "paused" | "scheduled";
  reason: "setting" | "server" | "no_profile" | "terms" | "signed_out" | "failures" | null;
  /** When the next one may start; null when off or paused. */
  nextAt: string | null;
  failures: number;
}

/** When a capture last asked Studio for a section, and whether Studio answered with rows (`ok`) or none (`empty`). */
export interface Check {
  checkedAt: string;
  outcome: "ok" | "empty";
}

export interface RangeSummary {
  from: string;
  to: string;
  daysWithData: number;
  values: MetricMap;
  derived: string[];
}

export interface TopVideo {
  videoId: string;
  title: string | null;
  publishedAt: string | null;
  kind: string;
  durationS: number | null;
  values: MetricMap;
  days: number;
  thumbnailVersion: ThumbnailVersion;
}

/** A viewer metric as plotted on one of Studio's insight cards, for the card's own period. */
export interface ViewerCard {
  metric: string;
  tab: string;
  timePeriod: string | null;
  snapshotDate: string;
  capturedAt: string;
  points: { x: number; y: number | null }[];
}

export interface ChannelViewerCard {
  videoId: string;
  title: string | null;
  durationS: number | null;
  thumbnailVersion: ThumbnailVersion;
  metric: string;
  timePeriod: string | null;
  snapshotDate: string;
  latest: { x: number; y: number } | null;
}

export interface Overview {
  channel: Channel;
  videoCount: number;
  lastRun: RunSummary | null;
  totals: TotalsSnapshot[];
  daily: DailyPoint[];
  dailySource: "channel" | "videos_sum";
  span: { first: string | null; last: string | null };
  range: { from: string; to: string } | null;
  previousRange: { from: string; to: string } | null;
  summary: RangeSummary | null;
  previousSummary: RangeSummary | null;
  /** The channel's per-day numbers (absent on older servers). */
  check?: Check | null;
  topVideos: TopVideo[];
  viewerCards: ChannelViewerCard[];
}

export interface RetentionCurve {
  videoId: string;
  snapshotDate: string;
  identifiedBy: string;
  durationS: number | null;
  points: { idx: number; position: number; pct: number }[];
}

export interface RetentionSnapshot {
  snapshotDate: string;
  capturedAt: string;
  runId: number;
  points: number;
}

export interface VideoPage {
  video: Video & { privacy: string | null };
  channel: Channel | null;
  totals: TotalsSnapshot[];
  daily: DailyPoint[];
  breakdowns: Breakdown[];
  retention: RetentionCurve | null;
  span: { first: string | null; last: string | null };
  totalsHistory: { snapshotDate: string; capturedAt: string; runId: number; values: MetricMap }[];
  retentionSnapshots: RetentionSnapshot[];
  viewerCards: ViewerCard[];
  /** Absent on older servers. */
  checks?: {
    totals: Check | null;
    daily: Check | null;
    breakdowns: Check | null;
    retention: Check | null;
  };
}

export interface RetentionView {
  video: Video;
  channel: Channel | null;
  snapshots: RetentionSnapshot[];
  curve: RetentionCurve | null;
  compare: RetentionCurve | null;
  /** Absent on older servers. */
  check?: Check | null;
}

export interface TrafficRow {
  sourceType: string;
  views: number | null;
  watchTimeMs: number | null;
  impressions: number | null;
  ctr: number | null;
  values: MetricMap;
}

export interface TrafficDetail extends TrafficRow {
  detail: string;
  detailKind: string;
  label: string | null;
  rank: number;
  videos?: number;
  /** Only on rows that name a video (`detailKind` "video"): true when it is one of the stored videos, which have a page. */
  videoKnown?: boolean;
  /** Only on rows that name a video. */
  durationS?: number | null;
  thumbnailVersion?: ThumbnailVersion;
}

export type DetailTables = Record<string, { rows: TrafficDetail[]; truncated: boolean }>;

export interface VideoTraffic {
  video: Video;
  channel: Channel | null;
  periods: string[];
  period: string | null;
  snapshotDate: string | null;
  sources: TrafficRow[];
  details: DetailTables;
  /** Absent on older servers. */
  checks?: { sources: Check | null; details: Check | null };
}

export interface ChannelTraffic {
  channel: Channel;
  period: string | null;
  snapshotDate: string | null;
  sources: TrafficRow[];
  details: DetailTables;
  videoSums: { period: string | null; videos: number; details: DetailTables };
  /** Absent on older servers. */
  checks?: { sources: Check | null; details: Check | null };
}

export interface History {
  channelId: string;
  span: { first: string | null; last: string | null };
  /** The days asked for (`days`, or `start` and `end`); null when the request named no period. */
  range: { from: string; to: string } | null;
  metrics: string[];
  metric: string;
  /** Every video's per-day numbers, or the one video's when one was asked for (absent on older servers). */
  check?: Check | null;
  days: string[];
  videos: {
    videoId: string;
    title: string | null;
    publishedAt: string | null;
    durationS: number | null;
    thumbnailVersion: ThumbnailVersion;
    values: (number | null)[];
    total: number;
  }[];
}

export interface RunRow extends RunSummary {
  channelId: string;
  error: string | null;
  tasks: number;
  failedTasks: number;
  /** Requests sent to Studio. */
  requests: number;
  /** Tasks whose answer Studio cut short (it returns at most so many rows). */
  truncatedTasks: number;
}

export interface CapturePresetPlan {
  name: string;
  /** Planned requests, an upper bound; null when the planner could not plan this preset. */
  requests: number | null;
  specs: number | null;
  videos: number;
  /**
   * Videos added for their retention curve only: up to 10 never asked in Quick (`never_asked`), every video without a
   * curve in Standard and Full (`no_curve`); `leftOut` wait for a later run. Absent on older servers.
   */
  backfill?: { reason: "never_asked" | "no_curve"; videos: number; leftOut: number } | null;
  /** False when the channel's video list is not stored yet, so the video part of the plan is a guess. */
  videoListKnown: boolean;
  /** The Studio requests at the server's pace: `min` without the random jitter, `typical` with half of it. */
  seconds: { min: number; typical: number } | null;
  /** Thumbnails downloaded after the analytics, an upper bound; not Studio requests, so not in `requests`. */
  thumbnails?: number | null;
}

export type TermsState = "accepted" | "missing" | "changed";

export interface CaptureSetup {
  /**
   * "http" (the default): the saved session, no browser window, and without one the run needs a sign-in; "browser":
   * the profile's Chrome; "cdp": a Chrome given with --cdp.
   */
  mode: "http" | "browser" | "cdp" | "auto";
  session: { savedAt: string; refreshedAt: string | null; hasChannel: boolean; canSign: boolean } | null;
  maxRequests: number;
  delayMs: number;
  jitterMs: number;
  /** Whether the notice as shipped now is accepted; `changed` when an earlier text was (absent on older servers). */
  terms?: TermsState;
}

/** `GET /api/setup`: the notice as this version ships it and whether it is accepted. */
export interface SetupAnswer {
  terms: TermsState;
  notice: { text: string; sha256: string };
}

export interface CaptureInfo {
  available: boolean;
  dashboard: boolean;
  defaultPreset: string;
  presets: CapturePresetPlan[];
  maxRequests: number;
  setup: CaptureSetup | null;
  /** True when this channel can be signed in from the dashboard: the button is on and its profile is known. */
  login?: boolean;
  /** The channel's automatic captures; null without a scheduler (absent on older servers). */
  auto?: AutoCaptureState | null;
  /** The channel's run in progress, also one another process runs (a terminal capture); null when none runs. */
  activeRun?: {
    runId: number;
    trigger: string;
    preset: string;
    startedAt: string;
    progress: { done: number; total: number };
  } | null;
}

export interface VideoListRow extends Video {
  views: number | null;
  watchTimeMs: number | null;
  impressions: number | null;
  ctr: number | null;
  snapshotDate: string | null;
}

/** Why a video has no stored retention curve, as the server decides it from the retention check. */
export type RetentionGap = "not_captured" | "too_new" | "studio_has_none";

export interface RetentionListRow {
  id: string;
  title: string | null;
  publishedAt: string | null;
  durationS: number | null;
  kind: string;
  thumbnailVersion?: ThumbnailVersion;
  hasCurve: boolean;
  /** The newest retention check; null when no capture asked. */
  check: Check | null;
  /** Null for a video with a curve. */
  reason: RetentionGap | null;
}

/** `GET /api/channels/:id/retention`: the videos with a curve, the ones without with their reason, and the counts. */
export interface RetentionList {
  channelId: string;
  videos: RetentionListRow[];
  missing: RetentionListRow[];
  counts: { withCurve: number; missing: number; tooNew: number; studioHasNone: number; notCaptured: number };
}

export interface AudienceCell {
  weekday: number;
  hour: number;
  level: number | null;
  label: string | null;
}

export interface AudienceActivity {
  snapshotDate: string;
  capturedAt: string;
  utcOffsetMinutes: number | null;
  timezoneText: string | null;
  days: { weekday: number; label: string | null }[];
  cells: AudienceCell[];
}

export interface InsightListRow {
  idx: number;
  itemKind: string | null;
  itemId: string | null;
  title: string | null;
  subtitle: string | null;
  value: number | null;
  valueText: string | null;
  share: number | null;
  own: boolean;
  thumbnailVersion: ThumbnailVersion;
}

export interface InsightList {
  tab: string;
  tabVariant: string;
  cardKey: string;
  variant: string;
  label: string | null;
  sublabel: string | null;
  dimension: string | null;
  metric: string | null;
  timePeriod: string | null;
  snapshotDate: string;
  capturedAt: string;
  rows: InsightListRow[];
}

export interface ChannelAudience {
  channel: Channel;
  snapshots: string[];
  activity: AudienceActivity | null;
  lists: InsightList[];
  /** Absent on older servers. */
  checks?: { grid: Check | null; cards: Check | null };
}

/** What a comment is on: the stored video's kind, else guessed from the shape of Studio's id. */
export type CommentContentKind = "video" | "short" | "live" | "post" | "unknown";

export interface CommentRow {
  id: string;
  parentId: string | null;
  videoId: string | null;
  videoTitle: string | null;
  /** The video is in the stored video list, so the Video view has a page for it. */
  videoKnown: boolean;
  contentKind: CommentContentKind;
  authorName: string | null;
  authorUrl: string | null;
  text: string;
  likeCount: number | null;
  replyCount: number;
  ownerAuthored: boolean;
  hearted: boolean;
  liked: boolean;
  hasAttachment: boolean;
  edited: boolean;
  answered: boolean;
  /** Studio's relative time as shown at the last capture, such as "3 days ago". */
  publishedText: string | null;
  /** Estimated from the relative time and the capture time; null when the text could not be read. */
  publishedAt: string | null;
  publishedEstimated: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface CommentThread extends CommentRow {
  replies: CommentRow[];
}

export interface CommentSummary {
  comments: number;
  threads: number;
  replies: number;
  answered: number;
  unanswered: number;
  shareAnswered: number | null;
}

export interface CommentVideo {
  id: string;
  title: string | null;
  known: boolean;
  contentKind: CommentContentKind;
  comments: number;
  thumbnailVersion: ThumbnailVersion;
}

export interface ChannelComments {
  channelId: string;
  time: "estimated" | "seen";
  range: { from: string; to: string } | null;
  span: { first: string | null; last: string | null };
  capturedAt: string | null;
  /** Absent on older servers. */
  check?: Check | null;
  summary: CommentSummary;
  videos: CommentVideo[];
  total: number;
  threads: CommentThread[];
}

export class ApiError extends Error {
  readonly status: number;
  /** The `error` code of the answer, such as `busy` or `capture_unavailable`. */
  readonly code: string | null;
  /** The answer's body, for the ids a 409 names. */
  readonly body: Record<string, unknown> | null;
  constructor(status: number, message: string, body: Record<string, unknown> | null = null) {
    super(message);
    this.status = status;
    this.body = body;
    this.code = typeof body?.error === "string" ? body.error : null;
  }
}

const cache = new Map<string, Promise<unknown>>();
let version = 0;
const listeners = new Set<() => void>();

/** A cached GET; with `headers` (a one-time nonce) it is always fetched and never cached. */
export async function getJson<T>(
  path: string,
  options: { fresh?: boolean; headers?: Record<string, string> } = {},
): Promise<T> {
  const once = Boolean(options.headers);
  if (!options.fresh && !once) {
    const hit = cache.get(path);
    if (hit) return hit as Promise<T>;
  }
  const p = fetch(path, {
    headers: { Accept: "application/json", ...options.headers },
    credentials: "same-origin",
  }).then(async (r) => {
    const body = (await r.json().catch(() => null)) as ({ message?: string } & Record<string, unknown>) | null;
    if (!r.ok) throw new ApiError(r.status, body?.message ?? `request failed (${r.status})`, body);
    return body as T;
  });
  if (once) return p;
  cache.set(path, p);
  p.catch(() => cache.delete(path));
  return p;
}

export function postJson<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  return sendJson("POST", path, body, headers);
}

export function putJson<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  return sendJson("PUT", path, body, headers);
}

function sendJson<T>(method: "POST" | "PUT", path: string, body: unknown, headers: Record<string, string>): Promise<T> {
  return fetch(path, {
    method,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
    body: JSON.stringify(body),
  }).then(async (r) => {
    const b = (await r.json().catch(() => null)) as ({ message?: string } & Record<string, unknown>) | null;
    if (!r.ok) throw new ApiError(r.status, b?.message ?? `request failed (${r.status})`, b);
    return b as T;
  });
}

/** Drops every cached response and tells `useApi` to fetch again, for example after a capture run ends. */
export function invalidateAll(): void {
  cache.clear();
  version += 1;
  for (const listener of listeners) listener();
}

/** Bumped by `invalidateAll`; `useApi` reads it through `useSyncExternalStore`. */
export function cacheVersion(): number {
  return version;
}

export function subscribeCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function qs(params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const enc = encodeURIComponent;
