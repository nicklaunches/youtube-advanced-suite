/**
 * The seam between the local server and the capture engine. The server only knows this interface; `serve` passes the
 * engine's implementation in (`createCaptureService` in src/service). Without one, `unavailableCapture` answers every
 * call with "not available".
 */

export interface CaptureOptions {
  /** Channel id or alias. */
  channel: string;
  /** Sweep preset, as the CLI's `capture --preset`. */
  preset?: string;
  /** Only these videos. */
  videos?: string[];
  /** The newest n videos, when `videos` is not given. */
  latest?: number;
}

export type CaptureState =
  | "planned"
  | "running"
  | "done"
  | "partial"
  | "failed"
  | "cancelled"
  | "needs_login"
  | "unknown";

export interface CaptureStatus {
  runId: number;
  state: CaptureState;
  /** Finished and planned task counts, when the engine knows them. */
  progress?: { done: number; total: number };
  message?: string;
}

export type CaptureErrorCode = "not_available" | "busy" | "invalid_options";

export class CaptureError extends Error {
  override name = "CaptureError";
  readonly code: CaptureErrorCode;
  /** With `busy`: the run in progress, when a capture is what holds the engine. */
  readonly runId: number | null;
  constructor(code: CaptureErrorCode, message: string, runId: number | null = null) {
    super(message);
    this.code = code;
    this.runId = runId;
  }
}

/** How the next capture of a channel would run, for the dashboard's capture dialog. Holds no secret. */
export interface CaptureSetup {
  /** How the next run would reach Studio: "http" (the default: the saved session, no browser window; without one the run needs a sign-in), "browser" (the profile's Chrome), "cdp" (a Chrome given with --cdp), "auto" (session first, browser if it fails). */
  mode: "http" | "browser" | "cdp" | "auto";
  /** The saved session of the channel's profile, without any cookie or header value; null when none is saved. */
  session: { savedAt: string; refreshedAt: string | null; hasChannel: boolean; canSign: boolean } | null;
  maxRequests: number;
  delayMs: number;
  jitterMs: number;
  /** Whether the notice as shipped now is accepted in the data folder: `changed` when an earlier text was accepted. */
  terms?: "accepted" | "missing" | "changed";
}

export interface CaptureHook {
  /** False when no engine is connected; the dashboard then hides its button. */
  readonly available: boolean;
  /** Starts a run and resolves once it has an id; the run goes on in the background. Throws CaptureError. */
  startCapture(options: CaptureOptions): Promise<{ runId: number }>;
  /** Live state of a run this hook started, or null when it does not know the run. */
  status(runId: number): Promise<CaptureStatus | null>;
  /** Read-only: how the next run of the channel would go, or null for an unknown channel. Never contacts Studio. */
  describe?(channelId: string): Promise<CaptureSetup | null>;
}

export const unavailableCapture: CaptureHook = {
  available: false,
  async startCapture() {
    throw new CaptureError("not_available", "capture is not connected to this server");
  },
  async status() {
    return null;
  },
};
