"use client";

import { useSyncExternalStore } from "react";
import { useApi, useHealth } from "@/hooks/use-api";
import { type CaptureInfo, enc, getJson, invalidateAll, postJson } from "@/lib/api";
import {
  type CaptureRun,
  createCaptureRuns,
  createLoginRuns,
  IDLE_LOGIN,
  IDLE_RUN,
  type LoginRun,
  type RunDeps,
} from "@/lib/capture-run";

/** The fetches and timer the page's stores run on; the first-run steps in `lib/setup.ts` use them too. */
export const runDeps: RunDeps = {
  getJson: (path, headers) => getJson(path, { fresh: true, ...(headers ? { headers } : {}) }),
  postJson,
  invalidate: invalidateAll,
  later: (fn, ms) => {
    setTimeout(fn, ms);
  },
};

/** The page's one capture run, shared by the capture dialog and every "not captured yet" state. */
export const captureRuns = createCaptureRuns(runDeps);
/** The page's one sign-in, which starts its capture again once it is done. */
export const loginRuns = createLoginRuns(runDeps, captureRuns);

export function useCaptureRun(): CaptureRun {
  return useSyncExternalStore(captureRuns.subscribe, captureRuns.get, () => IDLE_RUN);
}

export function useLoginRun(): LoginRun {
  return useSyncExternalStore(loginRuns.subscribe, loginRuns.get, () => IDLE_LOGIN);
}

/** True when this server lets the dashboard start captures; null until the server has said. */
export function useCanCapture(): boolean | null {
  const health = useHealth();
  return health ? health.capture.dashboard : null;
}

/** True when the dashboard can sign this channel in itself; null until the server has said. */
export function useCanSignIn(channelId: string | null): boolean | null {
  const health = useHealth();
  const on = health ? health.login?.dashboard === true : null;
  const info = useApi<CaptureInfo>(on && channelId ? `/api/channels/${enc(channelId)}/capture` : null);
  if (on === null) return null;
  if (!on || !channelId) return false;
  if (info.error) return false;
  return info.data ? info.data.login === true : null;
}

/** True when the page can show the notice and add a channel itself; null until the server has said. */
export function useCanAddChannel(): boolean | null {
  const health = useHealth();
  if (!health) return null;
  return health.setup?.dashboard === true && health.login?.dashboard === true;
}

/** True when the server can show and record the notice from the page; null until it has said. */
export function useCanSetUp(): boolean | null {
  const health = useHealth();
  return health ? health.setup?.dashboard === true : null;
}
