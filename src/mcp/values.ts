import { addDays, daysBetween, isIsoDay } from "../core/util/dates.ts";
import type { Db } from "../storage/db.ts";
import { type MetricMap, WATCH_TIME } from "../storage/queries.ts";
import { dailySpan, listMetrics, listRuns } from "../storage/views.ts";
import { ToolError } from "./protocol.ts";

/** The unit a tool answer gives a metric in. Studio stores durations in milliseconds; answers never do. */
export type Unit = "count" | "hours" | "seconds" | "percent" | "ratio" | "earnings";

export const MAX_DAYS = 3660;

const round = (v: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

export function unitFor(key: string, stored: string | undefined): Unit {
  const unit = stored ?? (key.endsWith("_VTR") ? "percentages" : "counts");
  if (unit === "milliseconds") return key === WATCH_TIME ? "hours" : "seconds";
  if (unit === "percentages") return "percent";
  if (unit === "ratios") return "ratio";
  if (unit === "earnings") return "earnings";
  return "count";
}

export function convert(unit: Unit, v: number | null | undefined): number | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  switch (unit) {
    case "hours":
      return round(v / 3_600_000, 2);
    case "seconds":
      return round(v / 1000, 1);
    case "percent":
      return round(v, 2);
    case "ratio":
      return round(v, 4);
    case "earnings":
      return round(v, 2);
    default:
      return Number.isInteger(v) ? v : round(v, 2);
  }
}

/**
 * Converts metric maps into the units answers use and remembers every key it converted, so an answer can name the unit
 * of each metric it holds.
 */
export class Metrics {
  readonly #stored: Map<string, string>;
  readonly #seen = new Map<string, Unit>();

  constructor(db: Db) {
    this.#stored = new Map(listMetrics(db).map((m) => [m.key, m.unit]));
  }

  get known(): ReadonlySet<string> {
    return new Set(this.#stored.keys());
  }

  unit(key: string): Unit {
    const u = unitFor(key, this.#stored.get(key));
    this.#seen.set(key, u);
    return u;
  }

  value(key: string, v: number | null | undefined): number | null {
    return convert(this.unit(key), v);
  }

  map(values: MetricMap, keys?: readonly string[]): Record<string, number | null> {
    const out: Record<string, number | null> = {};
    for (const k of keys ?? Object.keys(values).sort()) if (k in values || keys) out[k] = this.value(k, values[k]);
    return out;
  }

  /** Every metric key converted so far, with its unit. */
  units(): Record<string, Unit> {
    return Object.fromEntries([...this.#seen.entries()].sort(([a], [b]) => a.localeCompare(b)));
  }
}

export interface Period {
  from: string;
  to: string;
  days: number;
  previous: { from: string; to: string };
  /** True when `start` and `end` were given; else the period ends on the newest day with data. */
  custom: boolean;
}

/**
 * The days a tool reads: `start` and `end` (inclusive, both or neither), else the last `days` days up to `last`, the
 * newest captured day. Null when nothing is captured and no range was given.
 */
export function resolvePeriod(args: Record<string, unknown>, last: string | null, fallbackDays = 28): Period | null {
  const start = args.start as string | undefined;
  const end = args.end as string | undefined;
  let from: string;
  let to: string;
  let custom = false;
  if (start !== undefined || end !== undefined) {
    if (start === undefined || end === undefined)
      throw new ToolError("Give both start and end (YYYY-MM-DD), or neither and use days.");
    if (!isIsoDay(start)) throw new ToolError(`start is not a calendar day: ${start}`);
    if (!isIsoDay(end)) throw new ToolError(`end is not a calendar day: ${end}`);
    if (start > end) throw new ToolError("start must not be after end.");
    if (args.days !== undefined) throw new ToolError("Use days, or start and end, not both.");
    if (daysBetween(start, end) + 1 > MAX_DAYS) throw new ToolError(`A period covers at most ${MAX_DAYS} days.`);
    from = start;
    to = end;
    custom = true;
  } else {
    if (!last) return null;
    const days = (args.days as number | undefined) ?? fallbackDays;
    to = last;
    from = addDays(last, -(days - 1));
  }
  const days = daysBetween(from, to) + 1;
  return { from, to, days, previous: { from: addDays(from, -days), to: addDays(from, -1) }, custom };
}

export interface Freshness {
  /** When the newest finished capture of the channel ended (done or partial), ISO time; null when none has. */
  capturedAt: string | null;
  ageHours: number | null;
  lastRun: { id: number; status: string; preset: string; startedAt: string; finishedAt: string | null } | null;
  /** The newest day that has daily numbers. Studio's daily numbers lag a day or two behind the capture. */
  dataThrough: string | null;
  note?: string;
}

export function freshness(db: Db, channelId: string, now: Date): Freshness {
  const runs = listRuns(db, { channelId, limit: 50 });
  const last = runs[0] ?? null;
  const finished = runs.find((r) => r.status === "done" || r.status === "partial") ?? null;
  const capturedAt = finished ? (finished.finishedAt ?? finished.startedAt) : null;
  const out: Freshness = {
    capturedAt,
    ageHours: capturedAt ? round((now.getTime() - Date.parse(capturedAt)) / 3_600_000, 1) : null,
    lastRun: last
      ? {
          id: last.id,
          status: last.status,
          preset: last.preset,
          startedAt: last.startedAt,
          finishedAt: last.finishedAt,
        }
      : null,
    dataThrough: dailySpan(db, "CHANNEL", channelId).last,
  };
  if (!capturedAt) out.note = "No finished capture is stored for this channel; the user can run `plaudo-yt capture`.";
  else if (last && last.id !== finished?.id) out.note = `The newest capture run ended as ${last.status}.`;
  return out;
}

/** Text stored from an error, with anything that looks like a file path replaced, so answers name no local path. */
export function scrubPaths(text: string | null): string | null {
  if (text === null) return null;
  return text
    .replace(/(?:[A-Za-z]:)?[\\/](?:[^\s\\/:"'`]+[\\/])+[^\s\\/:"'`]*/g, "<path>")
    .replace(/~[\\/][^\s"'`]*/g, "<path>");
}

export const sharePercent = (share: number | null | undefined): number | null =>
  share === null || share === undefined || !Number.isFinite(share) ? null : round(share * 100, 1);

export const percentOf = (part: number | null | undefined, whole: number): number | null =>
  part === null || part === undefined || whole <= 0 ? null : round((part / whole) * 100, 1);

export function change(value: number | null, previous: number | null) {
  if (value === null || previous === null) return { value, previous, change: null, changePercent: null };
  return {
    value,
    previous,
    change: round(value - previous, 2),
    changePercent: previous !== 0 ? round(((value - previous) / Math.abs(previous)) * 100, 1) : null,
  };
}

export function truncateText(text: string, max: number): { text: string; truncated?: true } {
  const chars = [...text];
  return chars.length > max ? { text: `${chars.slice(0, max).join("")}...`, truncated: true } : { text };
}
