import { dayIdToIso } from "../util/dates.ts";
import { ParseError } from "./errors.ts";
import { PARSER_VERSIONS } from "./versions.ts";

/** Unit of a metric column, as Studio names the key that carries its values. */
export type Unit = "counts" | "milliseconds" | "percentages" | "ratios" | "earnings" | (string & {});

export interface TableDimension {
  type: string;
  /** `day` columns arrive as day ids and are converted to ISO days. */
  kind: "enum" | "string" | "day";
  values: string[];
}

export interface TableMetric {
  /** The enum name plus `_pct` when the column holds shares of the total and `_cum` when cumulative. */
  key: string;
  type: string;
  unit: Unit;
  asPercentagesOfTotal: boolean;
  cumulative: boolean;
  /** `null` where Studio marks the value as undefined; never coerced to zero. */
  values: (number | null)[];
  total: number | null;
  currency?: string;
}

export interface ParsedTable {
  dimensions: TableDimension[];
  metrics: TableMetric[];
  rowCount: number;
}

const P = "table";
const V = PARSER_VERSIONS.table;
const META_KEYS = new Set(["metric", "dimension", "undefinedValueIndices", "columnAnomalies"]);

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export function metricKey(type: string, asPercentagesOfTotal = false, cumulative = false): string {
  return type + (asPercentagesOfTotal ? "_pct" : "") + (cumulative ? "_cum" : "");
}

function parseDimension(col: unknown, path: string): TableDimension {
  if (!isObj(col)) throw new ParseError(P, V, path, "not an object");
  const type = isObj(col.dimension) ? col.dimension.type : undefined;
  if (typeof type !== "string") throw new ParseError(P, V, `${path}.dimension.type`, "missing");
  const pick = (k: string) => (isObj(col[k]) ? (col[k] as { values?: unknown }).values : undefined);
  const dayIds = pick("dateIds");
  if (dayIds !== undefined) {
    if (!Array.isArray(dayIds)) throw new ParseError(P, V, `${path}.dateIds.values`, "not an array");
    return {
      type,
      kind: "day",
      values: dayIds.map((d, i) => {
        if (typeof d !== "number") throw new ParseError(P, V, `${path}.dateIds.values[${i}]`, "not a number");
        try {
          return dayIdToIso(d);
        } catch {
          throw new ParseError(P, V, `${path}.dateIds.values[${i}]`, `not a day id: ${d}`);
        }
      }),
    };
  }
  for (const [k, kind] of [
    ["enumValues", "enum"],
    ["strings", "string"],
  ] as const) {
    const vals = pick(k);
    if (vals === undefined) continue;
    if (!Array.isArray(vals) || vals.some((v) => typeof v !== "string"))
      throw new ParseError(P, V, `${path}.${k}.values`, "not an array of strings");
    return { type, kind, values: vals as string[] };
  }
  // A table with no rows carries the dimension with no value list at all.
  const known = Object.keys(col).filter((k) => !META_KEYS.has(k));
  if (known.length === 0 || known.every((k) => isObj(col[k]) && (col[k] as { values?: unknown }).values === undefined))
    return { type, kind: type === "DAY" ? "day" : "string", values: [] };
  throw new ParseError(P, V, path, `no value list among ${known.join(", ")}`);
}

function parseMetric(col: unknown, path: string): TableMetric {
  if (!isObj(col)) throw new ParseError(P, V, path, "not an object");
  const m = col.metric;
  if (!isObj(m) || typeof m.type !== "string") throw new ParseError(P, V, `${path}.metric.type`, "missing");
  const asPct = m.asPercentagesOfTotal === true;
  const cum = m.cumulative === true;
  const unitKey = Object.keys(col).find((k) => !META_KEYS.has(k) && isObj(col[k]));
  let values: (number | null)[] = [];
  let total: number | null = null;
  let currency: string | undefined;
  if (unitKey) {
    const block = col[unitKey] as { values?: unknown; total?: unknown; currency?: unknown };
    if (block.values !== undefined) {
      if (!Array.isArray(block.values)) throw new ParseError(P, V, `${path}.${unitKey}.values`, "not an array");
      values = block.values.map((v, i) => {
        if (typeof v !== "number") throw new ParseError(P, V, `${path}.${unitKey}.values[${i}]`, "not a number");
        return v;
      });
    }
    if (block.total !== undefined) {
      if (typeof block.total !== "number") throw new ParseError(P, V, `${path}.${unitKey}.total`, "not a number");
      total = block.total;
    }
    if (typeof block.currency === "string") currency = block.currency;
  }
  const undef = col.undefinedValueIndices;
  if (undef !== undefined) {
    if (!Array.isArray(undef)) throw new ParseError(P, V, `${path}.undefinedValueIndices`, "not an array");
    for (const i of undef) if (typeof i === "number" && i >= 0 && i < values.length) values[i] = null;
  }
  const out: TableMetric = {
    key: metricKey(m.type, asPct, cum),
    type: m.type,
    unit: unitKey ?? "unknown",
    asPercentagesOfTotal: asPct,
    cumulative: cum,
    values,
    total,
  };
  if (currency) out.currency = currency;
  return out;
}

