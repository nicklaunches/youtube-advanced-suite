"use client";

import { useEffect } from "react";
import { useHealth } from "@/hooks/use-api";
import { captureRuns } from "@/hooks/use-capture-run";
import { useChannel } from "@/hooks/use-channel";
import { type CaptureInfo, enc, getJson } from "@/lib/api";
import { isRunBusy } from "@/lib/capture-run";

const WATCH_MS = 5000;

/**
 * Watches the selected channel for a capture the page did not start (a `plaudo-yt capture` in a terminal, an
 * automatic capture) and follows it in the page's capture store, so the top bar, the progress line and the views show
 * it as their own. It asks every 5 seconds, only while the tab is visible and the page follows no run itself. Not on
 * the demo server, which never captures.
 */
export function useActiveRunWatch(): void {
  const { channel } = useChannel();
  const health = useHealth();
  const channelId = channel?.id ?? null;
  const on = channelId !== null && health !== null && health.demo !== true;

  useEffect(() => {
    if (!on || channelId === null) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let looking = false;
    const visible = () => document.visibilityState === "visible";

    const look = async () => {
      timer = null;
      if (stopped || looking || !visible()) return;
      looking = true;
      try {
        if (!isRunBusy(captureRuns.get())) {
          const info = await getJson<CaptureInfo>(`/api/channels/${enc(channelId)}/capture`, { fresh: true });
          if (!stopped && info.activeRun) captureRuns.adopt(info.activeRun.runId, channelId);
        }
      } catch {
        // The next look asks again.
      } finally {
        looking = false;
      }
      if (!stopped && visible() && timer === null) timer = setTimeout(look, WATCH_MS);
    };
    const onVisibility = () => {
      if (visible() && timer === null) void look();
    };

    document.addEventListener("visibilitychange", onVisibility);
    void look();
    return () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [on, channelId]);
}
