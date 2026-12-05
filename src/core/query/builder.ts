import { addDays, isoToDayId } from "../util/dates.ts";
import type {
  Connector,
  DateIdRange,
  Direction,
  JoinNode,
  JoinQuery,
  JoinRequestBody,
  LookupValue,
  WireMetric,
  WireOrder,
} from "./types.ts";

export const MAX_PAGE_SIZE = 5000;
export const DEFAULT_PAGE_SIZE = 200;
export const DEFAULT_CURRENCY = "USD";

/** Side tables Studio can join to a node's rows: titles of videos, channels and playlists, traffic source metadata, place names. */
export type Lookup = "traffic_sources" | "videos" | "channels" | "playlists" | "places";

export interface MetricRequest {
  type: string;
  asPercentagesOfTotal?: boolean;
  cumulative?: boolean;
}

export interface RestrictSpec {
  dimension: string;
  values: readonly string[];
}

export interface OrderSpec {
  metric?: string;
  dimension?: string;
  direction?: "asc" | "desc";
}

/**
 * One logical query: what the caller wants, before it becomes wire nodes. The client gives each spec a key of its own,
 * so `id` only has to be unique within one `JoinClient.run` call.
 */
export interface QuerySpec {
  id: string;
  dimensions: readonly string[];
  metrics: readonly (string | MetricRequest)[];
  restricts?: readonly RestrictSpec[];
  /** Defaults: by DAY ascending when DAY is a dimension, else by the first metric descending; none for totals. */
  orders?: readonly OrderSpec[];
  range: DateIdRange;
  /** Page size for nodes with dimensions. Default 5000 with DAY, else 200. Studio accepts up to 5000. */
  limit?: number;
  lookups?: readonly Lookup[];
  currency?: string;
  /** A label kept with the stored result, such as "lifetime" or "28d". Never sent to Studio. */
  period?: string;
  /** Ask for the video list without the kind fields: the fallback when Studio refuses them. */
  plainVideoMask?: boolean;
}

const dir = (d: OrderSpec["direction"]): Direction =>
  d === "asc" ? "ANALYTICS_ORDER_DIRECTION_ASC" : "ANALYTICS_ORDER_DIRECTION_DESC";

export function metricName(m: string | MetricRequest): string {
  return typeof m === "string" ? m : m.type;
}

/** Inclusive start and inclusive end as ISO days, turned into Studio's day-id range with an exclusive end. */
export function dateRange(fromIso: string, toIsoInclusive: string): DateIdRange {
  const start = isoToDayId(fromIso);
  const end = isoToDayId(addDays(toIsoInclusive, 1));
  if (end <= start) throw new RangeError(`empty date range ${fromIso}..${toIsoInclusive}`);
  return { inclusiveStart: start, exclusiveEnd: end };
}

export function videoRestrict(videoIds: readonly string[]): RestrictSpec {
  return { dimension: "VIDEO", values: videoIds };
}

export function trafficSourceRestrict(types: readonly string[]): RestrictSpec {
  return { dimension: "TRAFFIC_SOURCE_TYPE", values: types };
}

function defaultOrders(dimensions: readonly string[], metrics: readonly string[]): WireOrder[] {
  if (!dimensions.length) return [];
  if (dimensions.includes("DAY")) return [{ dimension: { type: "DAY" }, direction: "ANALYTICS_ORDER_DIRECTION_ASC" }];
  const first = metrics[0];
  return first ? [{ metric: { type: first }, direction: "ANALYTICS_ORDER_DIRECTION_DESC" }] : [];
}

export class QuerySpecError extends Error {
  override name = "QuerySpecError";
}

/** Builds the `query` object of one join node. */
export function buildQuery(spec: QuerySpec): JoinQuery {
  if (!spec.metrics.length) throw new QuerySpecError(`${spec.id}: at least one metric is required`);
  if (new Set(spec.dimensions).size !== spec.dimensions.length)
    throw new QuerySpecError(`${spec.id}: repeated dimension`);
  const metricNames = spec.metrics.map(metricName);
  const metrics: WireMetric[] = spec.metrics.map((m) => {
    if (typeof m === "string") return { type: m, includeTotal: true };
    const w: WireMetric = { type: m.type };
    if (m.asPercentagesOfTotal) w.asPercentagesOfTotal = true;
    else w.includeTotal = true;
    if (m.cumulative) w.cumulative = true;
    return w;
  });
  const orders: WireOrder[] = spec.orders
    ? spec.orders.map((o) => {
        if (o.metric && !o.dimension) return { metric: { type: o.metric }, direction: dir(o.direction) };
        if (o.dimension && !o.metric) return { dimension: { type: o.dimension }, direction: dir(o.direction) };
        throw new QuerySpecError(`${spec.id}: an order names exactly one metric or one dimension`);
      })
    : defaultOrders(spec.dimensions, metricNames);
  const query: JoinQuery = {
    dimensions: spec.dimensions.map((type) => ({ type })),
    metrics,
    restricts: (spec.restricts ?? []).map((r) => {
      if (!r.values.length) throw new QuerySpecError(`${spec.id}: restrict on ${r.dimension} has no values`);
      return { dimension: { type: r.dimension }, inValues: [...r.values] };
    }),
    orders,
    timeRange: { dateIdRange: { ...spec.range } },
    currency: spec.currency ?? DEFAULT_CURRENCY,
    returnDataInNewFormat: true,
    limitedToBatchedData: false,
  };
  if (spec.range.exclusiveEnd <= spec.range.inclusiveStart) throw new QuerySpecError(`${spec.id}: empty date range`);
  if (spec.dimensions.length) {
    const pageSize = spec.limit ?? (spec.dimensions.includes("DAY") ? MAX_PAGE_SIZE : DEFAULT_PAGE_SIZE);
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE)
      throw new QuerySpecError(`${spec.id}: page size must be 1 to ${MAX_PAGE_SIZE}`);
    query.limit = { pageSize, pageOffset: 0 };
  }
  return query;
}

