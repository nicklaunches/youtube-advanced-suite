/** Input checks for the API. Each throws BadRequest naming the parameter; the app turns that into a 400. */

export class BadRequest extends Error {
  override name = "BadRequest";
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

const ID = /^[A-Za-z0-9_@.-]{1,64}$/;
const METRIC = /^[A-Z][A-Z0-9_]{0,63}$/;
const PERIOD = /^[A-Za-z0-9_.-]{1,40}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function id(field: string, value: string | undefined): string {
  if (!value || !ID.test(value)) throw new BadRequest(field, `${field} must be 1 to 64 letters, digits or _@.-`);
  return value;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export function videoId(field: string, value: string | undefined): string {
  if (!value || !VIDEO_ID.test(value)) throw new BadRequest(field, `${field} must be an 11-character video id`);
  return value;
}

const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;

export function channelId(field: string, value: unknown): string {
  if (typeof value !== "string" || !CHANNEL_ID.test(value))
    throw new BadRequest(field, `${field} must be a channel id`);
  return value;
}

export function day(field: string, value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (!DAY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) || !sameDay(value))
    throw new BadRequest(field, `${field} must be a day as YYYY-MM-DD`);
  return value;
}

const sameDay = (v: string) => new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

export function int(field: string, value: string | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || value === "") return fallback;
  if (!/^\d{1,9}$/.test(value)) throw new BadRequest(field, `${field} must be a whole number`);
  const n = Number(value);
  if (n < min || n > max) throw new BadRequest(field, `${field} must be between ${min} and ${max}`);
  return n;
}

export function metric(field: string, value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (!METRIC.test(value)) throw new BadRequest(field, `${field} must be a metric key such as EXTERNAL_VIEWS`);
  return value;
}

export function metricList(field: string, value: string | undefined, max = 30): string[] | undefined {
  if (value === undefined || value === "") return undefined;
  const list = value.split(",");
  if (list.length > max) throw new BadRequest(field, `${field} takes at most ${max} metrics`);
  for (const m of list) metric(field, m);
  return list;
}

export function idList(field: string, value: string | undefined, max = 50): string[] | undefined {
  if (value === undefined || value === "") return undefined;
  const list = value.split(",");
  if (list.length > max) throw new BadRequest(field, `${field} takes at most ${max} ids`);
  for (const v of list) id(field, v);
  return list;
}

export function period(field: string, value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (!PERIOD.test(value)) throw new BadRequest(field, `${field} must be a period label such as lifetime or 28d`);
  return value;
}

export function oneOf<T extends string>(
  field: string,
  value: string | undefined,
  allowed: readonly T[],
): T | undefined {
  if (value === undefined || value === "") return undefined;
  if (!(allowed as readonly string[]).includes(value))
    throw new BadRequest(field, `${field} must be one of ${allowed.join(", ")}`);
  return value as T;
}

/** Free text such as a search: trimmed, at most `max` characters, no control characters. */
export function text(field: string, value: string | undefined, max = 100): string | undefined {
  if (value === undefined) return undefined;
  const t = value.trim();
  if (!t) return undefined;
  if (t.length > max) throw new BadRequest(field, `${field} takes at most ${max} characters`);
  if (/\p{Cc}/u.test(t)) throw new BadRequest(field, `${field} must not hold control characters`);
  return t;
}

/** An on or off switch given as 1 or 0. */
export function flag(field: string, value: string | undefined): boolean {
  return oneOf(field, value, ["0", "1"] as const) === "1";
}

export function range(from: string | undefined, to: string | undefined): void {
  if (from && to && from > to) throw new BadRequest("from", "from must not be after to");
}

/** The longest period, in days, that `days` or a `start` to `end` range may cover. */
export const MAX_DAYS = 3660;

export interface DayRange {
  from?: string;
  to?: string;
  /** True when the days came from `start` and `end`, which win over `days`. */
  custom: boolean;
}

/**
 * The days an endpoint reads: a custom range from `start` and `end` (inclusive, both required, at most `MAX_DAYS`
 * days), else the optional `from` and `to`. Mixing the two pairs is refused.
 */
export function dayRange(q: { from?: string; to?: string; start?: string; end?: string }): DayRange {
  const start = day("start", q.start);
  const end = day("end", q.end);
  if (start || end) {
    if (!start) throw new BadRequest("start", "start is required with end; give both as YYYY-MM-DD");
    if (!end) throw new BadRequest("end", "end is required with start; give both as YYYY-MM-DD");
    if (start > end) throw new BadRequest("start", "start must not be after end");
    const span = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
    if (span > MAX_DAYS) throw new BadRequest("end", `a range from start to end covers at most ${MAX_DAYS} days`);
    if (q.from || q.to) throw new BadRequest("start", "use start and end, or from and to, not both");
    return { from: start, to: end, custom: true };
  }
  const from = day("from", q.from);
  const to = day("to", q.to);
  range(from, to);
  return { ...(from ? { from } : {}), ...(to ? { to } : {}), custom: false };
}
