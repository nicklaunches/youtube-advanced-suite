import { readConfig, writeConfig } from "../core/browser/profile.ts";
import {
  type AutoCaptureHours,
  DEFAULT_AUTO_CAPTURE_HOURS,
  isAutoCaptureHours,
  type Settings,
  type SettingsHook,
} from "../server/settings-hook.ts";
import type { Scheduler } from "./scheduler.ts";

/** The auto-capture interval in `<home>/config.json`; 6 hours when it names none or a value the tool does not offer. */
export function readAutoCaptureHours(home: string): AutoCaptureHours {
  const v = readConfig(home).autoCapture?.everyHours;
  return isAutoCaptureHours(v) ? v : DEFAULT_AUTO_CAPTURE_HOURS;
}

/** Writes the interval to config.json (owner-only), keeping every other setting. */
export function writeAutoCaptureHours(home: string, everyHours: AutoCaptureHours): void {
  const config = readConfig(home);
  writeConfig(home, { ...config, autoCapture: { ...(config.autoCapture ?? {}), everyHours } });
}

export interface SettingsServiceOptions {
  home: string;
  /** The server's scheduler; without one (or with one started with `--no-auto-capture`) nothing runs on its own. */
  scheduler?: Scheduler | null;
}

/** The settings behind the server's SettingsHook: config.json read on every call, and the scheduler's view per channel. */
export function createSettingsService(options: SettingsServiceOptions): SettingsHook {
  const get = (): Settings => ({
    autoCapture: {
      everyHours: readAutoCaptureHours(options.home),
      disabledByServer: !(options.scheduler?.enabled ?? false),
    },
  });
  return {
    available: true,
    async get() {
      return get();
    },
    async update(patch) {
      if (patch.autoCapture) writeAutoCaptureHours(options.home, patch.autoCapture.everyHours);
      return get();
    },
    async autoCapture(channelId) {
      return options.scheduler?.describe(channelId) ?? null;
    },
  };
}
