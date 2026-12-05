import type { Db } from "../../storage/db.ts";
import { thumbnailCandidates } from "../../storage/thumbnails.ts";
import { isVideoId, THUMBNAIL_RETRY_MS } from "../thumbnail.ts";
import {
  allDetailSources,
  type CaptureScope,
  estimateRequests,
  type PlannedItem,
  planChannelPhase,
  planDetailPhase,
  planVideoPhase,
  type RequestEstimate,
} from "./planner.ts";
import { presetShape } from "./presets.ts";
import { buildScope, type CaptureRequest, resolveScope } from "./scope.ts";
import { knownVideos } from "./store.ts";

export interface DryRunPhase {
  name: "channel" | "videos" | "details";
  items: PlannedItem[];
  estimate: RequestEstimate;
}

export interface DryRun {
  scope: CaptureScope;
  /** False when the database has no video list yet: per-video steps are then planned from what the first phase reads. */
  videoListKnown: boolean;
  phases: DryRunPhase[];
  /** Studio requests only. */
  total: RequestEstimate;
  /**
   * Thumbnail downloads after the analytics tasks, an upper bound: the stored videos without one, up to the preset's
   * cap (the cap itself while no video list is stored). They go to YouTube's image host, not to Studio.
   */
  thumbnails: number;
}

/**
 * The plan a capture would run, from what the database knows, without touching Studio. Traffic details are counted
 * for every source type that has them and comments at the preset's page cap, both upper bounds: the run only asks for
 * the types that had views, and stops paging comments at the end of the list or at a page it already has. Thumbnail
 * downloads are counted apart from the requests. The videos added for their retention (`scope.resolved.backfill`)
 * are chosen inside `requestCap`, as the run would choose them.
 */
export function planDryRun(
  db: Db,
  channelId: string,
  request: CaptureRequest,
  today: string,
  now: Date = new Date(),
  requestCap?: number,
): DryRun {
  const known = knownVideos(db, channelId);
  const base = buildScope(request, today);
  const scope: CaptureScope = {
    ...base,
    resolved: resolveScope(db, channelId, base, known, requestCap === undefined ? {} : { requestCap }),
  };
  const phases: DryRunPhase[] = [
    { name: "channel", items: planChannelPhase(scope, channelId) },
    { name: "videos", items: planVideoPhase(scope, channelId) },
    { name: "details", items: planDetailPhase(scope, channelId, allDetailSources(scope)) },
  ].map((p) => ({ ...p, estimate: estimateRequests(p.items) })) as DryRunPhase[];
  const total = phases.reduce(
    (a, p) => ({
      specs: a.specs + p.estimate.specs,
      joinRequests: a.joinRequests + p.estimate.joinRequests,
      insightRequests: a.insightRequests + p.estimate.insightRequests,
      commentRequests: a.commentRequests + p.estimate.commentRequests,
      total: a.total + p.estimate.total,
    }),
    { specs: 0, joinRequests: 0, insightRequests: 0, commentRequests: 0, total: 0 },
  );
  const cap = presetShape(scope.preset).thumbnails;
  const retryBefore = new Date(now.getTime() - THUMBNAIL_RETRY_MS).toISOString();
  const missing = known.length ? thumbnailCandidates(db, channelId, retryBefore).filter(isVideoId).length : cap;
  return { scope, videoListKnown: known.length > 0, phases, total, thumbnails: Math.min(cap, missing) };
}
