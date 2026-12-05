import { MAX_PAGE_SIZE } from "../query/builder.ts";
import { addDays, daysBetween, isIsoDay } from "../util/dates.ts";

/** Days fetched again before the last stored day, because Studio still revises its most recent numbers. */
export const OVERLAP_DAYS = 3;

/** The earliest day a backfill reaches when no cap is set: the day of the first upload to YouTube. */
export const HISTORY_FLOOR = "2005-04-23";

const max = (a: string, b: string) => (a > b ? a : b);
const min = (a: string, b: string) => (a < b ? a : b);

/** First day any range of the run may start on: the history floor, or `today` minus the cap. */
export function backfillFloor(today: string, maxBackfillDays?: number | null): string {
  if (!maxBackfillDays) return HISTORY_FLOOR;
  return max(HISTORY_FLOOR, addDays(today, -(maxBackfillDays - 1)));
}

/**
 * The day a publish timestamp falls on, one day early: Studio counts days in Pacific time, so an upload late in the
 * UTC day may belong to the day before.
 */
export function publishStartDay(publishedAt: string | null | undefined): string | null {
  if (!publishedAt) return null;
  const day = publishedAt.slice(0, 10);
  return isIsoDay(day) ? addDays(day, -1) : null;
}

/**
 * Where a daily series starts: after a first run, the last stored day minus the overlap; on the first run, the
 * entity's own first day (a publish day), never before the floor, never after today.
 */
export function incrementalStart(input: {
  today: string;
  floor: string;
  lastStored: string | null;
  firstDay: string | null;
  overlapDays?: number;
}): string {
  const start = input.lastStored
    ? addDays(input.lastStored, -(input.overlapDays ?? OVERLAP_DAYS))
    : (input.firstDay ?? input.floor);
  return min(max(start, input.floor), input.today);
}

/** Days per request so that days times videos stays within one page of rows. */
export function daysPerChunk(rowsPerDay: number, pageSize: number = MAX_PAGE_SIZE): number {
  return Math.max(1, Math.floor(pageSize / Math.max(1, rowsPerDay)));
}

/** Splits an inclusive day range into consecutive ranges of at most `size` days. */
export function chunkRange(from: string, to: string, size: number): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  if (from > to) return out;
  const n = Math.max(1, size);
  for (let a = from; a <= to; a = addDays(a, n)) out.push({ from: a, to: min(addDays(a, n - 1), to) });
  return out;
}

/** Inclusive day count of a range. */
export function rangeDays(from: string, to: string): number {
  return daysBetween(from, to) + 1;
}