/** Turns a `resultTable` into typed columns. Throws `ParseError` naming the field when the shape is wrong. */
export function parseResultTable(resultTable: unknown, path = "resultTable"): ParsedTable {
  if (!isObj(resultTable)) throw new ParseError(P, V, path, "not an object");
  const dimsRaw = resultTable.dimensionColumns ?? [];
  const metsRaw = resultTable.metricColumns ?? [];
  if (!Array.isArray(dimsRaw)) throw new ParseError(P, V, `${path}.dimensionColumns`, "not an array");
  if (!Array.isArray(metsRaw)) throw new ParseError(P, V, `${path}.metricColumns`, "not an array");
  const dimensions = dimsRaw.map((c, i) => parseDimension(c, `${path}.dimensionColumns[${i}]`));
  const metrics = metsRaw.map((c, i) => parseMetric(c, `${path}.metricColumns[${i}]`));
  let rowCount: number;
  if (dimensions.length) {
    rowCount = dimensions[0]?.values.length ?? 0;
    dimensions.forEach((d, i) => {
      if (d.values.length !== rowCount)
        throw new ParseError(P, V, `${path}.dimensionColumns[${i}]`, `${d.values.length} values, expected ${rowCount}`);
    });
  } else {
    rowCount = metrics.some((m) => m.values.length > 0 || m.total !== null) ? 1 : 0;
    for (const m of metrics) if (!m.values.length && m.total !== null) m.values = [m.total];
  }
  metrics.forEach((m, i) => {
    if (m.values.length !== rowCount && !(rowCount === 0 && m.values.length === 0))
      throw new ParseError(P, V, `${path}.metricColumns[${i}]`, `${m.values.length} values, expected ${rowCount}`);
  });
  return { dimensions, metrics, rowCount };
}

/** Rows of a parsed table as plain objects keyed by dimension type and metric key. */
export function tableRows(table: ParsedTable): Record<string, string | number | null>[] {
  const rows: Record<string, string | number | null>[] = [];
  for (let i = 0; i < table.rowCount; i++) {
    const r: Record<string, string | number | null> = {};
    for (const d of table.dimensions) r[d.type] = d.values[i] ?? null;
    for (const m of table.metrics) r[m.key] = m.values[i] ?? null;
    rows.push(r);
  }
  return rows;
}

/**
 * Merges tables that Studio split over several results of one query: rows are matched on their dimension values and
 * metric columns are combined. Later tables win for a metric present in both.
 */
export function mergeTables(tables: readonly ParsedTable[]): ParsedTable | null {
  const first = tables[0];
  if (!first) return null;
  const dimTypes = first.dimensions.map((d) => d.type);
  const order: string[] = [];
  const dimValues = new Map<string, string[]>();
  const cells = new Map<string, Map<string, number | null>>();
  const metricInfo = new Map<string, TableMetric>();
  for (const t of tables) {
    if (t.dimensions.map((d) => d.type).join() !== dimTypes.join())
      throw new ParseError(P, V, "tables", "cannot merge tables with different dimensions");
    for (let i = 0; i < t.rowCount; i++) {
      const dv = t.dimensions.map((d) => d.values[i] ?? "");
      const k = JSON.stringify(dv);
      if (!cells.has(k)) {
        cells.set(k, new Map());
        dimValues.set(k, dv);
        order.push(k);
      }
      for (const m of t.metrics) cells.get(k)?.set(m.key, m.values[i] ?? null);
    }
    for (const m of t.metrics) {
      const prev = metricInfo.get(m.key);
      metricInfo.set(m.key, { ...m, values: [], total: m.total ?? prev?.total ?? null });
    }
  }
  const dimensions = first.dimensions.map((d, j) => ({ ...d, values: order.map((k) => dimValues.get(k)?.[j] ?? "") }));
  const metrics = [...metricInfo.values()].map((m) => ({
    ...m,
    values: order.map((k) => {
      const v = cells.get(k)?.get(m.key);
      return v === undefined ? null : v;
    }),
  }));
  return { dimensions, metrics, rowCount: order.length };
}

/** Row count of a raw `resultTable`, without validating it. */
export function rawRowCount(resultTable: unknown): number {
  try {
    return parseResultTable(resultTable).rowCount;
  } catch {
    return 0;
  }
}
