"use client";

import { useCallback, useSyncExternalStore } from "react";
import { THEME_STORAGE_KEY, type ThemeMode } from "@/lib/theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";
const listeners = new Set<() => void>();
let detach: (() => void) | null = null;

function storedMode(): ThemeMode {
  try {
    const v = window.localStorage.getItem(THEME_STORAGE_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

function apply(mode: ThemeMode): void {
  const dark = mode === "dark" || (mode === "system" && window.matchMedia(DARK_QUERY).matches);
  document.documentElement.classList.toggle("dark", dark);
}

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!detach) {
    const mq = window.matchMedia(DARK_QUERY);
    const onScheme = () => {
      if (storedMode() === "system") {
        apply("system");
        emit();
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key !== THEME_STORAGE_KEY && e.key !== null) return;
      apply(storedMode());
      emit();
    };
    mq.addEventListener("change", onScheme);
    window.addEventListener("storage", onStorage);
    detach = () => {
      mq.removeEventListener("change", onScheme);
      window.removeEventListener("storage", onStorage);
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && detach) {
      detach();
      detach = null;
    }
  };
}

function snapshot(): string {
  return `${storedMode()}:${document.documentElement.classList.contains("dark") ? "dark" : "light"}`;
}

export interface ThemeState {
  /** What the user picked; "system" follows the operating system. */
  mode: ThemeMode;
  /** What is on screen now. */
  resolved: "light" | "dark";
  setMode: (mode: ThemeMode) => void;
}

/** Light, dark or system, stored in localStorage and shown as the `dark` class on <html>. */
export function useTheme(): ThemeState {
  const snap = useSyncExternalStore(subscribe, snapshot, () => "system:light");
  const [mode, resolved] = snap.split(":") as [ThemeMode, "light" | "dark"];
  const setMode = useCallback((next: ThemeMode) => {
    try {
      if (next === "system") window.localStorage.removeItem(THEME_STORAGE_KEY);
      else window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Storage may be refused; the choice then lasts for this page only.
    }
    apply(next);
    emit();
  }, []);
  return { mode, resolved, setMode };
}
