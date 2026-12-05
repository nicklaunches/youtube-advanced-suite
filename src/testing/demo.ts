import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  CHANNEL_INSIGHT_TABS,
  type ChannelInsightTab,
  INSIGHT_TABS,
  type InsightTab,
} from "../core/catalog/insights.ts";
import { fetchCommentsPage } from "../core/comments/request.ts";
import { fetchChannelInsightTab } from "../core/insights/channel-request.ts";
import { fetchInsightTab } from "../core/insights/request.ts";
import { dateRange, type QuerySpec, trafficSourceRestrict, videoRestrict } from "../core/query/builder.ts";
import { JoinClient, type NodeOutcome } from "../core/query/client.ts";
import type { Transport } from "../core/query/transport.ts";
import { fetchMissingThumbnails } from "../core/thumbnail.ts";
import { addDays } from "../core/util/dates.ts";
import type { Db } from "../storage/db.ts";
import {
  type IngestContext,
  ingestChannelInsightExchange,
  ingestCommentsExchange,
  ingestInsightExchange,
  ingestJoinExchange,
  type JoinPayload,
  upsertVideo,
} from "../storage/ingest.ts";
import { createRun, ensureChannel, finishRun, type TaskStatus, updateTask, upsertTask } from "../storage/runs.ts";
import { FakeStudio, type FakeStudioOptions } from "./fake-studio.ts";
import { fakeThumbnailHost } from "./fake-thumbnails.ts";
import { FakeTransport } from "./fake-transport.ts";

const HEADLINE = [
  "EXTERNAL_VIEWS",
  "EXTERNAL_WATCH_TIME",
  "AVERAGE_WATCH_TIME",
  "VIDEO_THUMBNAIL_IMPRESSIONS",
  "VIDEO_THUMBNAIL_IMPRESSIONS_VTR",
  "SUBSCRIBERS_NET_CHANGE",
];
const TRAFFIC = [
  "EXTERNAL_VIEWS",
  "EXTERNAL_WATCH_TIME",
  "VIDEO_THUMBNAIL_IMPRESSIONS",
  "VIDEO_THUMBNAIL_IMPRESSIONS_VTR",
];
const CHANNEL_BREAKDOWNS = [
  "TRAFFIC_SOURCE_TYPE",
  "COUNTRY",
  "DEVICE_PLATFORM_TYPE",
  "VIEWER_AGE",
  "SUBSCRIBED_TO_UPLOADER_STATE",
];
const DETAIL_SWEEP = ["YT_SEARCH", "YT_RELATED", "EXT_URL", "YT_CHANNEL", "PLAYLIST"];

