import type { Meta } from "./api.ts";

export const VIEWS = "EXTERNAL_VIEWS";
export const WATCH_TIME = "EXTERNAL_WATCH_TIME";
export const IMPRESSIONS = "VIDEO_THUMBNAIL_IMPRESSIONS";
export const CTR = "VIDEO_THUMBNAIL_IMPRESSIONS_VTR";
export const AVG_DURATION = "AVERAGE_WATCH_TIME";

const int = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const one = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const two = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export function humanize(key: string): string {
  const s = key.toLowerCase().replaceAll("_", " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function metricLabel(meta: Meta | null, key: string): string {
  return meta?.metricLabels[key] ?? humanize(key);
}

const SHORT: Record<string, string> = {
  VIDEO_THUMBNAIL_IMPRESSIONS_VTR: "CTR",
  AVERAGE_WATCH_TIME: "Avg duration",
  AVERAGE_WATCH_PERCENTAGE: "Avg % viewed",
  SUBSCRIBERS_NET_CHANGE: "Subscribers",
};

/** Column header form of a metric name. */
export function shortMetricLabel(meta: Meta | null, key: string): string {
  return SHORT[key] ?? metricLabel(meta, key);
}

function unitOf(meta: Meta | null, key: string): string {
  return meta?.metrics.find((m) => m.key === key)?.unit ?? (key.endsWith("_VTR") ? "percentages" : "counts");
}

/** Views first, then the other metric keys in alphabetical order. */
export function byViewsFirst(a: string, b: string): number {
  return a === VIEWS ? -1 : b === VIEWS ? 1 : a.localeCompare(b);
}

/** Every metric key found in a list of value maps, views first. */
export function metricKeys(rows: { values: Record<string, unknown> }[]): string[] {
  const keys = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r.values)) keys.add(k);
  return [...keys].sort(byViewsFirst);
}

/** The video's kind when Studio stated one (`video`, `short`, `live`), else null: `unknown` is never shown. */
export function knownKind(kind: string | null | undefined): "video" | "short" | "live" | null {
  const k = kind?.toLowerCase();
  return k === "video" || k === "short" || k === "live" ? k : null;
}

/** True when at least one row has a stated kind: a table whose rows are all unknown leaves its Kind column out. */
export const anyKnownKind = (rows: readonly { kind: string }[]) => rows.some((r) => knownKind(r.kind) !== null);

export function duration(seconds: number): string {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** A value in the unit Studio stores it in, as people read it: watch time in hours, durations as m:ss. */
export function formatValue(meta: Meta | null, key: string, value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "n/a";
  const unit = unitOf(meta, key);
  if (unit === "milliseconds") {
    if (key === WATCH_TIME)
      return `${value / 3_600_000 >= 100 ? int.format(value / 3_600_000) : one.format(value / 3_600_000)} h`;
    return duration(value / 1000);
  }
  if (unit === "percentages") return `${one.format(value)}%`;
  if (unit === "ratios") return two.format(value);
  if (unit === "earnings") return two.format(value);
  return int.format(value);
}

/** Short form for axis ticks. */
export function formatTick(meta: Meta | null, key: string, value: number): string {
  const unit = unitOf(meta, key);
  if (unit === "milliseconds")
    return key === WATCH_TIME ? `${compact.format(value / 3_600_000)} h` : duration(value / 1000);
  if (unit === "percentages") return `${compact.format(value)}%`;
  return compact.format(value);
}

export function formatNumber(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined) return "n/a";
  return digits === 0 ? int.format(value) : digits === 1 ? one.format(value) : two.format(value);
}

/** A count in at most four characters, as GitHub shows stars: "999", "1.2k", "12.3k", "1.5m". */
export function formatCompactCount(value: number): string {
  if (value < 1000) return String(Math.max(0, Math.round(value)));
  const k = Math.round(value / 100) / 10;
  if (k < 1000) return `${k}k`;
  return `${Math.round(value / 100_000) / 10}m`;
}

