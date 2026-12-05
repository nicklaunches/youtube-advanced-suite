import { addDays, daysBetween } from "../core/util/dates.ts";
import { CTR, type DailyPoint, IMPRESSIONS, type MetricMap, VIEWS, WATCH_TIME } from "../storage/queries.ts";
import { isAdditive, type MetricInfo } from "../storage/views.ts";

const AVG_DURATION = "AVERAGE_WATCH_TIME";
const AVG_PERCENT = "AVERAGE_WATCH_PERCENTAGE";

export interface RangeSummary {
  from: string;
  to: string;
  /** Days in the range that have any value. */
  daysWithData: number;
  values: MetricMap;
  /** Keys in `values` that were computed from other metrics rather than added up. */
  derived: string[];
}

/**
 * Totals of a range from per-day values. Counts and watch time are added up; rates are never added: click-through
 * rate is weighted by impressions, average view duration is watch time over views, average percentage viewed is
 * weighted by views.
 */
export function summarize(daily: DailyPoint[], metrics: MetricInfo[], from: string, to: string): RangeSummary {
  const info = new Map(metrics.map((m) => [m.key, m]));
  const values: MetricMap = {};
  const derived: string[] = [];
  let days = 0;
  let ctrW = 0;
  let ctrBase = 0;
  let pctW = 0;
  let pctBase = 0;
  for (const p of daily) {
    if (p.day < from || p.day > to) continue;
    days++;
    for (const [k, v] of Object.entries(p.values)) {
      if (v === null) continue;
      const m = info.get(k) ?? { key: k, unit: "unknown" };
      if (isAdditive(m)) values[k] = (values[k] ?? 0) + v;
    }
    const imp = p.values[IMPRESSIONS];
    const ctr = p.values[CTR];
    if (typeof imp === "number" && typeof ctr === "number") {
      ctrW += imp * ctr;
      ctrBase += imp;
    }
    const views = p.values[VIEWS];
    const pct = p.values[AVG_PERCENT];
    if (typeof views === "number" && typeof pct === "number") {
      pctW += views * pct;
      pctBase += views;
    }
  }
  if (ctrBase > 0) {
    values[CTR] = ctrW / ctrBase;
    derived.push(CTR);
  }
  const views = values[VIEWS];
  const watch = values[WATCH_TIME];
  if (typeof views === "number" && views > 0 && typeof watch === "number") {
    values[AVG_DURATION] = watch / views;
    derived.push(AVG_DURATION);
  }
  if (pctBase > 0) {
    values[AVG_PERCENT] = pctW / pctBase;
    derived.push(AVG_PERCENT);
  }
  return { from, to, daysWithData: days, values, derived };
}

/** The range ending on `last` that is `days` long, and the range of the same length just before it. */
export function rangeFor(last: string, days: number): { from: string; to: string; prevFrom: string; prevTo: string } {
  const from = addDays(last, -(days - 1));
  return { from, to: last, prevFrom: addDays(from, -days), prevTo: addDays(from, -1) };
}

export function previousOf(from: string, to: string): { prevFrom: string; prevTo: string } {
  const len = daysBetween(from, to) + 1;
  return { prevFrom: addDays(from, -len), prevTo: addDays(from, -1) };
}
