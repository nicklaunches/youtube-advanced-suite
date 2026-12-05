import { type Context, Hono } from "hono";
import { DIMENSION_LABELS, METRIC_LABELS, TRAFFIC_SOURCES } from "../core/catalog/index.ts";
import { addDays } from "../core/util/dates.ts";
import { activeRunById, reapStaleRuns } from "../storage/active-run.ts";
import { getAvatar } from "../storage/avatars.ts";
import { type Check, getCheck, retentionGap, videoRetentionStates } from "../storage/checks.ts";
import { channelComments, commentSpan } from "../storage/comments.ts";
import type { Db } from "../storage/db.ts";
import { SCHEMA_VERSION } from "../storage/migrate.ts";
import {
  type Breakdown,
  type ChannelRow,
  channelOverview,
  dailyHistory,
  dailySeries,
  getChannel,
  latestBreakdowns,
  listVideos,
  retentionCurve,
  type TrafficDetailRow,
  trafficSources,
  VIEWS,
  videoPage,
} from "../storage/queries.ts";
import { getThumbnail, thumbnailVersion, thumbnailVersions, withThumbnails } from "../storage/thumbnails.ts";
import {
  channelAudience,
  channelList,
  channelTrafficDetails,
  channelViewerCards,
  dailySpan,
  getRun,
  listMetrics,
  listRuns,
  retentionSnapshots,
  topVideos,
  totalsHistory,
  truncatedBreakdowns,
  truncatedDetailSources,
  videoDailyMetrics,
  videoDurations,
  videoSumDaily,
  viewerCards,
} from "../storage/views.ts";
import {
  CaptureError,
  type CaptureHook,
  type CaptureSetup,
  type CaptureStatus,
  unavailableCapture,
} from "./capture-hook.ts";
import { captureInfo } from "./capture-info.ts";
import { noStars, REPO_SLUG, REPO_URL, type StarsSource } from "./github-stars.ts";
import { type LoginAnswer, LoginError, type LoginHook, unavailableLogin } from "./login-hook.ts";
import { guard, isSameOriginBrowserRequest, NonceStore } from "./security.ts";
import {
  type AutoCaptureState,
  isAutoCaptureHours,
  type Settings,
  SettingsError,
  type SettingsHook,
  type SettingsPatch,
  unavailableSettings,
} from "./settings-hook.ts";
import { SetupError, type SetupHook, unavailableSetup } from "./setup-hook.ts";
import { createStaticHandler } from "./static.ts";
import { previousOf, summarize } from "./summary.ts";
import { tokenMatches } from "./token.ts";
import * as v from "./validate.ts";

export interface AppOptions {
  db: Db;
  /** The port the server listens on, read on every request for the Host and Origin checks. */
  port: () => number;
  /** The per-install token required on the capture endpoint. */
  token: string;
  /** Dashboard build folder, or null to serve a "not built" page. */
  staticDir: string | null;
  capture?: CaptureHook;
  /** Starts `plaudo-yt login` for a stored channel, or a new one, from the dashboard; off with `dashboardCapture: false`. */
  login?: LoginHook;
  /** The notice and its acceptance for the dashboard's first-run screen; off with `dashboardCapture: false`. */
  setup?: SetupHook;
  /** The settings in config.json and the automatic captures; changed from the dashboard only with `dashboardCapture`. */
  settings?: SettingsHook;
  /** Lets the dashboard's same-origin pages get one-time capture nonces. Default true. */
  dashboardCapture?: boolean;
  version?: string;
  nonces?: NonceStore;
  /** How an MCP client starts `plaudo-yt mcp` for this install, shown by the dashboard's Connect your AI dialog. */
  mcp?: { command: string; args: string[] } | null;
  /** Serving the generated demo database (`serve --demo`): reported by /api/health so the dashboard says so. */
  demo?: boolean;
  /** The repository's public star count for the top bar (`githubStars()`); answers null when left out. */
  githubStars?: StarsSource;
}

/** The note the dashboard shows beside a run this server did not start, by how the run was started. */
const RUN_ORIGIN: Record<string, string> = { cli: "started from a terminal", schedule: "automatic capture" };

/**
 * A video's check derived from a channel-wide one (the video list, every video's per-day numbers): asked when the
 * channel was, and `empty` when the video still has no rows of it.
 */
const videoCheck = (channelCheck: Check | null, hasRows: boolean): Check | null =>
  channelCheck ? { checkedAt: channelCheck.checkedAt, outcome: hasRows ? "ok" : "empty" } : null;

const settingsJson = (s: Settings) => ({
  autoCapture: { everyHours: s.autoCapture.everyHours, disabledByServer: s.autoCapture.disabledByServer },
});