/**
 * Relative change as text with a sign and an arrow, so it never relies on colour. A rise above 1,000% reads as a
 * multiple of the previous value ("▲ 17.9×"), so huge changes stay short.
 */
export function formatChange(
  current: number | null | undefined,
  previous: number | null | undefined,
): {
  text: string;
  direction: "up" | "down" | "flat" | "none";
} {
  if (current === null || current === undefined || previous === null || previous === undefined)
    return { text: "no earlier data", direction: "none" };
  if (previous === 0)
    return current === 0 ? { text: "no change", direction: "flat" } : { text: "new", direction: "up" };
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  if (Math.abs(pct) < 0.05) return { text: "no change", direction: "flat" };
  if (pct > 1000 && previous > 0) return { text: `▲ ${formatMultiple(current / previous)}×`, direction: "up" };
  const digits = Math.abs(pct) >= 1000 ? int : one;
  return pct > 0
    ? { text: `▲ +${digits.format(pct)}%`, direction: "up" }
    : { text: `▼ ${digits.format(pct)}%`, direction: "down" };
}

/** A ratio as a short multiple: one decimal below 100 ("17.9"), whole numbers from 100 ("1,687"). */
export function formatMultiple(ratio: number): string {
  return Math.abs(ratio) < 100 ? one.format(ratio) : int.format(ratio);
}

export function formatDay(iso: string | null | undefined): string {
  if (!iso) return "n/a";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

export function formatMoment(iso: string | null | undefined): string {
  if (!iso) return "n/a";
  const d = new Date(iso);
  return d.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "just now", "5 min ago", "2 h ago", "3 days ago"; the date after four weeks. */
export function formatAgo(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "n/a";
  const minutes = Math.floor((now - t) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 28) return days === 1 ? "1 day ago" : `${days} days ago`;
  return formatDay(new Date(t).toISOString());
}

/** "Dec 3, 2:28 PM": a moment of the last few months, without the year. */
export function formatShortMoment(iso: string | null | undefined): string {
  if (!iso) return "n/a";
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return null;
  }
})();

const AGE = /^AGE_(\d+)_(\d+|PLUS)$/;

/** Display text for a breakdown value: traffic source names, country names, age bands, plain words otherwise. */
export function dimensionValueLabel(
  meta: Meta | null,
  dimension: string,
  value: string,
  label?: string | null,
): string {
  if (label) return label;
  if (dimension === "TRAFFIC_SOURCE_TYPE")
    return meta?.trafficSources.find((s) => s.type === value)?.label ?? humanize(value);
  if (dimension === "COUNTRY" && /^[A-Z]{2}$/.test(value)) return regionNames?.of(value) ?? value;
  const age = AGE.exec(value);
  if (age) return age[2] === "PLUS" ? `${age[1]} and over` : `${age[1]} to ${age[2]}`;
  return /^[A-Z0-9_]+$/.test(value) ? humanize(value) : value;
}

export function dimensionLabel(meta: Meta | null, dimension: string): string {
  return meta?.dimensionLabels[dimension] ?? humanize(dimension);
}

export function sourceLabel(meta: Meta | null, type: string): string {
  return meta?.trafficSources.find((s) => s.type === type)?.label ?? humanize(type);
}

export function periodLabel(period: string): string {
  if (period === "lifetime") return "Lifetime";
  const d = /^(\d+)d$/.exec(period);
  if (d) return `Last ${d[1]} days`;
  const r = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(period);
  if (r) return `${formatDay(r[1])} to ${formatDay(r[2])}`;
  return period;
}

/** The period an insight card states for itself (`time_period` route parameter). */
export function cardPeriodLabel(period: string | null): string {
  if (!period) return "the card's own period";
  if (period === "since_publish") return "since publish";
  return periodLabel(period).replaceAll("_", " ");
}
