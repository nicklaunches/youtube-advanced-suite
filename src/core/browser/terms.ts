import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Db } from "../../storage/db.ts";
import { setMeta } from "../../storage/runs.ts";
import { readConfig, writeConfig } from "./profile.ts";

/** TERMS-NOTICE.md ships at the package root, next to README.md, in the source tree and in the npm package alike. */
export function termsNotice(): { text: string; sha256: string } {
  const text = readFileSync(new URL("../../../TERMS-NOTICE.md", import.meta.url), "utf8");
  return { text, sha256: createHash("sha256").update(text).digest("hex") };
}

/** True when the notice as shipped now was accepted in this data folder. */
export function termsAccepted(home: string): boolean {
  const c = readConfig(home);
  return !!c.termsAcceptedAt && c.termsSha256 === termsNotice().sha256;
}

/** `missing` before the first `init`; `changed` when the notice was accepted, but a different text than ships now. */
export function termsState(home: string): "accepted" | "missing" | "changed" {
  const c = readConfig(home);
  if (!c.termsAcceptedAt || !c.termsSha256) return "missing";
  return c.termsSha256 === termsNotice().sha256 ? "accepted" : "changed";
}

/** What to tell the user when the notice is not accepted in this data folder. */
export function termsMessage(home: string): string {
  return termsState(home) === "changed"
    ? "the notice changed since you accepted it: run `plaudo-yt init` to read and accept it again"
    : "run `plaudo-yt init` first and accept the notice";
}

/**
 * Records the notice as shipped now as accepted at `acceptedAt`: in `<home>/config.json` (owner-only, keeping its
 * other settings) and in the database's meta table. `plaudo-yt init` and the dashboard's first-run step both use it.
 */
export function recordTermsAcceptance(
  home: string,
  db: Db,
  o: { acceptedAt: string; toolVersion: string; chromePath?: string | null },
): void {
  const { sha256 } = termsNotice();
  writeConfig(home, {
    ...readConfig(home),
    ...(o.chromePath ? { chromePath: o.chromePath } : {}),
    termsAcceptedAt: o.acceptedAt,
    termsSha256: sha256,
    toolVersion: o.toolVersion,
  });
  setMeta(db, "terms_accepted_at", o.acceptedAt);
  setMeta(db, "terms_sha256", sha256);
}
