/** Studio's day ids are numbers of the form YYYYMMDD. Days in this project are ISO dates (YYYY-MM-DD). */

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDay(s: string): boolean {
  const m = ISO_DAY.exec(s);
  if (!m) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function dayIdToIso(dayId: number): string {
  if (!Number.isInteger(dayId) || dayId < 10000101 || dayId > 99991231) throw new RangeError(`not a day id: ${dayId}`);
  const s = String(dayId);
  const iso = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if (!isIsoDay(iso)) throw new RangeError(`not a calendar day: ${dayId}`);
  return iso;
}

export function isoToDayId(iso: string): number {
  if (!isIsoDay(iso)) throw new RangeError(`not an ISO day: ${iso}`);
  return Number(iso.replaceAll("-", ""));
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `a` to `b` (positive when `b` is later). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** The local calendar day of a moment, as an ISO day. */
export function localDay(at: Date = new Date()): string {
  const y = at.getFullYear();
  const m = String(at.getMonth() + 1).padStart(2, "0");
  const d = String(at.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function epochMsToIso(ms: number): string {
  return new Date(ms).toISOString();
}
