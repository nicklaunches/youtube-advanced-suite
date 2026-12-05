/**
 * View state kept in the query string, so a reload, Back or a copied link shows the same view. Every value has a
 * default that is never written: the default sort, an empty filter, the first chip, the first page. Anything that does
 * not parse falls back to the default.
 */

export type SortDir = "asc" | "desc";

export interface UrlSort {
  key: string;
  dir: SortDir;
}

/** The parameter of one part of a table: `top.sort`, `top.q`, `top.all`. Each table on a page has its own name. */
export const tableParam = (table: string, part: "sort" | "q" | "all") => `${table}.${part}`;

/** `views.desc` to a sort over one of `keys`; the fallback for anything else. */
export function parseSort(value: string | null | undefined, keys: readonly string[], fallback: UrlSort | null) {
  if (!value) return fallback;
  const dot = value.lastIndexOf(".");
  if (dot <= 0) return fallback;
  const key = value.slice(0, dot);
  const dir = value.slice(dot + 1);
  if ((dir !== "asc" && dir !== "desc") || !keys.includes(key)) return fallback;
  return { key, dir } as UrlSort;
}

/** The parameter value of a sort, or null when it is the default. */
export function sortValue(sort: UrlSort | null, fallback: UrlSort | null): string | null {
  if (!sort) return null;
  if (fallback && sort.key === fallback.key && sort.dir === fallback.dir) return null;
  return `${sort.key}.${sort.dir}`;
}

/** A switch kept as `1`; anything else is off. */
export const parseFlag = (value: string | null | undefined) => value === "1";

export const flagValue = (on: boolean) => (on ? "1" : null);

/** One of `choices`, the first when missing or unknown. */
export function parseChoice<T extends string>(value: string | null | undefined, choices: readonly T[]): T | null {
  return choices.find((c) => c === value) ?? choices[0] ?? null;
}

/** The parameter value of a choice, or null when it is the first one. */
export const choiceValue = <T extends string>(value: T, choices: readonly T[]) => (value === choices[0] ? null : value);

/** A whole number from 1 to `max`; 1 for anything else. */
export function parseCount(value: string | null | undefined, max = 1000): number {
  if (!value || !/^\d{1,6}$/.test(value)) return 1;
  const n = Number(value);
  return n >= 1 && n <= max ? n : 1;
}

export const countValue = (n: number) => (n > 1 ? String(n) : null);

/** A label as a parameter value: lower case, words joined by `-` ("New viewers" is `new-viewers`). */
export function slug(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Parameter values for a row of chips: the slugs of their labels, numbered when two would be the same. */
export function variantValues(labels: readonly string[]): string[] {
  const seen = new Set<string>();
  return labels.map((label, i) => {
    const base = slug(label) || String(i + 1);
    const value = seen.has(base) ? `${base}-${i + 1}` : base;
    seen.add(value);
    return value;
  });
}

/** Next sort after a click on a column header: the same column flips, another starts high first when numeric. */
export function nextSort(current: UrlSort | null, key: string, numeric?: boolean): UrlSort {
  if (current?.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { key, dir: numeric ? "desc" : "asc" };
}

const DIMENSION_KEYS: Record<string, string> = {
  TRAFFIC_SOURCE_TYPE: "source",
  COUNTRY: "country",
  DEVICE_PLATFORM_TYPE: "device",
  VIEWER_AGE: "age",
  VIEWER_GENDER: "gender",
  SUBSCRIBED_TO_UPLOADER_STATE: "subscribed",
};

/** A video's breakdown table in the URL: `by-country`, and `by-country-<period>` for a period other than lifetime. */
export function breakdownUrlKey(dimension: string, period: string): string {
  const base = `by-${DIMENSION_KEYS[dimension] ?? slug(dimension)}`;
  return period === "lifetime" ? base : `${base}-${slug(period)}`;
}