/** Marks each breakdown with the truncation flag its capture task recorded. */
function flagBreakdowns(db: Db, entityType: string, entityId: string, breakdowns: Breakdown[]) {
  const cut = breakdowns.length ? truncatedBreakdowns(db, entityType, entityId) : new Set<string>();
  return breakdowns.map((b) => ({ ...b, truncated: cut.has(`${b.dimension}\u0000${b.period}`) }));
}

const flagDetails = (details: Record<string, TrafficDetailRow[]>, cut: Set<string>) =>
  Object.fromEntries(Object.entries(details).map(([k, rows]) => [k, { rows, truncated: cut.has(k) }] as const));

/** Gives the detail rows that name a video whether it is one of the stored videos, its length and thumbnail version. */
function withVideoFacts(db: Db, details: Record<string, TrafficDetailRow[]>): Record<string, TrafficDetailRow[]> {
  const versions = thumbnailVersions(db);
  const durations = videoDurations(db);
  return Object.fromEntries(
    Object.entries(details).map(([k, rows]) => [
      k,
      rows.map((r) =>
        r.detailKind === "video"
          ? {
              ...r,
              videoKnown: durations.has(r.detail),
              durationS: durations.get(r.detail) ?? null,
              thumbnailVersion: versions.get(r.detail) ?? null,
            }
          : r,
      ),
    ]),
  );
}

interface StoredImage {
  bytes: Uint8Array;
  contentType: string;
  etag: string;
}

/** A stored picture with a strong ETag, a short private cache and its stored type; 304 when the browser has it. */
function imageResponse(c: Context, image: StoredImage): Response {
  const etag = `"${image.etag}"`;
  const headers = {
    ETag: etag,
    "Cache-Control": "private, max-age=300",
    "X-Content-Type-Options": "nosniff",
  };
  const match = c.req.header("if-none-match");
  if (match?.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) return c.body(null, 304, headers);
  return c.body(new Uint8Array(image.bytes), 200, { ...headers, "Content-Type": image.contentType });
}

