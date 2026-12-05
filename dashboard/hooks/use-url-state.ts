"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  choiceValue,
  flagValue,
  parseChoice,
  parseFlag,
  parseSort,
  sortValue,
  tableParam,
  type UrlSort,
} from "@/lib/url-state";
import { useParam, useSetParams } from "./use-params";

/** A sort kept in `?<name>=key.dir` over the sortable `keys`; the default writes no parameter. */
export function useUrlSort(
  name: string,
  keys: readonly string[],
  fallback: UrlSort | null,
): [UrlSort | null, (sort: UrlSort) => void] {
  const set = useSetParams();
  const sort = parseSort(useParam(name), keys, fallback);
  const fallbackKey = fallback?.key;
  const fallbackDir = fallback?.dir;
  const change = useCallback(
    (next: UrlSort) =>
      set({ [name]: sortValue(next, fallbackKey && fallbackDir ? { key: fallbackKey, dir: fallbackDir } : null) }),
    [set, name, fallbackKey, fallbackDir],
  );
  return [sort, change];
}

/** An on/off switch kept as `?<name>=1`. */
export function useUrlFlag(name: string): [boolean, (on: boolean) => void] {
  const set = useSetParams();
  const on = parseFlag(useParam(name));
  return [on, useCallback((next: boolean) => set({ [name]: flagValue(next) }), [set, name])];
}

/** One of `choices` kept in `?<name>=`, the first one writing no parameter. */
export function useUrlChoice<T extends string>(name: string, choices: readonly T[]): [T | null, (value: T) => void] {
  const set = useSetParams();
  const value = parseChoice(useParam(name), choices);
  const key = choices.join("\u0000");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `choices`, which is often a new array.
  const change = useCallback((next: T) => set({ [name]: choiceValue(next, choices) }), [set, name, key]);
  return [value, change];
}

/**
 * Text typed into a field that is kept in the URL: the field shows every key at once, `commit` gets the trimmed text a
 * moment after typing stops, and the field follows `value` when the URL changes elsewhere (Back, a link).
 */
export function useDebouncedText(
  value: string,
  commit: (text: string) => void,
  delay = 300,
): [string, (text: string) => void] {
  const [text, setText] = useState(value);
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => {
    setText((t) => (t.trim() === value ? t : value));
  }, [value]);
  useEffect(() => {
    if (text.trim() === value) return;
    const timer = setTimeout(() => latest.current(text.trim()), delay);
    return () => clearTimeout(timer);
  }, [text, value, delay]);
  return [text, setText];
}

export interface TableState {
  sort: UrlSort | null;
  setSort: (sort: UrlSort) => void;
  filter: string;
  setFilter: (text: string) => void;
  all: boolean;
  setAll: (all: boolean) => void;
}

/**
 * A table's sort, filter text and "Show all" in `?<table>.sort=`, `?<table>.q=` and `?<table>.all=1`. Without a
 * table name they stay in the component, as for a table that is not part of a page's view.
 */
export function useTableState(
  table: string | undefined,
  keys: readonly string[],
  fallback: UrlSort | null,
): TableState {
  const set = useSetParams();
  const [urlSort, setUrlSort] = useUrlSort(table ? tableParam(table, "sort") : "", keys, fallback);
  const urlQ = useParam(table ? tableParam(table, "q") : "") ?? "";
  const [urlAll, setUrlAll] = useUrlFlag(table ? tableParam(table, "all") : "");
  const commitQ = useCallback(
    (q: string) => {
      if (table) set({ [tableParam(table, "q")]: q || null });
    },
    [set, table],
  );
  const [urlFilter, setUrlFilter] = useDebouncedText(table ? urlQ : "", commitQ);

  const [ownSort, setOwnSort] = useState<UrlSort | null>(fallback);
  const [ownFilter, setOwnFilter] = useState("");
  const [ownAll, setOwnAll] = useState(false);

  return table
    ? { sort: urlSort, setSort: setUrlSort, filter: urlFilter, setFilter: setUrlFilter, all: urlAll, setAll: setUrlAll }
    : {
        sort: ownSort,
        setSort: setOwnSort,
        filter: ownFilter,
        setFilter: setOwnFilter,
        all: ownAll,
        setAll: setOwnAll,
      };
}
