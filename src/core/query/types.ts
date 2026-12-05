/** Wire shapes of Studio's `youtubei/v1/yta_web/join` request and response, as far as this project uses them. */

export type Direction = "ANALYTICS_ORDER_DIRECTION_ASC" | "ANALYTICS_ORDER_DIRECTION_DESC";

/** A pair of day ids (YYYYMMDD numbers). The end is exclusive. */
export interface DateIdRange {
  inclusiveStart: number;
  exclusiveEnd: number;
}

export interface WireMetric {
  type: string;
  includeTotal?: boolean;
  asPercentagesOfTotal?: boolean;
  cumulative?: boolean;
}

export interface WireRestrict {
  dimension: { type: string };
  inValues: string[];
}

export type WireOrder =
  | { metric: { type: string }; direction: Direction }
  | { dimension: { type: string }; direction: Direction };

export interface JoinQuery {
  dimensions: { type: string }[];
  metrics: WireMetric[];
  restricts: WireRestrict[];
  orders: WireOrder[];
  timeRange: { dateIdRange: DateIdRange };
  limit?: { pageSize: number; pageOffset: number };
  currency: string;
  returnDataInNewFormat: true;
  limitedToBatchedData: false;
}

/** A field mask: `true` for a field, `{ all: true }` for every field of a nested block. */
export type FieldMask = Readonly<Record<string, boolean | { readonly all: boolean }>>;

/** Side-table requests that Studio fills from another node's result through a connector. */
export type LookupValue =
  | { getTrafficSources: { trafficSourceIds: string[] } }
  | { getCreatorVideos: { mask: FieldMask } }
  | { getCreatorChannels: { mask: Record<string, boolean> } }
  | { getCreatorPlaylists: { mask: Record<string, boolean> } }
  | { getPlaces: { placeIds: string[] } };

export type JoinNode = { key: string; value: { query: JoinQuery } } | { key: string; value: LookupValue };

export interface Connector {
  extractorParams:
    | { resultKey: string; resultTableExtractorParams: { dimension: { type: string } } }
    | { resultKey: string; referrerExtractorParams: { type: string } };
  fillerParams: { targetKey: string; idFillerParams: Record<string, never> };
}

/** The body this project sends. The transport adds Studio's `context` block. */
export interface JoinRequestBody {
  nodes: JoinNode[];
  connectors: Connector[];
  allowFailureResultNodes: boolean;
  context?: unknown;
}

// Response side

export interface WireDimensionColumn {
  dimension?: { type?: string };
  enumValues?: { values?: string[] };
  strings?: { values?: string[] };
  dateIds?: { values?: number[] };
  [key: string]: unknown;
}

export interface WireMetricValues {
  values?: number[];
  total?: number;
  currency?: string;
}

export interface WireMetricColumn {
  metric?: { type?: string; asPercentagesOfTotal?: boolean; includeTotal?: boolean; cumulative?: boolean };
  undefinedValueIndices?: number[];
  counts?: WireMetricValues;
  milliseconds?: WireMetricValues;
  percentages?: WireMetricValues;
  ratios?: WireMetricValues;
  earnings?: WireMetricValues;
  [key: string]: unknown;
}

export interface WireResultTable {
  dimensionColumns?: WireDimensionColumn[];
  metricColumns?: WireMetricColumn[];
  [key: string]: unknown;
}

export interface WireNodeResult {
  key: string;
  value?: {
    resultTable?: WireResultTable;
    failure?: { errorCode?: string };
    [key: string]: unknown;
  };
}

export interface JoinResponse {
  results?: WireNodeResult[];
  error?: { code?: number; message?: string; status?: string; details?: unknown[] };
  [key: string]: unknown;
}
