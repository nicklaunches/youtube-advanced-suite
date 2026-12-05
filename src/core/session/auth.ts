import { createHash } from "node:crypto";

/** The cookie behind each part of the `authorization` header Studio's own pages send. */
const PARTS: readonly (readonly [scheme: string, cookie: string])[] = [
  ["SAPISIDHASH", "SAPISID"],
  ["SAPISID1PHASH", "__Secure-1PAPISID"],
  ["SAPISID3PHASH", "__Secure-3PAPISID"],
];

/** The cookies the header is computed from; without `SAPISID` no request can be signed. */
export const SIGNING_COOKIES: readonly string[] = PARTS.map(([, c]) => c);

/**
 * The `authorization` header for a request from `origin`: for each available cookie, `<scheme> <ts>_<sha1>` where the
 * SHA-1 is over `"<ts> <cookie value> <origin>"` and `ts` is Unix seconds. Null when `SAPISID` is missing.
 */
export function sapisidHash(
  value: (cookieName: string) => string | null,
  origin: string,
  nowMs: number,
): string | null {
  if (!value("SAPISID")) return null;
  const ts = Math.floor(nowMs / 1000);
  const parts: string[] = [];
  for (const [scheme, cookie] of PARTS) {
    const v = value(cookie);
    if (v) parts.push(`${scheme} ${ts}_${createHash("sha1").update(`${ts} ${v} ${origin}`).digest("hex")}`);
  }
  return parts.join(" ");
}
