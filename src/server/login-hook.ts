/**
 * The seam between the local server and the sign-in procedure of `plaudo-yt login`. The server only knows this
 * interface; `serve` passes the implementation in (`createLoginService` in src/service). Without one, `unavailableLogin`
 * answers every call with "not available".
 */

export type LoginState =
  | "opening"
  | "waiting"
  | "choose_channel"
  | "saving"
  | "done"
  | "failed"
  | "cancelled"
  | "timed_out";

export const LOGIN_TERMINAL_STATES: readonly LoginState[] = ["done", "failed", "cancelled", "timed_out"];

/** One channel of the signed-in Google account, as the choice lists it. Studio's picture is never passed on. */
export interface LoginChoiceChannel {
  channelId: string;
  title: string | null;
  handle: string | null;
  /** Studio shows this channel in the window now. */
  shown: boolean;
  /** The stored channel this sign-in was started for. */
  requested: boolean;
  /** Already stored in the database. */
  added: boolean;
  /** `choose` accepts it. */
  pickable: boolean;
}

/**
 * Why the sign-in waits for a choice: the account manages several channels (adding a channel), Studio shows another
 * channel than the one asked for, or Studio still showed another channel after the tab was sent to the picked one.
 */
export type LoginChoiceReason = "several_channels" | "other_channel" | "not_switched";

/** What the user picks from while the sign-in is in `choose_channel`. */
export interface LoginChoice {
  reason: LoginChoiceReason;
  /** The account's channels, or null when Studio's list could not be read. */
  channels: LoginChoiceChannel[] | null;
  /** The channel Studio shows in the window now. */
  shown: { channelId: string; title: string | null };
  /** `{ action: "try_again" }` is accepted: look at the window again without navigating. */
  canTryAgain: boolean;
  /** `{ action: "add_shown" }` is accepted: keep the channel Studio shows as a new channel. */
  canAddShown: boolean;
}

/** An answer to `choose`: a listed channel, or one of the actions the choice offers. */
export type LoginAnswer = { channelId: string } | { action: "try_again" | "add_shown" };

/** A sign-in as the dashboard sees it. Every message is a fixed string chosen by the service; nothing comes from the browser. */
export interface LoginStatus {
  loginId: string;
  /** The channel the sign-in was started for; for one that adds a channel, null until Studio shows one. */
  channelId: string | null;
  /** True for a sign-in that adds a channel (`startLogin({ new: true })`). */
  newChannel?: boolean;
  state: LoginState;
  message: string;
  /** When `done`: whether Studio showed the channel the sign-in was started for. */
  sameChannel?: boolean;
  /** When `done`: whether the session file was saved. */
  sessionSaved?: boolean;
  /** When `done` after `add_shown`: the channel Studio showed, stored as a new channel. */
  addedChannelId?: string;
  /** Only in `choose_channel`. */
  choice?: LoginChoice;
  startedAt: string;
  finishedAt: string | null;
}

export type LoginErrorCode =
  | "not_available"
  | "busy"
  | "capture_running"
  | "terms_not_accepted"
  | "no_profile"
  | "not_choosing"
  | "not_listed"
  | "not_offered";

export class LoginError extends Error {
  override name = "LoginError";
  readonly code: LoginErrorCode;
  /** With `busy`: the sign-in in progress. */
  readonly loginId: string | null;
  /** With `capture_running`: the capture run that holds the profile. */
  readonly runId: number | null;
  constructor(code: LoginErrorCode, message: string, ids: { loginId?: string; runId?: number } = {}) {
    super(message);
    this.code = code;
    this.loginId = ids.loginId ?? null;
    this.runId = ids.runId ?? null;
  }
}

export type LoginStart = { channel: string } | { new: true };

export interface LoginHook {
  readonly available: boolean;
  /**
   * Starts a sign-in for a stored channel, or with `{ new: true }` one that adds the channel Studio shows on a profile
   * of its own; resolves with its id at once and goes on in the background. Throws LoginError.
   */
  startLogin(options: LoginStart): Promise<{ loginId: string }>;
  status(loginId: string): Promise<LoginStatus | null>;
  /** Asks a sign-in in progress to stop; false when the id is unknown. */
  cancel(loginId: string): Promise<boolean>;
  /**
   * Answers a sign-in that waits in `choose_channel`; resolves with its status, or null when the id is unknown. Throws
   * LoginError `not_choosing` when it waits for no choice, `not_listed` for a channel the choice does not offer, and
   * `not_offered` for an action it does not offer.
   */
  choose(loginId: string, answer: LoginAnswer): Promise<LoginStatus | null>;
}

export const unavailableLogin: LoginHook = {
  available: false,
  async startLogin() {
    throw new LoginError("not_available", "sign-in is not connected to this server");
  },
  async status() {
    return null;
  },
  async cancel() {
    return false;
  },
  async choose() {
    return null;
  },
};
