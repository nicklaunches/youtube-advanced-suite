import { CATALOG_DIMENSIONS, CATALOG_METRICS, COMPATIBLE_METRICS, PROBED_METRICS } from "./generated.ts";

export { CATALOG_DIMENSIONS, CATALOG_METRICS, COMPATIBLE_METRICS, PROBED_METRICS } from "./generated.ts";
export * from "./insights.ts";
export { DIMENSION_LABELS, METRIC_LABELS } from "./labels.ts";
export * from "./traffic.ts";

export type CatalogMetric = (typeof CATALOG_METRICS)[number];
export type CatalogDimension = (typeof CATALOG_DIMENSIONS)[number];

/** The key used in the compatibility table for a node without dimensions. */
export const NO_DIMENSION = "NONE";

const metricSet = new Set<string>(CATALOG_METRICS);
const dimensionSet = new Set<string>(CATALOG_DIMENSIONS);
const probedMetricSet = new Set<string>(PROBED_METRICS);
const compatSets = new Map(Object.entries(COMPATIBLE_METRICS).map(([d, ms]) => [d, new Set(ms)]));

export function isKnownMetric(name: string): boolean {
  return metricSet.has(name);
}

export function isKnownDimension(name: string): boolean {
  return dimensionSet.has(name);
}

/**
 * - `valid`: every metric was probed with every dimension of the node and returned a table.
 * - `invalid`: at least one pair is known to fail; Studio would fail the node, and with it every node in the request.
 * - `unknown`: a name or a pair was never probed; the node can only be sent on its own.
 */
export type CompatibilityStatus = "valid" | "invalid" | "unknown";

export interface Compatibility {
  status: CompatibilityStatus;
  /** Human-readable reasons for `invalid` and `unknown`, e.g. "ESTIMATED_UNIQUE_VIEWERS with TRAFFIC_SOURCE_TYPE". */
  reasons: string[];
}

export function checkCompatibility(dimensions: readonly string[], metrics: readonly string[]): Compatibility {
  const invalid: string[] = [];
  const unknown: string[] = [];
  for (const d of dimensions) if (!dimensionSet.has(d)) unknown.push(`unknown dimension ${d}`);
  for (const m of metrics) if (!metricSet.has(m)) unknown.push(`unknown metric ${m}`);
  if (metrics.length === 0) invalid.push("no metrics");
  const dims = dimensions.length ? dimensions : [NO_DIMENSION];
  for (const d of dims) {
    const ok = compatSets.get(d);
    for (const m of metrics) {
      if (!ok || !probedMetricSet.has(m)) {
        if (dimensionSet.has(d) || d === NO_DIMENSION) unknown.push(`${m} with ${d} not probed`);
        continue;
      }
      if (!ok.has(m)) invalid.push(`${m} with ${d}`);
    }
  }
  if (invalid.length) return { status: "invalid", reasons: invalid };
  if (unknown.length) return { status: "unknown", reasons: [...new Set(unknown)] };
  return { status: "valid", reasons: [] };
}

/** The probed metrics known to work with every one of the given dimensions (none for totals). */
export function compatibleMetrics(dimensions: readonly string[] = []): string[] {
  const dims = dimensions.length ? dimensions : [NO_DIMENSION];
  return PROBED_METRICS.filter((m) => dims.every((d) => compatSets.get(d)?.has(m) ?? false));
}

/** Dimensions that have a probed compatibility row. */
export function probedDimensions(): string[] {
  return [...compatSets.keys()].filter((d) => d !== NO_DIMENSION);
}