/** The query specs of a full capture of one channel and its videos, as the demo runs it. */
export function demoSpecs(studio: FakeStudio): QuerySpec[] {
  const end = studio.endDay;
  const firstPublish = studio.videos.map((v) => v.publishedDay).sort()[0] ?? studio.startDay;
  const lifetime = dateRange(firstPublish, end);
  const d28 = dateRange(addDays(end, -27), end);
  const window = dateRange(studio.startDay, end);
  const specs: QuerySpec[] = [
    { id: "channel:totals:lifetime", dimensions: [], metrics: HEADLINE, range: lifetime, period: "lifetime" },
    { id: "channel:totals:28d", dimensions: [], metrics: HEADLINE, range: d28, period: "28d" },
    { id: "channel:daily", dimensions: ["DAY"], metrics: HEADLINE, range: window, period: "window" },
    {
      id: "channel:videos:daily",
      dimensions: ["DAY", "VIDEO"],
      metrics: ["EXTERNAL_VIEWS", "EXTERNAL_WATCH_TIME", "VIDEO_THUMBNAIL_IMPRESSIONS", "RATINGS_LIKES"],
      range: window,
      lookups: ["videos"],
      period: "window",
    },
    {
      id: "channel:videos:lifetime",
      dimensions: ["VIDEO"],
      metrics: HEADLINE,
      range: lifetime,
      lookups: ["videos"],
      period: "lifetime",
    },
    ...CHANNEL_BREAKDOWNS.map((d) => ({
      id: `channel:dim:${d}`,
      dimensions: [d],
      metrics: TRAFFIC,
      range: d28,
      period: "28d",
    })),
  ];
  for (const v of studio.videos) {
    const restrict = videoRestrict([v.videoId]);
    const range = dateRange([v.publishedDay, firstPublish].sort()[1] as string, end);
    specs.push(
      {
        id: `video:${v.videoId}:totals`,
        dimensions: [],
        metrics: HEADLINE,
        restricts: [restrict],
        range,
        period: "lifetime",
      },
      {
        id: `video:${v.videoId}:dim:TRAFFIC_SOURCE_TYPE`,
        dimensions: ["TRAFFIC_SOURCE_TYPE"],
        metrics: TRAFFIC,
        restricts: [restrict],
        range,
        period: "lifetime",
      },
      {
        id: `video:${v.videoId}:dim:COUNTRY`,
        dimensions: ["COUNTRY"],
        metrics: TRAFFIC,
        restricts: [restrict],
        range,
        period: "lifetime",
      },
      ...DETAIL_SWEEP.map(
        (t): QuerySpec => ({
          id: `video:${v.videoId}:detail:${t}`,
          dimensions: ["TRAFFIC_SOURCE_DETAIL"],
          metrics: TRAFFIC,
          restricts: [restrict, trafficSourceRestrict([t])],
          range,
          lookups:
            t === "YT_RELATED"
              ? ["traffic_sources", "videos"]
              : t === "YT_CHANNEL"
                ? ["traffic_sources", "channels"]
                : t === "PLAYLIST"
                  ? ["traffic_sources", "playlists"]
                  : ["traffic_sources"],
          period: "lifetime",
        }),
      ),
    );
  }
  return specs;
}

const taskStatus = (o: NodeOutcome): TaskStatus => o.status;

export interface CaptureSummary {
  runId: number;
  specs: number;
  requests: number;
  outcomes: Record<string, number>;
  insightTabs: number;
  channelTabs: number;
  /** Comments stored from the comment list, top comments and inline replies. */
  comments: number;
  /** Video thumbnails stored from the fake image host. */
  thumbnails: number;
  parseErrors: number;
}

/** The demo videos the fake image host has no picture for, so the dashboard shows its placeholder for them. */
export const demoThumbnailMissing = (videoId: string): boolean => Number(videoId.slice(-4)) % 5 === 0;

export interface DemoCaptureOptions {
  /** ISO timestamp of the run. Default: noon UTC on the studio's last day. */
  capturedAt?: string;
  tabs?: readonly InsightTab[];
  /** Channel analytics tabs to capture. Default: all four. */
  channelTabs?: readonly ChannelInsightTab[];
  /** Read the comment list, every page. Default true. */
  comments?: boolean;
  /**
   * Download every video's thumbnail from `fakeThumbnailHost` through the real download and storage code, with the
   * ids `demoThumbnailMissing` names answered 404. Default true.
   */
  thumbnails?: boolean;
  transport?: Transport;
  toolVersion?: string;
}

/**
 * Runs a whole capture of the fake channel through the real pipeline: specs, batches, JoinClient over a Transport,
 * raw storage and parsing, insight tabs, the comment list. The browser-backed capture follows the same steps with a
 * real Transport.
 */
