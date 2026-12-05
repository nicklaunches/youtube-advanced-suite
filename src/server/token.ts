import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const TOKEN_FILE = "token";

export function tokenPath(home: string): string {
  return join(home, TOKEN_FILE);
}

export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

/** The per-install token, or null when the file does not exist or is empty. */
export function readToken(home: string): string | null {
  const path = tokenPath(home);
  if (!existsSync(path)) return null;
  const t = readFileSync(path, "utf8").trim();
  return t.length ? t : null;
}

/**
 * Reads the per-install token, creating it (32 random bytes, base64url, owner-only file) when missing. A token file
 * that other users can read is tightened to owner-only on POSIX systems.
 */
export function ensureToken(home: string): string {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const path = tokenPath(home);
  const existing = readToken(home);
  if (existing) {
    if (process.platform !== "win32" && (statSync(path).mode & 0o077) !== 0) chmodSync(path, 0o600);
    return existing;
  }
  const token = generateToken();
  writeFileSync(path, `${token}\n`, { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(path, 0o600);
  return token;
}

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** Constant-time comparison that does not reveal the expected length. */
export function tokenMatches(expected: string, given: string | null | undefined): boolean {
  if (!given || !expected) return false;
  return timingSafeEqual(digest(expected), digest(given));
}
