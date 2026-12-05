import { videoRetentionStates } from "../../storage/checks.ts";
import type { Db } from "../../storage/db.ts";
import { MAX_PAGE_SIZE } from "../query/builder.ts";
import { isIsoDay } from "../util/dates.ts";
import { backfillFloor, incrementalStart, publishStartDay } from "./dates.ts";
import {
  allDetailSources,
  BACKFILL_REQUESTS_PER_VIDEO,
  type CaptureScope,
  DEFAULT_REQUEST_CAP,
  estimateRequests,
  type KnownVideo,
  planChannelPhase,
  planDetailPhase,
  planVideoPhase,
  selectBackfill,
  selectVideos,
  type VideoSelection,
} from "./planner.ts";
import type { Preset } from "./presets.ts";
import { knownVideos, lastChannelDay, lastVideoDay } from "./store.ts";

export class CaptureSetupError extends Error {
  override name = "CaptureSetupError";
}

export interface CaptureRequest {
  preset: Preset;
  selection?: VideoSelection;
  /** `--from/--to`, inclusive ISO days. */
  custom?: { from: string; to: string } | null;
  /** Cap on how far back a first run reaches, in days. */
  maxBackfillDays?: number | null;
  /** Rows per request, at most Studio's page size. */
  pageSize?: number;
}

/** The scope of a new run, before the video list is read. */
export function buildScope(request: CaptureRequest, today: string): CaptureScope {
  if (!isIsoDay(today)) throw new CaptureSetupError(`not a day: ${today}`);
  const floor = backfillFloor(today, request.maxBackfillDays ?? null);
  const custom = request.custom ?? null;
  if (custom) {
    if (!isIsoDay(custom.from) || !isIsoDay(custom.to)) throw new CaptureSetupError("--from and --to take YYYY-MM-DD");
    if (custom.from > custom.to) throw new CaptureSetupError("--from is after --to");
    if (custom.to > today) throw new CaptureSetupError("--to is in the future");
  }
  if (request.selection?.since && !isIsoDay(request.selection.since))
    throw new CaptureSetupError("--since takes YYYY-MM-DD");
  return {
    preset: request.preset,
    today,
    floor: custom && custom.from < floor ? custom.from : floor,
    custom,
    selection: request.selection ?? {},
    ...(request.pageSize ? { pageSize: Math.min(MAX_PAGE_SIZE, Math.max(1, request.pageSize)) } : {}),
  };
}

export interface ResolveBudget {
  /** The run's request cap. */
  requestCap?: number;
  /** Requests already sent by the run; without it, the channel phase's estimate. */
  spent?: number;
}

/**
 * Fills in what phase 2 needs from the stored video list and the last stored days, and the backfill: the videos
 * without a retention curve that still fit under the request cap once the rest of the run is counted (traffic details
 * and comments at their upper bounds).
 */
export function resolveScope(
  db: Db,
  channelId: string,
  scope: CaptureScope,
  known: readonly KnownVideo[] = knownVideos(db, channelId),
  budget: ResolveBudget = {},
): NonNullable<CaptureScope["resolved"]> {
  const base = resolveBase(db, channelId, scope, known);
  const planned = { ...scope, resolved: base };
  const used =
    (budget.spent ?? estimateRequests(planChannelPhase(scope, channelId)).total) +
    estimateRequests(planVideoPhase(planned, channelId)).total +
    estimateRequests(planDetailPhase(planned, channelId, allDetailSources(planned))).total;
  const room = Math.max(0, ((budget.requestCap ?? DEFAULT_REQUEST_CAP) - used) / BACKFILL_REQUESTS_PER_VIDEO);
  const backfill = selectBackfill(videoRetentionStates(db, channelId), base.selected, scope, room);
  return backfill ? { ...base, backfill } : base;
}

function resolveBase(
  db: Db,
  channelId: string,
  scope: CaptureScope,
  known: readonly KnownVideo[],
): NonNullable<CaptureScope["resolved"]> {
  const earliest = known
    .map((v) => publishStartDay(v.publishedAt))
    .filter((d): d is string => d !== null)
    .sort()[0];
  const firstDay = earliest ?? null;
  return {
    channelDailyFrom: incrementalStart({
      today: scope.today,
      floor: scope.floor,
      lastStored: lastChannelDay(db, channelId),
      firstDay,
    }),
    videoDailyFrom: incrementalStart({
      today: scope.today,
      floor: scope.floor,
      lastStored: lastVideoDay(db, channelId),
      firstDay,
    }),
    videoCount: Math.max(1, known.length),
    selected: selectVideos(known, scope),
  };
}
