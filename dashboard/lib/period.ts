export type PeriodQuery = { days: number } | { start: string; end: string };

export interface Period {
  /** Days back from the last day with data; 0 is everything stored. Ignored by the server when a range is set. */
  days: number;
  start: string | null;
  end: string | null;
  /** True when `?start=` and `?end=` name a valid range, which wins over `days`. */
  isRange: boolean;
  /** What views pass to `qs()` for the API: `{ days }` or `{ start, end }`. */
  query: PeriodQuery;
}

/** The most days `?days=` may ask for, as the server allows. */
export const MAX_DAYS = 3660;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar day written as YYYY-MM-DD. */
export function isIsoDay(s: string | null | undefined): s is string {
  if (!s || !ISO_DAY.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * The period named by the URL's `days`, `start` and `end` parameters: a valid range wins, else `days` when it is a
 * whole number from 0 to MAX_DAYS, else `fallback`.
 */
export function parsePeriod(
  params: { days: string | null; start: string | null; end: string | null },
  fallback = 28,
): Period {
  const n = params.days === null ? fallback : Number(params.days);
  const days = Number.isInteger(n) && n >= 0 && n <= MAX_DAYS ? n : fallback;
  const { start, end } = params;
  if (isIsoDay(start) && isIsoDay(end) && start <= end)
    return { days, start, end, isRange: true, query: { start, end } };
  return { days, start: null, end: null, isRange: false, query: { days } };
}

/**
 * The days a period covers inside the stored span: the range itself, the last `days` days up to the last stored day,
 * or the whole span when `days` is 0. Null when nothing is stored.
 */
export function periodDays(
  period: Period,
  span: { first: string | null; last: string | null },
): { from: string; to: string } | null {
  if (period.isRange) return { from: period.start as string, to: period.end as string };
  const { first, last } = span;
  if (!last) return null;
  if (!period.days) return first ? { from: first, to: last } : null;
  const from = new Date(`${last}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - (period.days - 1));
  return { from: from.toISOString().slice(0, 10), to: last };
}

/** A local calendar date for an ISO day, so a date picker shows that day whatever the time zone. */
export function isoToLocalDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

/** The ISO day of a local calendar date, the inverse of `isoToLocalDate`. */
export function localDateToIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