export async function captureDemo(
  db: Db,
  studio: FakeStudio,
  options: DemoCaptureOptions = {},
): Promise<CaptureSummary> {
  const capturedAt = options.capturedAt ?? `${studio.endDay}T12:00:00.000Z`;
  const transport = options.transport ?? FakeTransport.fromStudio(studio);
  ensureChannel(
    db,
    { id: studio.channelId, alias: "demo", title: studio.channelTitle, handle: "@demochannel" },
    capturedAt,
  );
  for (const v of studio.videos)
    upsertVideo(
      db,
      studio.channelId,
      {
        videoId: v.videoId,
        title: v.title,
        publishedAt: `${v.publishedDay}T15:00:00.000Z`,
        durationS: v.durationS,
        kind: v.kind,
        privacy: v.privacy,
      },
      capturedAt,
    );
  const specs = demoSpecs(studio);
  const runId = createRun(db, {
    channelId: studio.channelId,
    trigger: "demo",
    preset: "full",
    toolVersion: options.toolVersion ?? "0.0.0",
    startedAt: capturedAt,
    scope: { videos: studio.videos.length, specs: specs.length },
  });
  const ctx: IngestContext = { runId, channelId: studio.channelId, capturedAt, snapshotDate: studio.endDay };
  const taskIds = new Map<string, number>();
  for (const s of specs) {
    const [scope, idOrStep, ...rest] = s.id.split(":");
    const isVideo = scope === "video";
    taskIds.set(
      s.id,
      upsertTask(db, {
        runId,
        kind: "read:join",
        entityType: isVideo ? "VIDEO" : "CHANNEL",
        entityId: isVideo ? (idOrStep as string) : studio.channelId,
        step: isVideo ? rest.join(":") : [idOrStep, ...rest].join(":"),
        period: s.period ?? null,
      }),
    );
  }
  let requests = 0;
  let parseErrors = 0;
  const client = new JoinClient({
    transport,
    concurrency: 1,
    sleep: async () => {},
    now: () => new Date(capturedAt),
    onExchange: (ex) => {
      requests++;
      const payload: JoinPayload = {
        path: ex.path,
        request: ex.request,
        status: ex.status,
        response: ex.response,
        nodes: ex.nodes,
      };
      parseErrors += ingestJoinExchange(db, ctx, payload).errors.length;
    },
  });
  const outcomes = await client.run(specs);
  const counts: Record<string, number> = {};
  for (const o of outcomes) {
    counts[o.status] = (counts[o.status] ?? 0) + 1;
    updateTask(db, taskIds.get(o.id) as number, {
      status: taskStatus(o),
      attempts: o.attempts,
      errorCode: o.error?.code ?? null,
      error: o.error?.message ?? null,
      finishedAt: capturedAt,
    });
  }
  let insightTabs = 0;
  for (const v of studio.videos) {
    for (const tab of options.tabs ?? INSIGHT_TABS) {
      const ex = await fetchInsightTab(transport, v.videoId, tab, { now: () => new Date(capturedAt) });
      const taskId = upsertTask(db, {
        runId,
        kind: "read:insight",
        entityType: "VIDEO",
        entityId: v.videoId,
        step: `insight:${tab}`,
      });
      const r = ingestInsightExchange(
        db,
        { ...ctx, taskId },
        { path: ex.path, videoId: v.videoId, tab, request: ex.request, status: ex.status, response: ex.response },
      );
      parseErrors += r.errors.length;
      updateTask(db, taskId, { status: ex.status === 200 ? "ok" : "failed", attempts: 1, finishedAt: capturedAt });
      insightTabs++;
    }
  }
  let channelTabs = 0;
  for (const tab of options.channelTabs ?? CHANNEL_INSIGHT_TABS) {
    const taskId = upsertTask(db, {
      runId,
      kind: "read:insight",
      entityType: "CHANNEL",
      entityId: studio.channelId,
      step: `insight:${tab}`,
    });
    const exchanges = await fetchChannelInsightTab(transport, studio.channelId, tab, {
      now: () => new Date(capturedAt),
    });
    for (const ex of exchanges) {
      const r = ingestChannelInsightExchange(
        db,
        { ...ctx, taskId },
        {
          path: ex.path,
          tab,
          variant: ex.variant,
          part: ex.part,
          request: ex.request,
          status: ex.status,
          response: ex.response,
        },
      );
      parseErrors += r.errors.length;
    }
    const ok = exchanges.every((ex) => ex.status === 200);
    updateTask(db, taskId, { status: ok ? "ok" : "failed", attempts: 1, finishedAt: capturedAt });
    channelTabs++;
  }
  let comments = 0;
  if (options.comments ?? true) {
    const taskId = upsertTask(db, {
      runId,
      kind: "read:comments",
      entityType: "CHANNEL",
      entityId: studio.channelId,
      step: "comments",
    });
    let ok = true;
    let continuation: string | null = null;
    for (let page = 0; page === 0 || continuation; page++) {
      const ex = await fetchCommentsPage(transport, studio.channelId, page, continuation, {
        now: () => new Date(capturedAt),
      });
      const r = ingestCommentsExchange(
        db,
        { ...ctx, taskId },
        { path: ex.path, page, request: ex.request, status: ex.status, response: ex.response },
      );
      parseErrors += r.errors.length;
      comments += r.counts.comments;
      ok &&= ex.status === 200;
      continuation = ex.status === 200 ? r.page.continuation : null;
    }
    updateTask(db, taskId, { status: ok ? "ok" : "failed", attempts: 1, finishedAt: capturedAt });
  }
  let thumbnails = 0;
  if (options.thumbnails ?? true)
    thumbnails = (
      await fetchMissingThumbnails({
        db,
        channelId: studio.channelId,
        limit: studio.videos.length,
        fetch: fakeThumbnailHost({ missing: demoThumbnailMissing }),
        delayMs: 0,
        sleep: async () => {},
        now: () => new Date(capturedAt),
      })
    ).stored;
  finishRun(db, runId, { status: (counts.failed ?? 0) > 0 ? "partial" : "done", finishedAt: capturedAt });
  return {
    runId,
    specs: specs.length,
    requests,
    outcomes: counts,
    insightTabs,
    channelTabs,
    comments,
    thumbnails,
    parseErrors,
  };
}

