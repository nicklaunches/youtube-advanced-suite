import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { profilePaths } from "../core/browser/profile.ts";

export type ProfileUse = "capture" | "login";

/** The file in a profile's folder that says which process holds the profile. */
export const PROFILE_LOCK_FILE = "profile.lock";

/** A lock file older than this is taken over even when its pid runs, since a pid can be reused after a crash. */
export const PROFILE_LOCK_MAX_AGE_MS = 24 * 60 * 60_000;

export interface ProfileLockRecord {
  pid: number;
  use: ProfileUse;
  since: string;
}

export function profileLockPath(home: string, profile: string): string {
  return join(profilePaths(home, profile).dir, PROFILE_LOCK_FILE);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The record in a profile's lock file while a live process holds it; null when there is none or it is stale. */
export function readProfileLock(home: string, profile: string, now = Date.now()): ProfileLockRecord | null {
  let record: Partial<ProfileLockRecord>;
  try {
    record = JSON.parse(readFileSync(profileLockPath(home, profile), "utf8")) as Partial<ProfileLockRecord>;
  } catch {
    return null;
  }
  if (typeof record.pid !== "number" || !Number.isInteger(record.pid) || record.pid <= 0) return null;
  if (!alive(record.pid)) return null;
  const since = Date.parse(String(record.since));
  if (Number.isFinite(since) && now - since > PROFILE_LOCK_MAX_AGE_MS) return null;
  return { pid: record.pid, use: record.use === "login" ? "login" : "capture", since: String(record.since) };
}

/**
 * Takes the profile's lock file for this process. It is created only when no live process holds it; a stale one
 * (unreadable, its process gone, or older than a day) is replaced. Returns the release function, which removes the
 * file only while it is still this holder's, or null when another holder has the profile.
 */
export function takeProfileLockFile(home: string, profile: string, use: ProfileUse): (() => void) | null {
  const paths = profilePaths(home, profile);
  mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
  const path = join(paths.dir, PROFILE_LOCK_FILE);
  const record: ProfileLockRecord = { pid: process.pid, use, since: new Date().toISOString() };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(path, `${JSON.stringify(record)}\n`, { flag: "wx", mode: 0o600 });
      if (process.platform !== "win32") chmodSync(path, 0o600);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      if (readProfileLock(home, profile) !== null) return null;
      rmSync(path, { force: true });
      continue;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      try {
        const held = JSON.parse(readFileSync(path, "utf8")) as Partial<ProfileLockRecord>;
        if (held.pid === record.pid && held.since === record.since && held.use === record.use)
          rmSync(path, { force: true });
      } catch {
        // Already gone.
      }
    };
  }
  return null;
}

/**
 * Which Chrome profile a capture or a sign-in is using. A capture and a sign-in never run on the same profile at once:
 * both may open the profile's window and both write its session file. Given the data folder, the lock is also a file in
 * the profile's folder (`profile.lock`, the holder's pid inside), so another process, such as a `plaudo-yt capture` in
 * a terminal or a second server, cannot take the profile while this one holds it.
 */
export class ProfileLock {
  readonly #held = new Map<string, ProfileUse>();
  readonly #home: string | null;

  constructor(home: string | null = null) {
    this.#home = home;
  }

  holder(profile: string): ProfileUse | null {
    return this.#held.get(profile) ?? null;
  }

  /** Takes the profile for `use`; returns the release function, or null when the profile is already taken. */
  take(profile: string, use: ProfileUse): (() => void) | null {
    if (this.#held.has(profile)) return null;
    const releaseFile = this.#home ? takeProfileLockFile(this.#home, profile, use) : () => {};
    if (!releaseFile) return null;
    this.#held.set(profile, use);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      releaseFile();
      if (this.#held.get(profile) === use) this.#held.delete(profile);
    };
  }
}
