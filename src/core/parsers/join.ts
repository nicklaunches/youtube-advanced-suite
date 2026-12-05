import { type DetailKind, splitDetailValue, trafficSourceInfo } from "../catalog/traffic.ts";
import type { JoinQuery } from "../query/types.ts";
import { addDays, dayIdToIso } from "../util/dates.ts";
import { ParseError } from "./errors.ts";
import { type Lookups, parseLookups, type VideoMeta } from "./lookups.ts";
import { type ParsedTable, parseResultTable, type TableMetric, type Unit } from "./table.ts";
import { PARSER_SET_VERSION } from "./versions.ts";

/** A channel entity carries `id: null` here; storage fills in the channel the run belongs to. */
export interface Entity {
  type: "VIDEO" | "CHANNEL";
  id: string | null;
}

/** ISO days, both inclusive. */
export interface DayRange {
  start: string;
  end: string;
}

export interface MetricValue {
  metric: string;
  unit: Unit;
  value: number | null;
}

export interface TotalsRecord {
  entity: Entity;
  values: MetricValue[];
}

export interface DailyRecord {
  entity: Entity;
  /** Empty for the entity's own series; the breakdown dimension for per-day breakdown rows. */
  dimension: string;
  dimensionValue: string;
  day: string;
  metric: string;
  unit: Unit;
  value: number | null;
}

export interface BreakdownRecord {
  entity: Entity;
  dimension: string;
  dimensionValue: string;
  /** Title or name from a side table (a video title for VIDEO, a place name for CITY), when Studio sent one. */
  label: string | null;
  /** Row order as Studio returned it, from 1. */
  rank: number;
  values: MetricValue[];
}

export interface TrafficDetailRecord {
  entity: Entity;
  sourceType: string;
  detail: string;
  detailKind: DetailKind;
  label: string | null;
  rank: number;
  values: MetricValue[];
}

export type NodeShape =
  | { kind: "totals"; entity: Entity }
  | { kind: "daily"; entity: Entity }
  | { kind: "breakdown"; entity: Entity; dimension: string }
  | { kind: "breakdown_daily"; entity: Entity; dimension: string }
  | { kind: "per_video_totals" }
  | { kind: "per_video_daily" }
  | { kind: "traffic_details"; entity: Entity; sourceType: string | null }
  | { kind: "unsupported"; reason: string };

