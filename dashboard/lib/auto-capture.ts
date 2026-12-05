import type { AutoCaptureState, Settings } from "./api.ts";

/**
 * The Auto-capture setting and one channel's automatic captures as the Settings menu and the capture dialog word them.
 * No React and no DOM here, so the root test suite covers it.
 */

export const AUTO_CAPTURE_CHOICES: { hours: number; label: string }[] = [
  { hours: 0, label: "Off" },
  { hours: 6, label: "Every 6 hours" },
  { hours: 12, label: "Every 12 hours" },
  { hours: 24, label: "Every 24 hours" },
];

export const AUTO_CAPTURE_NOTE = "Runs a Quick capture while this dashboard is running.";

/** Why the setting cannot be changed from the page, or null when it can. */
export function autoCaptureLock(o: { settingsDashboard: boolean; disabledByServer: boolean }): string | null {
  if (o.disabledByServer) return "Off for this server: it was started with --no-auto-capture.";
  if (!o.settingsDashboard) return "This server was started with --no-capture-button, so the setting is read-only.";
  return null;
}

/** "in a few minutes", "in about 1 h", "in about 5 h". */
function inAbout(ms: number): string {
  const hours = Math.round(ms / (60 * 60 * 1000));
  if (hours < 1) return "in a few minutes";
  return `in about ${hours} h`;
}

/** The capture dialog's line for one channel, for example "Next automatic capture in about 5 h"; null without one. */
export function autoCaptureText(state: AutoCaptureState | null | undefined, now: number = Date.now()): string | null {
  if (!state) return null;
  if (state.status === "off") {
    if (state.reason === "server") return "Auto-capture is off for this server.";
    if (state.reason === "no_profile") return "Auto-capture skips this channel: it has no profile to capture with.";
    return "Auto-capture is off";
  }
  if (state.status === "paused") {
    if (state.reason === "terms") return "Auto-capture waits until the notice is accepted.";
    return "Auto-capture is paused until you sign in again.";
  }
  const at = state.nextAt ? new Date(state.nextAt).getTime() : Number.NaN;
  const when = Number.isNaN(at) ? "soon" : inAbout(at - now);
  const next = `Next automatic capture ${when}`;
  return state.reason === "failures" ? `${next}, waiting longer after ${state.failures} failed runs` : next;
}

/** How a run's trigger reads in History and the top bar: the scheduler's runs say "automatic". */
export function triggerText(trigger: string): string {
  return trigger === "schedule" ? "automatic" : trigger;
}

export interface SettingsDeps {
  postJson<T>(path: string, body: unknown, headers?: Record<string, string>): Promise<T>;
  putJson<T>(path: string, body: unknown, headers?: Record<string, string>): Promise<T>;
  invalidate(): void;
}

/** Saves the Auto-capture interval through a one-time nonce, as captures do, then refreshes every view. */
export async function saveAutoCapture(deps: SettingsDeps, everyHours: number): Promise<Settings> {
  const { nonce } = await deps.postJson<{ nonce: string }>("/api/capture/nonce", {});
  const saved = await deps.putJson<Settings>(
    "/api/settings",
    { autoCapture: { everyHours } },
    { "X-Capture-Nonce": nonce },
  );
  deps.invalidate();
  return saved;
}
