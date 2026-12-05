/**
 * The seam between the local server and the first-run steps the dashboard can take: reading the Terms-of-Service
 * notice and recording that the user accepted it. The server only knows this interface; `serve` passes the
 * implementation in (`createSetupService` in src/service). Without one, `unavailableSetup` answers "not available".
 */

/** `missing` before the notice was ever accepted here; `changed` when an earlier text of it was. */
export type TermsState = "accepted" | "missing" | "changed";

export interface SetupState {
  terms: TermsState;
  /** The notice as this version ships it, and the SHA-256 of that text that an acceptance must name. */
  notice: { text: string; sha256: string };
}

export type SetupErrorCode = "not_available" | "notice_mismatch";

export class SetupError extends Error {
  override name = "SetupError";
  readonly code: SetupErrorCode;
  constructor(code: SetupErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface SetupHook {
  readonly available: boolean;
  state(): Promise<SetupState>;
  /** Records the notice as accepted, only when `sha256` is the hash of the text that ships now. Throws SetupError. */
  acceptTerms(sha256: string): Promise<SetupState>;
}

export const unavailableSetup: SetupHook = {
  available: false,
  async state() {
    throw new SetupError("not_available", "setup is not connected to this server");
  },
  async acceptTerms() {
    throw new SetupError("not_available", "setup is not connected to this server");
  },
};