/** A recorded exchange, scrubbed, as stored under test/fixtures. */
export type Fixture =
  | ({ kind: "join"; name: string; note?: string } & JoinPayload)
  | {
      kind: "channel_insight";
      name: string;
      note?: string;
      tab: ChannelInsightTab;
      variant: string;
      part: number;
      status: number;
      response: unknown;
      request?: unknown;
    }
  | {
      kind: "insight";
      name: string;
      note?: string;
      videoId: string;
      tab: InsightTab;
      status: number;
      response: unknown;
      request?: unknown;
    };

export const FIXTURE_CHANNEL_ID = "UCFakeChannel90000000000";

/** Every `*.json` fixture below a folder, recursively, except `manifest.json`. */
export function loadFixtures(dir: string): Fixture[] {
  const out: Fixture[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...loadFixtures(path));
    else if (name.endsWith(".json") && name !== "manifest.json") {
      const f = JSON.parse(readFileSync(path, "utf8")) as Fixture;
      if (f.kind === "join" || f.kind === "insight" || f.kind === "channel_insight")
        out.push({ ...f, name: f.name ?? name });
    }
  }
  return out;
}

/** Stores scrubbed fixtures under their own fake channel, as one run. */
/** Stores one fixture the way a capture stores its exchange. */
export function ingestFixture(db: Db, ctx: IngestContext, f: Fixture) {
  if (f.kind === "join") return ingestJoinExchange(db, ctx, f);
  if (f.kind === "channel_insight") return ingestChannelInsightExchange(db, ctx, f);
  return ingestInsightExchange(db, ctx, f);
}

export function ingestFixtures(
  db: Db,
  fixtures: Fixture[],
  options: { capturedAt?: string; snapshotDate?: string } = {},
): number {
  const capturedAt = options.capturedAt ?? "2026-11-30T12:00:00.000Z";
  ensureChannel(db, { id: FIXTURE_CHANNEL_ID, alias: "fixtures", title: "Fixture Channel" }, capturedAt);
  const runId = createRun(db, {
    channelId: FIXTURE_CHANNEL_ID,
    trigger: "demo",
    preset: "fixtures",
    toolVersion: "0.0.0",
    startedAt: capturedAt,
  });
  const ctx: IngestContext = {
    runId,
    channelId: FIXTURE_CHANNEL_ID,
    capturedAt,
    snapshotDate: options.snapshotDate ?? capturedAt.slice(0, 10),
  };
  for (const f of fixtures) {
    ingestFixture(db, ctx, f);
  }
  finishRun(db, runId, { status: "done", finishedAt: capturedAt });
  return runId;
}

export function demoStudio(options: FakeStudioOptions = {}): FakeStudio {
  return new FakeStudio({ videoCount: 30, days: 90, ...options });
}
