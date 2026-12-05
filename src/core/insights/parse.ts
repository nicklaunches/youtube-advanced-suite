import { type InsightTab, RETENTION_EXPLORE_TYPE } from "../catalog/insights.ts";
import { ParseError } from "../parsers/errors.ts";
import { PARSER_VERSIONS } from "../parsers/versions.ts";

export interface ChartPoint {
  x: number;
  y: number | null;
  /** Lower and upper bounds, for range series ("typical performance" bands). */
  low?: number | null;
  high?: number | null;
}

export interface ChartSeries {
  index: number;
  kind: "line" | "range";
  /** Display text from Studio. Kept for people; never used to select data. */
  label: string | null;
  points: ChartPoint[];
}

export interface InsightChart {
  /** Position of the chart in the response, from 0. */
  index: number;
  /** The holding card's own stable key (`accessibilityId`), when it has one. */
  cardKey: string | null;
  /** Route parameters of the card that holds the chart, which name what it shows. */
  metric: string | null;
  exploreType: string | null;
  timePeriod: string | null;
  /** `time` when x values are epoch milliseconds, `position` when they are positions in the video. */
  domain: "time" | "position";
  series: ChartSeries[];
  isRetention: boolean;
}

export interface RetentionPoint {
  idx: number;
  /** Position in the video as Studio gives it (seconds from the start in every response seen so far). */
  position: number;
  /** Share of viewers still watching, in percent. Can exceed 100 for Shorts (rewatches). */
  pct: number;
}

export interface RetentionCurve {
  chartIndex: number;
  seriesIndex: number;
  /** `explore_type`: the card's route says AUDIENCE_RETENTION. `shape`: fallback on the x axis shape. */
  identifiedBy: "explore_type" | "shape";
  points: RetentionPoint[];
}

export interface ParsedInsightTab {
  parserVersion: number;
  tab: InsightTab | null;
  charts: InsightChart[];
  retention: RetentionCurve | null;
}

const P = "insights";
const V = PARSER_VERSIONS.insights;
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const MIN_RETENTION_POINTS = 20;
const EPOCH_MS_FLOOR = 1e11;

export function routeParamsOf(card: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  const find = (v: unknown, depth: number): unknown[] | null => {
    if (depth > 8 || !isObj(v)) return null;
    const cmd = v.studioWebNavigationCommand;
    if (isObj(cmd) && Array.isArray(cmd.routeParams)) return cmd.routeParams;
    for (const [k, x] of Object.entries(v)) {
      if (k === "bodyContent" || k === "cardViewModel") continue;
      const r = find(x, depth + 1);
      if (r) return r;
    }
    return null;
  };
  const direct = (card.rendererContext as { commandContext?: { onTap?: { innertubeCommand?: unknown } } } | undefined)
    ?.commandContext?.onTap?.innertubeCommand;
  for (const p of find(direct, 0) ?? find(card, 0) ?? []) {
    if (isObj(p) && typeof p.key === "string" && typeof p.value === "string") out[p.key] = p.value;
  }
  return out;
}

function parseSeries(raw: unknown[], kind: "line" | "range", startIndex: number, path: string): ChartSeries[] {
  return raw.map((s, i) => {
    if (!isObj(s)) throw new ParseError(P, V, `${path}[${i}]`, "not an object");
    if (!Array.isArray(s.dataPoints)) throw new ParseError(P, V, `${path}[${i}].dataPoints`, "missing");
    const points: ChartPoint[] = s.dataPoints.map((d, j) => {
      if (!isObj(d)) throw new ParseError(P, V, `${path}[${i}].dataPoints[${j}]`, "not an object");
      const x = num(d.domain);
      if (x === null) throw new ParseError(P, V, `${path}[${i}].dataPoints[${j}].domain`, "not a number");
      if (kind === "range") return { x, y: null, low: num(d.lowerMeasure), high: num(d.upperMeasure) };
      return { x, y: num(d.measure) };
    });
    return { index: startIndex + i, kind, label: typeof s.label === "string" ? s.label : null, points };
  });
}

function looksLikeRetention(chart: InsightChart): boolean {
  if (chart.domain !== "position") return false;
  const s = chart.series.find((x) => x.kind === "line");
  if (!s || s.points.length < MIN_RETENTION_POINTS || s.points[0]?.x !== 0) return false;
  return s.points.every((p, i) => i === 0 || p.x >= (s.points[i - 1] as ChartPoint).x);
}

/** Every line chart in a `browse` response, with the route parameters and key of the card that holds it. */
export function collectCharts(json: unknown): InsightChart[] {
  const charts: InsightChart[] = [];
  const walk = (v: unknown, card: Record<string, unknown> | null, path: string) => {
    if (Array.isArray(v)) {
      for (const [i, x] of v.entries()) walk(x, card, `${path}[${i}]`);
      return;
    }
    if (!isObj(v)) return;
    const here = isObj(v.cardViewModel) ? v.cardViewModel : card;
    const lc = v.lineChartViewModel;
    if (isObj(lc)) {
      const params = here ? routeParamsOf(here) : {};
      const lines = Array.isArray(lc.series)
        ? parseSeries(lc.series, "line", 0, `${path}.lineChartViewModel.series`)
        : [];
      const ranges = Array.isArray(lc.rangeSeries)
        ? parseSeries(lc.rangeSeries, "range", lines.length, `${path}.lineChartViewModel.rangeSeries`)
        : [];
      const series = [...lines, ...ranges];
      const xs = series.flatMap((s) => s.points.map((p) => p.x));
      charts.push({
        index: charts.length,
        cardKey: here && typeof here.accessibilityId === "string" ? here.accessibilityId : null,
        metric: params.metric ?? null,
        exploreType: params.explore_type ?? null,
        timePeriod: params.time_period ?? null,
        domain: xs.length && xs.every((x) => x >= EPOCH_MS_FLOOR) ? "time" : "position",
        series,
        isRetention: params.explore_type === RETENTION_EXPLORE_TYPE,
      });
    }
    for (const [k, x] of Object.entries(v)) if (k !== "lineChartViewModel") walk(x, here, `${path}.${k}`);
  };
  walk(json, null, "$");
  return charts;
}

/**
 * Finds every line chart in an insight tab's `browse` response, and the audience retention curve among them.
 *
 * The retention chart is identified by structure, not by its English label: first by the route parameter
 * `explore_type=AUDIENCE_RETENTION` on the card that holds the chart, and only if no card says so, by shape (x values
 * that are positions starting at 0 rather than timestamps, at least 20 points, non-decreasing). The curve is the
 * card's first line series.
 */
export function parseInsightTab(json: unknown, tab: InsightTab | null = null): ParsedInsightTab {
  if (!isObj(json)) throw new ParseError(P, V, "$", "not an object");
  const charts = collectCharts(json);

  let retention: RetentionCurve | null = null;
  let chosen = charts.find((c) => c.isRetention && c.series.some((s) => s.kind === "line" && s.points.length));
  let identifiedBy: RetentionCurve["identifiedBy"] = "explore_type";
  if (!chosen) {
    chosen = charts.find(looksLikeRetention);
    identifiedBy = "shape";
    if (chosen) chosen.isRetention = true;
  }
  if (chosen) {
    const s = chosen.series.find((x) => x.kind === "line") as ChartSeries;
    retention = {
      chartIndex: chosen.index,
      seriesIndex: s.index,
      identifiedBy,
      points: s.points.filter((p) => p.y !== null).map((p, idx) => ({ idx, position: p.x, pct: p.y as number })),
    };
  }
  return { parserVersion: V, tab, charts, retention };
}
