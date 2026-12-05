"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect } from "react";
import { legacyVideoHref, type ParamPatch, patchHref, videoLinkHref, viewHref } from "@/lib/nav";

export function useParam(name: string): string | null {
  return useSearchParams().get(name);
}

/** Replaces query parameters of the current view (null or "" removes one) without a history entry or a scroll. */
export function useSetParams(): (patch: ParamPatch) => void {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  return useCallback(
    (patch) => router.replace(patchHref(pathname, search, patch), { scroll: false }),
    [router, pathname, search],
  );
}

/** A link to another view that keeps the channel and period. */
export function useHref(): (path: string, extra?: ParamPatch) => string {
  const search = useSearchParams();
  return useCallback((path, extra = {}) => viewHref(search, path, extra), [search]);
}

/**
 * The link of one of the channel's videos on this page: the video's tab that matches the view (Retention, Traffic or
 * Comments, else Summary), remembering the view so the video's back pill returns to it. Every own-video link uses it.
 */
export function useVideoHref(): (id: string) => string {
  const pathname = usePathname();
  const search = useSearchParams();
  return useCallback((id) => videoLinkHref(pathname, search, id), [pathname, search]);
}

/**
 * Sends an old one-video address (`/retention?id=`, `/traffic?id=`) to the video's matching tab, replacing the history
 * entry so Back does not return to the redirect. True while the page is on its way there.
 */
export function useLegacyVideoRedirect(): boolean {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const target = legacyVideoHref(pathname, search);
  useEffect(() => {
    if (target) router.replace(target);
  }, [router, target]);
  return target !== null;
}
