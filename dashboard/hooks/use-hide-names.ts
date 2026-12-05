"use client";

import { useCallback, useSyncExternalStore } from "react";
import { HIDE_NAMES_STORAGE_KEY } from "@/lib/comments";

const listeners = new Set<() => void>();

function stored(): boolean {
  try {
    return window.localStorage.getItem(HIDE_NAMES_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === HIDE_NAMES_STORAGE_KEY || e.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Whether commenter names are hidden (shown as "Viewer"), picked in Settings and kept in localStorage. */
export function useHideNames(): [boolean, (hide: boolean) => void] {
  const hide = useSyncExternalStore(subscribe, stored, () => false);
  const set = useCallback((next: boolean) => {
    try {
      if (next) window.localStorage.setItem(HIDE_NAMES_STORAGE_KEY, "1");
      else window.localStorage.removeItem(HIDE_NAMES_STORAGE_KEY);
    } catch {
      // Storage may be refused; names then stay as they are.
    }
    for (const listener of listeners) listener();
  }, []);
  return [hide, set];
}