export function createApp(options: AppOptions): Hono {
  const { db } = options;
  const capture = options.capture ?? unavailableCapture;
  const login = options.login ?? unavailableLogin;
  const setup = options.setup ?? unavailableSetup;
  const settings = options.settings ?? unavailableSettings;
  const stars = options.githubStars ?? noStars;
  const nonces = options.nonces ?? new NonceStore();
  const dashboardCapture = options.dashboardCapture ?? true;
  const serveStatic = createStaticHandler(options.staticDir);
  const app = new Hono();

  app.use("*", guard(options.port));
  app.use("/api/*", async (c, next) => {
    await next();
    if (!c.res.headers.has("Cache-Control")) c.res.headers.set("Cache-Control", "no-store");
  });

  app.onError((err, c) => {
    if (err instanceof v.BadRequest)
      return c.json({ error: "bad_request", field: err.field, message: err.message }, 400);
    return c.json({ error: "internal", message: "internal error" }, 500);
  });

  const notFound = (c: Context, what: string) => c.json({ error: "not_found", message: `${what} not found` }, 404);
  const loginAvailable = () => login.available && capture.available && dashboardCapture;
  const setupAvailable = () => setup.available && capture.available && dashboardCapture;
  const settingsAvailable = () => settings.available && capture.available && dashboardCapture;

  /** The install token, or a one-time nonce from a same-origin page of the dashboard; false answers 401. */
  const authorized = (c: Context): boolean => {
    const auth = c.req.header("authorization") ?? "";
    const bearer = /^Bearer\s+(\S+)$/i.exec(auth)?.[1];
    const nonce = c.req.header("x-capture-nonce");
    if (bearer) return tokenMatches(options.token, bearer);
    if (nonce) return dashboardCapture && isSameOriginBrowserRequest(c.req.raw) && nonces.consume(nonce);
    return false;
  };
  const unauthorized = (c: Context) => {
    c.header("WWW-Authenticate", 'Bearer realm="plaudo-yt"');
    return c.json({ error: "unauthorized", message: "a valid token or capture nonce is required" }, 401);
  };
  const jsonObject = async (c: Context): Promise<Record<string, unknown>> => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new v.BadRequest("body", "body must be JSON");
    }
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new v.BadRequest("body", "body must be an object");
    return body as Record<string, unknown>;
  };
  const channelOf = (c: Context): ChannelRow | null => getChannel(db, v.id("channel", c.req.param("id")));

  app.get("/api/health", async (c) => {
    let current: Settings | null = null;
    try {
      current = settings.available ? await settings.get() : null;
    } catch {
      current = null;
    }
    return c.json({
      ok: true,
      version: options.version ?? "0.0.0",
      schemaVersion: SCHEMA_VERSION,
      capture: { available: capture.available, dashboard: capture.available && dashboardCapture },
      login: { dashboard: loginAvailable() },
      setup: { dashboard: setupAvailable() },
      settings: { dashboard: settingsAvailable() },
      autoCapture: current ? settingsJson(current).autoCapture : null,
      mcp: options.mcp ? { command: options.mcp.command, args: options.mcp.args } : null,
      demo: options.demo === true,
    });
  });

  app.get("/api/meta", (c) =>
    c.json({
      metrics: listMetrics(db).map((m) => ({ ...m, label: METRIC_LABELS[m.key] ?? null })),
      metricLabels: METRIC_LABELS,
      dimensionLabels: DIMENSION_LABELS,
      trafficSources: TRAFFIC_SOURCES.map((s) => ({ type: s.type, label: s.label, detailKind: s.detailKind })),
    }),
  );

  app.get("/api/github", async (c) => c.json({ repo: REPO_SLUG, url: REPO_URL, stars: await stars() }));

  app.get("/api/channels", (c) => c.json({ channels: channelList(db) }));

  app.get("/api/channels/:id/avatar", (c) => {
    const ch = channelOf(c);
    if (!ch) return notFound(c, "channel");
    const avatar = getAvatar(db, ch.id);
    return avatar ? imageResponse(c, avatar) : notFound(c, "avatar");
  });

  app.get("/api/videos/:id/thumbnail", (c) => {
    const thumbnail = getThumbnail(db, v.videoId("video", c.req.param("id")));
    return thumbnail ? imageResponse(c, thumbnail) : notFound(c, "thumbnail");
  });

  /** Ends the runs whose process stopped without ending them; a read-only database is left as it is. */
  const reapStale = () => {
    try {
      reapStaleRuns(db);
    } catch {
      // A read-only database: the stored states are shown as they are.
    }
  };

  /**
   * The live state of a run this server did not start (a `plaudo-yt capture` in a terminal, another server), from the
   * database while its process runs; null once it ended or when its process is gone (it is then marked failed).
   */
  const liveFromDatabase = (runId: number): CaptureStatus | null => {
    reapStale();
    const run = activeRunById(db, runId);
    if (!run) return null;
    const message = RUN_ORIGIN[run.trigger];
    return { runId, state: "running", progress: run.progress, ...(message ? { message } : {}) };
  };

  app.get("/api/channels/:id/capture", async (c) => {
    const ch = channelOf(c);
    if (!ch) return notFound(c, "channel");
    reapStale();
    let setup: CaptureSetup | null = null;
    try {
      setup = (await capture.describe?.(ch.id)) ?? null;
    } catch {
      setup = null;
    }
    let auto: AutoCaptureState | null = null;
    try {
      auto = (await settings.autoCapture?.(ch.id)) ?? null;
    } catch {
      auto = null;
    }
    return c.json({
      ...captureInfo(db, ch.id, {
        available: capture.available,
        dashboard: capture.available && dashboardCapture,
        setup,
      }),
      login: loginAvailable() && ch.profile !== null,
      auto,
    });
  });

  app.get("/api/channels/:id/overview", (c) => {
    const ch = channelOf(c);
    if (!ch) return notFound(c, "channel");
    const q = c.req.query();
    const days = v.int("days", q.days, 0, v.MAX_DAYS, 28);
    let { from, to } = v.dayRange(q);
    const span = dailySpan(db, "CHANNEL", ch.id);
    const metrics = listMetrics(db);
    to ??= span.last ?? undefined;
    if (to && !from) from = days === 0 ? (span.first ?? to) : addDays(to, -(days - 1));
    const overview = channelOverview(db, ch.id, { ...(from ? { from } : {}), ...(to ? { to } : {}) });
    if (!overview) return notFound(c, "channel");
    const versions = thumbnailVersions(db);
    const durations = videoDurations(db);
    let daily = overview.daily;
    let dailySource: "channel" | "videos_sum" = "channel";
    const prev = from && to ? previousOf(from, to) : null;
    let prevDaily = prev ? dailySeries(db, "CHANNEL", ch.id, { from: prev.prevFrom, to: prev.prevTo }) : [];
    if (!daily.length && from && to) {
      const sums = videoSumDaily(db, ch.id, { from, to });
      if (sums.length) {
        daily = sums;
        dailySource = "videos_sum";
        prevDaily = prev ? videoSumDaily(db, ch.id, { from: prev.prevFrom, to: prev.prevTo }) : [];
      }
    }
    return c.json({
      ...overview,
      daily,
      dailySource,
      span,
      range: from && to ? { from, to } : null,
      check: getCheck(db, ch.id, null, "daily"),
      previousRange: prev ? { from: prev.prevFrom, to: prev.prevTo } : null,
      summary: from && to && daily.length ? summarize(daily, metrics, from, to) : null,
      previousSummary: prev && prevDaily.length ? summarize(prevDaily, metrics, prev.prevFrom, prev.prevTo) : null,
      topVideos: withThumbnails(
        versions,
        from && to ? topVideos(db, ch.id, { from, to, limit: 50 }) : [],
        (r) => r.videoId,
      ),
      viewerCards: withThumbnails(versions, channelViewerCards(db, ch.id), (r) => r.videoId).map((r) => ({
        ...r,
        durationS: durations.get(r.videoId) ?? null,
      })),
    });
  });

  app.get("/api/channels/:id/audience", (c) => {
    const ch = channelOf(c);
    if (!ch) return notFound(c, "channel");
    const snapshot = v.day("snapshot", c.req.query("snapshot"));
    const audience = channelAudience(db, ch.id, snapshot ? { snapshotDate: snapshot } : {});
    const versions = thumbnailVersions(db);
    const lists = audience.lists.map((l) => ({
      ...l,
      rows: withThumbnails(versions, l.rows, (r) => (r.itemKind === "video" ? r.itemId : null)),
    }));
    return c.json({
      channel: ch,
      ...audience,
      lists,
      checks: { grid: getCheck(db, ch.id, null, "audience_grid"), cards: getCheck(db, ch.id, null, "channel_cards") },
    });
  });

  app.get("/api/channels/:id/comments", (c) => {
    const ch = channelOf(c);
    if (!ch) return notFound(c, "channel");
    const q = c.req.query();
    const videoId = q.id ? v.id("id", q.id) : undefined;
    const time = v.oneOf("time", q.time, ["estimated", "seen"] as const) ?? "estimated";
    const search = v.text("q", q.q);
    const days = v.int("days", q.days, 0, v.MAX_DAYS, 28);
    let { from, to } = v.dayRange(q);
    const filter = {
      ...(videoId ? { videoId } : {}),
      time,
      unanswered: v.flag("unanswered", q.unanswered),
      questions: v.flag("questions", q.questions),
      ...(search ? { search } : {}),
      limit: v.int("limit", q.limit, 1, 200, 50),
      offset: v.int("offset", q.offset, 0, 1_000_000, 0),
    };
    const span = commentSpan(db, ch.id, time);
    to ??= span.last ?? undefined;
    if (to && !from && days > 0) from = addDays(to, -(days - 1));
    const result = channelComments(db, ch.id, { ...filter, ...(from ? { from } : {}), ...(to ? { to } : {}) });
    const videos = withThumbnails(thumbnailVersions(db), result.videos, (r) => r.id);
    return c.json({
      channelId: ch.id,
      time,
      range: from && to ? { from, to } : null,
      ...result,
      videos,
      check: getCheck(db, ch.id, null, "comments"),
    });
  });

  app.get("/api/channels/:id/daily", (c) => {
    const ch = channelOf(c);
    if (!ch) return notFound(c, "channel");
    const q = c.req.query();
    const { from, to } = v.dayRange(q);
    const metrics = v.metricList("metrics", q.metrics);
    return c.json({
      channelId: ch.id,
      daily: dailySeries(db, "CHANNEL", ch.id, {
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(metrics ? { metrics } : {}),
      }),
    });
  });

  app.get("/api/channels/:id/videos", (c) => {
    const ch = channelOf(c);
    if (!ch) return notFound(c, "channel");
    const q = c.req.query();
    const period = v.period("period", q.period);
    const sort = v.oneOf("sort", q.sort, ["published", "views", "watch_time", "impressions", "ctr", "title"] as const);
    const kind = v.oneOf("kind", q.kind, ["video", "short", "live", "unknown"] as const);
    const limit = v.int("limit", q.limit, 1, 1000, 1000);
    const offset = v.int("offset", q.offset, 0, 1_000_000, 0);
    let rows = listVideos(db, ch.id, period ? { period } : {});
    if (kind) rows = rows.filter((r) => r.kind === kind);
    const key = {
      views: "views",
      watch_time: "watchTimeMs",
      impressions: "impressions",
      ctr: "ctr",
    } as const;
    if (sort === "title") rows.sort((a, b) => (a.title ?? "").localeCompare(b.title ?? ""));
    else if (sort && sort !== "published") {
      const k = key[sort];
      rows.sort((a, b) => (b[k] ?? -1) - (a[k] ?? -1));
    }
    const videos = withThumbnails(thumbnailVersions(db), rows.slice(offset, offset + limit), (r) => r.id);
    return c.json({ channelId: ch.id, total: rows.length, videos });
  });

  app.get("/api/channels/:id/retention", (c) => {
    const ch = channelOf(c);
    if (!ch) return notFound(c, "channel");
    const rows = new Map(listVideos(db, ch.id).map((r) => [r.id, r]));
    const counts = { withCurve: 0, missing: 0, tooNew: 0, studioHasNone: 0, notCaptured: 0 };
    const listed = videoRetentionStates(db, ch.id).flatMap((s) => {
      const r = rows.get(s.id);
      if (!r) return [];
      const reason = retentionGap(s);
      if (!reason) counts.withCurve++;
      else {
        counts.missing++;
        if (reason === "too_new") counts.tooNew++;
        else if (reason === "studio_has_none") counts.studioHasNone++;
        else counts.notCaptured++;
      }
      return [
        {
          id: r.id,
          title: r.title,
          publishedAt: r.publishedAt,
          durationS: r.durationS,
          kind: r.kind,
          hasCurve: s.hasCurve,
          check: s.check,
          reason,
        },
      ];
    });
    const versions = thumbnailVersions(db);
    return c.json({
      channelId: ch.id,
      videos: withThumbnails(
        versions,
        listed.filter((r) => r.hasCurve),
        (r) => r.id,
      ),
      missing: withThumbnails(
        versions,
        listed.filter((r) => !r.hasCurve),
        (r) => r.id,
      ),
      counts,
    });
  });

  app.get("/api/channels/:id/breakdowns", (c) => {
    const ch = channelOf(c);
    if (!ch) return notFound(c, "channel");
    const period = v.period("period", c.req.query("period"));
    return c.json({
      channelId: ch.id,
      breakdowns: flagBreakdowns(
        db,
        "CHANNEL",
        ch.id,
        latestBreakdowns(db, "CHANNEL", ch.id, period ? { period } : {}),
      ),
    });
  });

  app.get("/api/channels/:id/traffic", (c) => {
    const ch = channelOf(c);
    if (!ch) return notFound(c, "channel");
    const period = v.period("period", c.req.query("period"));
    const detailPeriod = v.period("detailPeriod", c.req.query("detailPeriod"));
    const sources = trafficSources(db, "CHANNEL", ch.id, period ? { period } : {});
    const sums = channelTrafficDetails(db, ch.id, detailPeriod ? { period: detailPeriod } : {});
    return c.json({
      channel: ch,
      period: sources.period,
      snapshotDate: sources.snapshotDate,
      checks: {
        sources: getCheck(db, ch.id, null, "traffic_sources"),
        details: getCheck(db, ch.id, null, "traffic_details"),
      },
      sources: sources.sources,
      details: flagDetails(
        withVideoFacts(db, sources.details),
        sources.period
          ? truncatedDetailSources(db, { entityType: "CHANNEL", entityId: ch.id }, sources.period)
          : new Set(),
      ),
      videoSums: {
        period: sums.period,
        videos: sums.videos,
        details: flagDetails(
          withVideoFacts(db, sums.details),
          sums.period ? truncatedDetailSources(db, { channelVideos: ch.id }, sums.period) : new Set(),
        ),
      },
    });
  });

  app.get("/api/channels/:id/history", (c) => {
    const ch = channelOf(c);
    if (!ch) return notFound(c, "channel");
    const q = c.req.query();
    const metric = v.metric("metric", q.metric) ?? VIEWS;
    const days = v.int("days", q.days, 0, v.MAX_DAYS, 0);
    let { from, to } = v.dayRange(q);
    const videoIds = v.idList("videos", q.videos, 200);
    const limit = v.int("limit", q.limit, 1, 1000, 200);
    const span = dailySpan(db, "CHANNEL", ch.id);
    if (!from && days > 0 && (to ?? span.last)) {
      to ??= span.last ?? undefined;
      from = addDays(to as string, -(days - 1));
    }
    const history = dailyHistory(db, ch.id, {
      metric,
      limit,
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(videoIds ? { videoIds } : {}),
    });
    const durations = videoDurations(db);
    const daily = getCheck(db, ch.id, null, "video_daily");
    const one = videoIds?.length === 1 ? (videoIds[0] as string) : null;
    return c.json({
      channelId: ch.id,
      span,
      range: from && to ? { from, to } : null,
      check: one ? videoCheck(daily, dailySpan(db, "VIDEO", one).first !== null) : daily,
      metrics: videoDailyMetrics(db, ch.id),
      ...history,
      videos: withThumbnails(thumbnailVersions(db), history.videos, (r) => r.videoId).map((r) => ({
        ...r,
        durationS: durations.get(r.videoId) ?? null,
      })),
    });
  });

  app.get("/api/videos/:id", (c) => {
    const id = v.id("video", c.req.param("id"));
    const { from, to } = v.dayRange(c.req.query());
    const page = videoPage(db, id, { ...(from ? { from } : {}), ...(to ? { to } : {}) });
    if (!page) return notFound(c, "video");
    const ch = page.video.channelId;
    const span = dailySpan(db, "VIDEO", id);
    return c.json({
      ...page,
      video: { ...page.video, thumbnailVersion: thumbnailVersion(db, id) },
      channel: getChannel(db, ch),
      breakdowns: flagBreakdowns(db, "VIDEO", id, page.breakdowns),
      checks: {
        totals: videoCheck(getCheck(db, ch, null, "video_list"), page.totals.length > 0),
        daily: videoCheck(getCheck(db, ch, null, "video_daily"), span.first !== null),
        breakdowns: getCheck(db, ch, id, "breakdowns"),
        retention: getCheck(db, ch, id, "retention"),
      },
      span,
      totalsHistory: totalsHistory(db, "VIDEO", id, "lifetime", 50),
      retentionSnapshots: retentionSnapshots(db, id),
      viewerCards: viewerCards(db, id),
    });
  });

  app.get("/api/videos/:id/daily", (c) => {
    const id = v.id("video", c.req.param("id"));
    const q = c.req.query();
    const { from, to } = v.dayRange(q);
    const metrics = v.metricList("metrics", q.metrics);
    return c.json({
      videoId: id,
      daily: dailySeries(db, "VIDEO", id, {
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(metrics ? { metrics } : {}),
      }),
    });
  });

  app.get("/api/videos/:id/breakdowns/:dimension", (c) => {
    const id = v.id("video", c.req.param("id"));
    const dimension = v.metric("dimension", c.req.param("dimension")) as string;
    const period = v.period("period", c.req.query("period"));
    return c.json({
      videoId: id,
      breakdowns: flagBreakdowns(
        db,
        "VIDEO",
        id,
        latestBreakdowns(db, "VIDEO", id, { dimensions: [dimension], ...(period ? { period } : {}) }),
      ),
    });
  });

  app.get("/api/videos/:id/retention", (c) => {
    const id = v.id("video", c.req.param("id"));
    const snapshot = v.day("snapshot", c.req.query("snapshot"));
    const compare = v.day("compare", c.req.query("compare"));
    const page = db
      .prepare(
        `SELECT id, channel_id AS channelId, title, published_at AS publishedAt, duration_s AS durationS, kind
         FROM videos WHERE id = :v`,
      )
      .get<{ id: string; channelId: string }>({ v: id });
    if (!page) return notFound(c, "video");
    return c.json({
      video: { ...page, thumbnailVersion: thumbnailVersion(db, id) },
      channel: getChannel(db, page.channelId),
      snapshots: retentionSnapshots(db, id),
      check: getCheck(db, page.channelId, id, "retention"),
      curve: retentionCurve(db, id, snapshot ? { snapshotDate: snapshot } : {}),
      compare: compare ? retentionCurve(db, id, { snapshotDate: compare }) : null,
    });
  });

  app.get("/api/videos/:id/traffic", (c) => {
    const id = v.id("video", c.req.param("id"));
    const period = v.period("period", c.req.query("period"));
    const video = db
      .prepare("SELECT id, channel_id AS channelId, title, kind, duration_s AS durationS FROM videos WHERE id = :v")
      .get<{ id: string; channelId: string }>({ v: id });
    if (!video) return notFound(c, "video");
    const t = trafficSources(db, "VIDEO", id, period ? { period } : {});
    const periods = db
      .prepare(
        `SELECT DISTINCT period FROM (
           SELECT period FROM breakdown_rows WHERE entity_type = 'VIDEO' AND entity_id = :v AND dimension_key = 'TRAFFIC_SOURCE_TYPE'
           UNION SELECT period FROM traffic_source_details WHERE entity_type = 'VIDEO' AND entity_id = :v) ORDER BY period`,
      )
      .all<{ period: string }>({ v: id })
      .map((r) => r.period);
    return c.json({
      video: { ...video, thumbnailVersion: thumbnailVersion(db, id) },
      channel: getChannel(db, video.channelId),
      periods,
      period: t.period,
      snapshotDate: t.snapshotDate,
      checks: {
        sources: getCheck(db, video.channelId, id, "traffic_sources"),
        details: getCheck(db, video.channelId, id, "traffic_details"),
      },
      sources: t.sources,
      details: flagDetails(
        withVideoFacts(db, t.details),
        t.period ? truncatedDetailSources(db, { entityType: "VIDEO", entityId: id }, t.period) : new Set(),
      ),
    });
  });

  app.get("/api/runs", (c) => {
    reapStale();
    const q = c.req.query();
    const limit = v.int("limit", q.limit, 1, 500, 50);
    let channelId: string | undefined;
    if (q.channel) {
      const ch = getChannel(db, v.id("channel", q.channel));
      if (!ch) return notFound(c, "channel");
      channelId = ch.id;
    }
    return c.json({ runs: listRuns(db, { limit, ...(channelId ? { channelId } : {}) }) });
  });

  app.get("/api/runs/:id", (c) => {
    const id = v.int("run", c.req.param("id"), 1, 1e9, 0);
    reapStale();
    const run = getRun(db, id);
    return run ? c.json(run) : notFound(c, "run");
  });

  app.post("/api/capture/nonce", (c) => {
    if (!capture.available || !dashboardCapture)
      return c.json({ error: "capture_unavailable", message: "capture is not available from the dashboard" }, 503);
    if (!isSameOriginBrowserRequest(c.req.raw))
      return c.json({ error: "forbidden", reason: "same-origin browser requests only" }, 403);
    const n = nonces.issue();
    return c.json({ nonce: n.nonce, expiresInS: Math.round(nonces.ttlMs / 1000) });
  });

  app.post("/api/captures", async (c) => {
    if (!authorized(c)) return unauthorized(c);
    const b = await jsonObject(c);
    const channel = v.id("channel", typeof b.channel === "string" ? b.channel : undefined);
    if (!getChannel(db, channel)) return notFound(c, "channel");
    if (b.preset !== undefined && (typeof b.preset !== "string" || !/^[a-z][a-z0-9_-]{0,31}$/.test(b.preset)))
      throw new v.BadRequest("preset", "preset must be a preset name");
    if (b.videos !== undefined && (!Array.isArray(b.videos) || b.videos.some((x) => typeof x !== "string")))
      throw new v.BadRequest("videos", "videos must be a list of video ids");
    const videos = b.videos as string[] | undefined;
    if (videos) v.idList("videos", videos.join(","), 500);
    if (
      b.latest !== undefined &&
      (typeof b.latest !== "number" || !Number.isInteger(b.latest) || b.latest < 1 || b.latest > 500)
    )
      throw new v.BadRequest("latest", "latest must be a whole number from 1 to 500");
    try {
      const { runId } = await capture.startCapture({
        channel,
        ...(typeof b.preset === "string" ? { preset: b.preset } : {}),
        ...(videos ? { videos } : {}),
        ...(typeof b.latest === "number" ? { latest: b.latest } : {}),
      });
      return c.json({ runId }, 202);
    } catch (e) {
      if (e instanceof CaptureError) {
        const status = e.code === "busy" ? 409 : e.code === "invalid_options" ? 400 : 503;
        return c.json(
          {
            error: e.code === "not_available" ? "capture_unavailable" : e.code,
            message: e.message,
            ...(e.runId !== null ? { runId: e.runId } : {}),
          },
          status,
        );
      }
      throw e;
    }
  });

  app.get("/api/captures/:runId", async (c) => {
    const runId = v.int("runId", c.req.param("runId"), 1, 1e9, 0);
    const live = (await capture.status(runId)) ?? liveFromDatabase(runId);
    const stored = getRun(db, runId);
    if (!live && !stored) return notFound(c, "run");
    return c.json({ runId, live, run: stored });
  });

  const loginUnavailable = (c: Context) =>
    c.json({ error: "login_unavailable", message: "sign-in is not available from the dashboard" }, 503);
  const loginId = (c: Context) => {
    const id = c.req.param("id") ?? "";
    if (!/^[0-9a-f]{16}$/.test(id)) throw new v.BadRequest("id", "id must be a sign-in id");
    return id;
  };

  app.post("/api/logins", async (c) => {
    if (!loginAvailable()) return loginUnavailable(c);
    if (!authorized(c)) return unauthorized(c);
    const b = await jsonObject(c);
    const extra = Object.keys(b).filter((k) => k !== "channel" && k !== "new");
    if (extra.length) throw new v.BadRequest(extra[0] as string, "only channel or new can be given");
    let start: { channel: string } | { new: true };
    if ("new" in b) {
      if (b.new !== true) throw new v.BadRequest("new", "new must be true");
      if ("channel" in b) throw new v.BadRequest("channel", "give channel or new, not both");
      start = { new: true };
    } else {
      const channel = v.id("channel", typeof b.channel === "string" ? b.channel : undefined);
      if (!getChannel(db, channel)) return notFound(c, "channel");
      start = { channel };
    }
    try {
      const { loginId } = await login.startLogin(start);
      return c.json({ loginId }, 202);
    } catch (e) {
      if (e instanceof LoginError) {
        if (e.code === "not_available") return loginUnavailable(c);
        return c.json(
          {
            error: e.code,
            message: e.message,
            ...(e.loginId !== null ? { loginId: e.loginId } : {}),
            ...(e.runId !== null ? { runId: e.runId } : {}),
          },
          409,
        );
      }
      throw e;
    }
  });

  app.get("/api/logins/:id", async (c) => {
    const status = await login.status(loginId(c));
    return status ? c.json(status) : notFound(c, "sign-in");
  });

  app.post("/api/logins/:id/cancel", async (c) => {
    if (!loginAvailable()) return loginUnavailable(c);
    if (!authorized(c)) return unauthorized(c);
    const id = loginId(c);
    if (!(await login.cancel(id))) return notFound(c, "sign-in");
    return c.json(await login.status(id), 202);
  });

  app.post("/api/logins/:id/choose", async (c) => {
    if (!loginAvailable()) return loginUnavailable(c);
    if (!authorized(c)) return unauthorized(c);
    const id = loginId(c);
    const b = await jsonObject(c);
    const extra = Object.keys(b).filter((k) => k !== "channelId" && k !== "action");
    if (extra.length) throw new v.BadRequest(extra[0] as string, "only channelId or action can be given");
    let answer: LoginAnswer;
    if ("channelId" in b) {
      if ("action" in b) throw new v.BadRequest("action", "give channelId or action, not both");
      answer = { channelId: v.channelId("channelId", b.channelId) };
    } else {
      if (b.action !== "try_again" && b.action !== "add_shown")
        throw new v.BadRequest("action", "action must be try_again or add_shown");
      answer = { action: b.action };
    }
    try {
      const status = await login.choose(id, answer);
      return status ? c.json(status, 202) : notFound(c, "sign-in");
    } catch (e) {
      if (e instanceof LoginError) {
        if (e.code === "not_available") return loginUnavailable(c);
        return c.json({ error: e.code, message: e.message }, e.code === "not_choosing" ? 409 : 400);
      }
      throw e;
    }
  });

  const setupUnavailable = (c: Context) =>
    c.json({ error: "setup_unavailable", message: "setup is not available from the dashboard" }, 503);

  app.get("/api/setup", async (c) => {
    if (!setupAvailable()) return setupUnavailable(c);
    if (!authorized(c)) return unauthorized(c);
    const state = await setup.state();
    return c.json({ terms: state.terms, notice: { text: state.notice.text, sha256: state.notice.sha256 } });
  });

  app.post("/api/setup/terms", async (c) => {
    if (!setupAvailable()) return setupUnavailable(c);
    if (!authorized(c)) return unauthorized(c);
    const b = await jsonObject(c);
    const extra = Object.keys(b).filter((k) => k !== "sha256");
    if (extra.length) throw new v.BadRequest(extra[0] as string, "only sha256 can be given");
    if (typeof b.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(b.sha256))
      throw new v.BadRequest("sha256", "sha256 must be the notice's SHA-256 in lowercase hex");
    try {
      const state = await setup.acceptTerms(b.sha256);
      return c.json({ terms: state.terms });
    } catch (e) {
      if (e instanceof SetupError) {
        if (e.code === "not_available") return setupUnavailable(c);
        return c.json({ error: e.code, message: e.message }, 409);
      }
      throw e;
    }
  });

  const settingsUnavailable = (c: Context) =>
    c.json({ error: "settings_unavailable", message: "settings are not available from the dashboard" }, 503);

  app.get("/api/settings", async (c) => {
    if (!settingsAvailable()) return settingsUnavailable(c);
    if (!authorized(c)) return unauthorized(c);
    try {
      return c.json(settingsJson(await settings.get()));
    } catch (e) {
      if (e instanceof SettingsError) return settingsUnavailable(c);
      throw e;
    }
  });

  app.put("/api/settings", async (c) => {
    if (!settingsAvailable()) return settingsUnavailable(c);
    if (!authorized(c)) return unauthorized(c);
    const b = await jsonObject(c);
    const extra = Object.keys(b).filter((k) => k !== "autoCapture");
    if (extra.length) throw new v.BadRequest(extra[0] as string, "only autoCapture can be given");
    const patch: SettingsPatch = {};
    if ("autoCapture" in b) {
      const a = b.autoCapture;
      if (!a || typeof a !== "object" || Array.isArray(a))
        throw new v.BadRequest("autoCapture", "autoCapture must be an object");
      const keys = Object.keys(a).filter((k) => k !== "everyHours");
      if (keys.length) throw new v.BadRequest(`autoCapture.${keys[0]}`, "only everyHours can be given");
      const everyHours = (a as Record<string, unknown>).everyHours;
      if (!isAutoCaptureHours(everyHours))
        throw new v.BadRequest("autoCapture.everyHours", "everyHours is 0, 6, 12 or 24");
      patch.autoCapture = { everyHours };
    }
    try {
      return c.json(settingsJson(await settings.update(patch)));
    } catch (e) {
      if (e instanceof SettingsError) return settingsUnavailable(c);
      throw e;
    }
  });

  app.all("/api/*", (c) => notFound(c, "endpoint"));
  app.all("*", (c) => serveStatic(c.req.raw));
  return app;
}