const PLAIN_VIDEO_MASK = {
  videoId: true,
  title: true,
  channelId: true,
  lengthSeconds: true,
  timePublishedSeconds: true,
  privacy: true,
  status: true,
};
/**
 * The fields that state a video's kind: the content type, the Shorts block and the live stream block. Studio's names
 * are not verified against a live answer yet; when Studio refuses them, the client asks again with the plain mask.
 */
export const VIDEO_KIND_MASK = {
  contentType: true,
  publicShorts: { all: true },
  livestream: { all: true },
} as const;
const VIDEO_MASK = { ...PLAIN_VIDEO_MASK, ...VIDEO_KIND_MASK };
const videoMask = (spec: QuerySpec) => (spec.plainVideoMask ? PLAIN_VIDEO_MASK : VIDEO_MASK);
const CHANNEL_MASK = { channelId: true, title: true };
const PLAYLIST_MASK = { playlistId: true, title: true, videosCount: true };

/** Suffixes of the lookup node keys, after the main node key. */
export const LOOKUP_SUFFIX: Readonly<Record<Lookup, string>> = {
  traffic_sources: "_TS",
  videos: "_VIDEOS",
  channels: "_CHANNELS",
  playlists: "_PLAYLISTS",
  places: "_PLACES",
};

export interface CompiledSpec {
  mainKey: string;
  nodes: JoinNode[];
  connectors: Connector[];
}

/**
 * Turns a spec into its main node plus the lookup nodes and connectors that make Studio fill side tables.
 * Lookups that do not apply to the spec's dimensions are refused, because Studio rejects a connector without a source.
 */
export function compileSpec(spec: QuerySpec, index: number): CompiledSpec {
  const mainKey = `${index}__N`;
  const nodes: JoinNode[] = [{ key: mainKey, value: { query: buildQuery(spec) } }];
  const connectors: Connector[] = [];
  const lookups = new Set(spec.lookups ?? []);
  const dims = new Set(spec.dimensions);
  const add = (lookup: Lookup, value: LookupValue, connector: Connector["extractorParams"]) => {
    const key = mainKey + LOOKUP_SUFFIX[lookup];
    nodes.push({ key, value });
    connectors.push({ extractorParams: connector, fillerParams: { targetKey: key, idFillerParams: {} } });
  };
  const fromTable = (dimension: string) => ({
    resultKey: mainKey,
    resultTableExtractorParams: { dimension: { type: dimension } },
  });

  if (dims.has("TRAFFIC_SOURCE_DETAIL")) {
    const tsKey = mainKey + LOOKUP_SUFFIX.traffic_sources;
    const needTs =
      lookups.has("traffic_sources") || lookups.has("videos") || lookups.has("channels") || lookups.has("playlists");
    if (needTs)
      add("traffic_sources", { getTrafficSources: { trafficSourceIds: [] } }, fromTable("TRAFFIC_SOURCE_DETAIL"));
    const viaReferrer = (type: string) => ({ resultKey: tsKey, referrerExtractorParams: { type } });
    if (lookups.has("videos"))
      add("videos", { getCreatorVideos: { mask: videoMask(spec) } }, viaReferrer("ANALYTICS_REFERRER_VIDEO"));
    if (lookups.has("channels"))
      add("channels", { getCreatorChannels: { mask: CHANNEL_MASK } }, viaReferrer("ANALYTICS_REFERRER_CHANNEL"));
    if (lookups.has("playlists"))
      add("playlists", { getCreatorPlaylists: { mask: PLAYLIST_MASK } }, viaReferrer("ANALYTICS_REFERRER_PLAYLIST"));
    if (lookups.has("places")) throw new QuerySpecError(`${spec.id}: the places lookup needs the CITY dimension`);
    return { mainKey, nodes, connectors };
  }
  for (const lookup of lookups) {
    if (lookup === "videos" && dims.has("VIDEO"))
      add("videos", { getCreatorVideos: { mask: videoMask(spec) } }, fromTable("VIDEO"));
    else if (lookup === "places" && dims.has("CITY")) add("places", { getPlaces: { placeIds: [] } }, fromTable("CITY"));
    else
      throw new QuerySpecError(
        `${spec.id}: the ${lookup} lookup does not apply to ${[...dims].join(", ") || "totals"}`,
      );
  }
  return { mainKey, nodes, connectors };
}

export interface CompiledRequest {
  body: JoinRequestBody;
  /** Main node key for each spec, in the order of `specs`. */
  keys: string[];
}

/** Builds one request body for a batch of specs. */
export function compileRequest(specs: readonly QuerySpec[]): CompiledRequest {
  const nodes: JoinNode[] = [];
  const connectors: Connector[] = [];
  const keys: string[] = [];
  specs.forEach((spec, i) => {
    const c = compileSpec(spec, i);
    nodes.push(...c.nodes);
    connectors.push(...c.connectors);
    keys.push(c.mainKey);
  });
  return { body: { nodes, connectors, allowFailureResultNodes: true }, keys };
}

/** Number of wire nodes a spec occupies, lookups included. */
export function nodeCount(spec: QuerySpec): number {
  return compileSpec(spec, 0).nodes.length;
}
