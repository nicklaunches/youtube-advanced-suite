/**
 * The seam between the local server and the tool's settings in `<home>/config.json`, and the automatic captures they
 * steer. The server only knows this interface; `serve` passes the implementation in (`createSettingsService` in
 * src/service). Without one, `unavailableSettings` answers "not available".
 */

/** How often automatic captures run, in hours; 0 turns them off. */
export const AUTO_CAPTURE_HOURS = [0, 6, 12, 24] as const;
export type AutoCaptureHours = (typeof AUTO_CAPTURE_HOURS)[number];
/** The interval when config.json names none. */
export const DEFAULT_AUTO_CAPTURE_HOURS: AutoCaptureHours = 6;

export function isAutoCaptureHours(x: unknown): x is AutoCaptureHours {
  return (AUTO_CAPTURE_HOURS as readonly unknown[]).includes(x);
}

export interface Settings {
  autoCapture: {
    everyHours: AutoCaptureHours;
    /** True when this server runs no automatic captures whatever the setting (`serve --no-auto-capture`). */
    disabledByServer: boolean;
  };
}

export interface SettingsPatch {
  autoCapture?: { everyHours: AutoCaptureHours };
}

/**
 * Where a channel's automatic captures stand. `off`: the setting is 0 (`setting`), the server was started with
 * `--no-auto-capture` (`server`) or the channel has no profile (`no_profile`). `paused`: the notice is not accepted
 * (`terms`), or the profile has no saved session for the channel or a scheduled run ended needing a sign-in and no
 * sign-in or capture has worked since (`signed_out`). `scheduled`: the next run starts at `nextAt` (in the past when
 * it waits for a free moment), later than usual after repeated failures (`failures`).
 */
export interface AutoCaptureState {
  everyHours: AutoCaptureHours;
  status: "off" | "paused" | "scheduled";
  reason: "setting" | "server" | "no_profile" | "terms" | "signed_out" | "failures" | null;
  nextAt: string | null;
  /** Scheduled runs in a row that failed since the last finished run. */
  failures: number;
}

export type SettingsErrorCode = "not_available";

export class SettingsError extends Error {
  override name = "SettingsError";
  readonly code: SettingsErrorCode;
  constructor(code: SettingsErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface SettingsHook {
  readonly available: boolean;
  get(): Promise<Settings>;
  /** Writes the given settings to config.json, keeping the others; the scheduler reads them on its next tick. */
  update(patch: SettingsPatch): Promise<Settings>;
  /** Read-only: the channel's automatic captures, or null for an unknown channel. */
  autoCapture?(channelId: string): Promise<AutoCaptureState | null>;
}

export const unavailableSettings: SettingsHook = {
  available: false,
  async get() {
    throw new SettingsError("not_available", "settings are not connected to this server");
  },
  async update() {
    throw new SettingsError("not_available", "settings are not connected to this server");
  },
};
