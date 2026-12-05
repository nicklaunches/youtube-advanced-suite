"use client";

import { useCallback, useSyncExternalStore } from "react";
import { PRESET_STORAGE_KEY, PRESETS } from "@/lib/capture";

const listeners = new Set<() => void>();

function storedPreset(): string | null {
  try {
    const v = window.localStorage.getItem(PRESET_STORAGE_KEY);
    return v && PRESETS.some((p) => p.name === v) ? v : null;
  } catch {
    return null;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === PRESET_STORAGE_KEY || e.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The capture preset picked in Settings, kept in localStorage; null until one is picked (the server's default). */
export function useCapturePreset(): [string | null, (preset: string) => void] {
  const preset = useSyncExternalStore(subscribe, storedPreset, () => null);
  const set = useCallback((next: string) => {
    try {
      window.localStorage.setItem(PRESET_STORAGE_KEY, next);
    } catch {
      // Storage may be refused; the dialog then uses the server's default.
    }
    for (const listener of listeners) listener();
  }, []);
  return [preset, set];
}
