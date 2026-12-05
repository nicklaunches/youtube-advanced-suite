"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cacheVersion, type GithubRepo, getJson, type Health, type Meta, subscribeCache } from "@/lib/api";

export interface Loadable<T> {
  data: T | null;
  error: Error | null;
  /** True while the first response for this path is on its way; `data` is null or belongs to the previous path. */
  loading: boolean;
  /** True while a fetch after `invalidateAll()` is on its way; `data` still holds the previous response. */
  refreshing: boolean;
}

/**
 * Fetches a JSON endpoint; pass null to wait. Responses are cached for the page's lifetime and fetched again after
 * `invalidateAll()`, without dropping the data on screen meanwhile.
 */
export function useApi<T>(path: string | null): Loadable<T> {
  const version = useSyncExternalStore(subscribeCache, cacheVersion, () => 0);
  const [state, setState] = useState<Loadable<T>>({
    data: null,
    error: null,
    loading: path !== null,
    refreshing: false,
  });
  const loaded = useRef<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is the refetch trigger.
  useEffect(() => {
    if (path === null) {
      loaded.current = null;
      setState({ data: null, error: null, loading: false, refreshing: false });
      return;
    }
    let live = true;
    const again = loaded.current === path;
    setState((s) =>
      again ? { ...s, refreshing: true } : { data: s.data, error: null, loading: true, refreshing: false },
    );
    getJson<T>(path).then(
      (data) => {
        if (!live) return;
        loaded.current = path;
        setState({ data, error: null, loading: false, refreshing: false });
      },
      (error: Error) => {
        if (!live) return;
        loaded.current = path;
        setState({ data: null, error, loading: false, refreshing: false });
      },
    );
    return () => {
      live = false;
    };
  }, [path, version]);

  return state;
}

export function useMeta(): Meta | null {
  return useApi<Meta>("/api/meta").data;
}

export function useGithubRepo(): GithubRepo | null {
  return useApi<GithubRepo>("/api/github").data;
}

export function useHealth(): Health | null {
  return useApi<Health>("/api/health").data;
}

/** True on a server started with `serve --demo`: made-up data, nothing to capture, no commands to suggest. */
export function useDemo(): boolean {
  return useHealth()?.demo === true;
}