export interface ParsedJoinNode {
  parserVersion: number;
  shape: NodeShape;
  range: DayRange;
  totals: TotalsRecord[];
  daily: DailyRecord[];
  breakdowns: BreakdownRecord[];
  trafficDetails: TrafficDetailRecord[];
  /** Video metadata from side tables. May include videos of other channels (referring videos). */
  videos: VideoMeta[];
  units: Record<string, Unit>;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export function queryRange(query: JoinQuery): DayRange {
  const r = query?.timeRange?.dateIdRange;
  if (!r || typeof r.inclusiveStart !== "number" || typeof r.exclusiveEnd !== "number")
    throw new ParseError("join", PARSER_SET_VERSION, "query.timeRange.dateIdRange", "missing");
  return { start: dayIdToIso(r.inclusiveStart), end: addDays(dayIdToIso(r.exclusiveEnd), -1) };
}

/** Decides what a node is from its query alone: whose numbers, over which dimensions. */
export function classifyQuery(query: JoinQuery): NodeShape {
  const dims = (query.dimensions ?? []).map((d) => d.type);
  const restricts = query.restricts ?? [];
  const videoRestrict = restricts.find((r) => r.dimension?.type === "VIDEO");
  const sourceRestrict = restricts.find((r) => r.dimension?.type === "TRAFFIC_SOURCE_TYPE");
  const others = restricts.filter((r) => !["VIDEO", "TRAFFIC_SOURCE_TYPE"].includes(r.dimension?.type));
  if (others.length)
    return { kind: "unsupported", reason: `restrict on ${others.map((r) => r.dimension.type).join(", ")}` };

  if (dims.includes("VIDEO")) {
    if (sourceRestrict) return { kind: "unsupported", reason: "per-video rows restricted to a traffic source type" };
    if (dims.length === 1) return { kind: "per_video_totals" };
    if (dims.length === 2 && dims.includes("DAY")) return { kind: "per_video_daily" };
    return { kind: "unsupported", reason: `dimensions ${dims.join(", ")}` };
  }
  let entity: Entity;
  if (!videoRestrict) entity = { type: "CHANNEL", id: null };
  else if (videoRestrict.inValues.length === 1) entity = { type: "VIDEO", id: videoRestrict.inValues[0] as string };
  else return { kind: "unsupported", reason: "a sum over several videos" };

  if (dims.includes("TRAFFIC_SOURCE_DETAIL")) {
    if (dims.length === 2 && dims.includes("DAY"))
      return { kind: "breakdown_daily", entity, dimension: "TRAFFIC_SOURCE_DETAIL" };
    if (dims.length !== 1) return { kind: "unsupported", reason: `dimensions ${dims.join(", ")}` };
    const types = sourceRestrict?.inValues ?? [];
    return { kind: "traffic_details", entity, sourceType: types.length === 1 ? (types[0] as string) : null };
  }
  if (sourceRestrict) return { kind: "unsupported", reason: "a breakdown restricted to a traffic source type" };
  if (dims.length === 0) return { kind: "totals", entity };
  if (dims.length === 1 && dims[0] === "DAY") return { kind: "daily", entity };
  if (dims.length === 1) return { kind: "breakdown", entity, dimension: dims[0] as string };
  if (dims.length === 2 && dims.includes("DAY"))
    return { kind: "breakdown_daily", entity, dimension: dims.find((d) => d !== "DAY") as string };
  return { kind: "unsupported", reason: `dimensions ${dims.join(", ")}` };
}

const valuesAt = (metrics: TableMetric[], i: number): MetricValue[] =>
  metrics.map((m) => ({ metric: m.key, unit: m.unit, value: m.values[i] ?? null }));

function column(table: ParsedTable, type: string): string[] {
  const d = table.dimensions.find((x) => x.type === type);
  if (!d) throw new ParseError("join", PARSER_SET_VERSION, `resultTable.dimensionColumns[${type}]`, "missing");
  return d.values;
}

function dailyRecords(table: ParsedTable, entityAt: (i: number) => Entity, dimension: string): DailyRecord[] {
  const days = column(table, "DAY");
  const dimValues = dimension ? column(table, dimension) : null;
  const out: DailyRecord[] = [];
  for (let i = 0; i < table.rowCount; i++)
    for (const m of table.metrics)
      out.push({
        entity: entityAt(i),
        dimension,
        dimensionValue: dimValues?.[i] ?? "",
        day: days[i] as string,
        metric: m.key,
        unit: m.unit,
        value: m.values[i] ?? null,
      });
  return out;
}

function detailRecord(
  entity: Entity,
  raw: string,
  rank: number,
  values: MetricValue[],
  fallbackType: string | null,
  lk: Lookups,
) {
  const split = splitDetailValue(raw);
  const sourceType = split.sourceType || fallbackType || "";
  const info = trafficSourceInfo(sourceType);
  const ts = lk.trafficSources.get(raw);
  let kind: DetailKind = info.detailKind;
  if (kind === "other" && ts?.videoId) kind = "video";
  else if (kind === "other" && ts?.channelId) kind = "channel";
  else if (kind === "other" && ts?.playlistId) kind = "playlist";
  const candidates = [
    ts?.videoId ? lk.videos.get(ts.videoId)?.title : undefined,
    ts?.channelId ? lk.channels.get(ts.channelId) : undefined,
    ts?.playlistId ? lk.playlists.get(ts.playlistId) : undefined,
    ts?.title,
    kind === "video" ? lk.videos.get(split.detail)?.title : undefined,
  ];
  const label = candidates.find((c): c is string => typeof c === "string" && c.length > 0) ?? null;
  return { entity, sourceType, detail: split.detail, detailKind: kind, label, rank, values };
}

/**
 * Turns one join node (its query and its result value) into typed records.
 * `lookups` are the side tables returned with the node, keyed by lookup name.
 */
export function parseJoinNode(
  query: JoinQuery,
  value: unknown,
  lookups: Partial<Record<string, unknown>> = {},
): ParsedJoinNode {
  if (!isObj(value) || !isObj(value.resultTable))
    throw new ParseError("join", PARSER_SET_VERSION, "value.resultTable", "missing");
  const shape = classifyQuery(query);
  const range = queryRange(query);
  const table = parseResultTable(value.resultTable, "value.resultTable");
  const lk = parseLookups(lookups);
  const out: ParsedJoinNode = {
    parserVersion: PARSER_SET_VERSION,
    shape,
    range,
    totals: [],
    daily: [],
    breakdowns: [],
    trafficDetails: [],
    videos: [...lk.videos.values()],
    units: Object.fromEntries(table.metrics.map((m) => [m.key, m.unit])),
  };
  switch (shape.kind) {
    case "totals":
      if (table.rowCount) out.totals.push({ entity: shape.entity, values: valuesAt(table.metrics, 0) });
      break;
    case "daily":
      out.daily = dailyRecords(table, () => shape.entity, "");
      break;
    case "breakdown_daily":
      out.daily = dailyRecords(table, () => shape.entity, shape.dimension);
      break;
    case "per_video_daily": {
      const ids = column(table, "VIDEO");
      out.daily = dailyRecords(table, (i) => ({ type: "VIDEO", id: ids[i] as string }), "");
      break;
    }
    case "per_video_totals": {
      const ids = column(table, "VIDEO");
      for (let i = 0; i < table.rowCount; i++)
        out.totals.push({ entity: { type: "VIDEO", id: ids[i] as string }, values: valuesAt(table.metrics, i) });
      break;
    }
    case "breakdown": {
      const vals = column(table, shape.dimension);
      for (let i = 0; i < table.rowCount; i++) {
        const v = vals[i] as string;
        const label =
          shape.dimension === "CITY"
            ? (lk.places.get(v) ?? null)
            : shape.dimension === "VIDEO"
              ? (lk.videos.get(v)?.title ?? null)
              : null;
        out.breakdowns.push({
          entity: shape.entity,
          dimension: shape.dimension,
          dimensionValue: v,
          label,
          rank: i + 1,
          values: valuesAt(table.metrics, i),
        });
      }
      break;
    }
    case "traffic_details": {
      const vals = column(table, "TRAFFIC_SOURCE_DETAIL");
      for (let i = 0; i < table.rowCount; i++)
        out.trafficDetails.push(
          detailRecord(shape.entity, vals[i] as string, i + 1, valuesAt(table.metrics, i), shape.sourceType, lk),
        );
      break;
    }
    case "unsupported":
      break;
  }
  return out;
}
