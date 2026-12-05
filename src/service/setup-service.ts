import { recordTermsAcceptance, termsNotice, termsState } from "../core/browser/terms.ts";
import { SetupError, type SetupHook, type SetupState } from "../server/setup-hook.ts";
import type { Db } from "../storage/db.ts";

export interface SetupServiceOptions {
  db: Db;
  home: string;
  toolVersion: string;
  now?: () => number;
}

/**
 * The first-run steps behind the server's SetupHook: the notice and its state, and accepting it with the same writes
 * as `plaudo-yt init` (config.json, owner-only, and the database's meta table). It accepts only the hash of the text
 * that ships now, and only when asked: nothing here accepts on its own.
 */
export function createSetupService(options: SetupServiceOptions): SetupHook {
  const state = (): SetupState => ({ terms: termsState(options.home), notice: termsNotice() });
  return {
    available: true,
    async state() {
      return state();
    },
    async acceptTerms(sha256) {
      const notice = termsNotice();
      if (sha256 !== notice.sha256)
        throw new SetupError("notice_mismatch", "this is not the notice this version ships; load it again and read it");
      if (termsState(options.home) !== "accepted") {
        const acceptedAt = new Date(options.now?.() ?? Date.now()).toISOString();
        recordTermsAcceptance(options.home, options.db, { acceptedAt, toolVersion: options.toolVersion });
      }
      return state();
    },
  };
}
