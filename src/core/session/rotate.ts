import { closeSync, mkdirSync, openSync, rmSync, statSync, writeSync } from "node:fs";
import { ACCOUNTS_URL } from "./cookies.ts";
import { type SavedSession, sessionPaths } from "./store.ts";

/** A rotation is skipped when the last one is younger than this. */
export const ROTATE_MIN_INTERVAL_MS = 10 * 60_000;
export const ROTATE_URL = `${ACCOUNTS_URL}/RotateCookies`;
const ROTATE_BODY = '[000,"-0000000000000000000"]';
/** The cookies Google's rotation endpoint reads; without them there is nothing to rotate. */
export const ROTATION_COOKIES: readonly string[] = ["__Secure-1PSID", "__Secure-1PSIDTS"];
const LOCK_STALE_MS = 60_000;

export type RotateReason = "rotated" | "disabled" | "recent" | "locked" | "missing_cookies" | "refused" | "no_answer";

export interface RotateOutcome {
  rotated: boolean;
  reason: RotateReason;
  /** HTTP status of the rotation request, when one was sent. */
  status?: number;
  /** True when Google set new cookie values. */
  changed: boolean;
  message: string;
}

export interface RotateOptions {
  fetch?: typeof fetch;
  now?: () => number;
  /** `PLAUDO_NO_ROTATE=1` or a caller that shares the session with a live browser. */
  disabled?: boolean;
  /** Ignore the 10-minute window (the lock still applies). */
  force?: boolean;
}

/** True when `PLAUDO_NO_ROTATE` turns rotation off in this environment. */
export function rotationDisabled(env: NodeJS.ProcessEnv): boolean {
  const v = env.PLAUDO_NO_ROTATE;
  return v !== undefined && v !== "" && v !== "0" && v.toLowerCase() !== "false";
}

function acquireLock(path: string, now: number): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx", 0o600);
      writeSync(fd, `${process.pid} ${new Date(now).toISOString()}\n`);
      closeSync(fd);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      try {
        if (Date.now() - statSync(path).mtimeMs < LOCK_STALE_MS) return false;
        rmSync(path, { force: true });
      } catch {
        return false;
      }
    }
  }
  return false;
}

const recent = (s: SavedSession, now: number) =>
  !!s.rotatedAt && now - Date.parse(s.rotatedAt) < ROTATE_MIN_INTERVAL_MS && now >= Date.parse(s.rotatedAt);

/**
 * Asks Google to refresh the short-lived sign-in cookies, the way the browser does in the background, and merges the
 * new values into the session file. Skipped when rotated less than ten minutes ago, when another process holds the
 * lock, or when the session lacks the cookies the endpoint reads. Behaviour against Google is not verified over days.
 */
export async function rotateCookies(session: SavedSession, options: RotateOptions = {}): Promise<RotateOutcome> {
  const now = options.now ?? Date.now;
  if (options.disabled)
    return { rotated: false, reason: "disabled", changed: false, message: "cookie rotation is turned off" };
  if (!options.force && recent(session, now()))
    return { rotated: false, reason: "recent", changed: false, message: "rotated less than ten minutes ago" };
  const missing = ROTATION_COOKIES.filter((n) => !session.jar.has(n, ROTATE_URL, now()));
  if (missing.length)
    return {
      rotated: false,
      reason: "missing_cookies",
      changed: false,
      message: `nothing to rotate: the session has no ${missing.join(" or ")} cookie`,
    };
  const { dir, lock } = sessionPaths(session.home, session.profile);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!acquireLock(lock, now()))
    return { rotated: false, reason: "locked", changed: false, message: "another process is rotating the cookies" };
  try {
    session.reload();
    if (!options.force && recent(session, now()))
      return { rotated: false, reason: "recent", changed: false, message: "another process rotated just now" };
    let res: Response;
    try {
      res = await (options.fetch ?? fetch)(ROTATE_URL, {
        method: "POST",
        redirect: "manual",
        headers: {
          "content-type": "application/json",
          cookie: session.jar.header(ROTATE_URL, now()),
          ...(session.userAgent ? { "user-agent": session.userAgent } : {}),
        },
        body: ROTATE_BODY,
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      return { rotated: false, reason: "no_answer", changed: false, message: "the rotation request got no answer" };
    }
    await res.arrayBuffer().catch(() => undefined);
    const changed = session.jar.apply(res.headers.getSetCookie(), ROTATE_URL, now());
    if (res.status !== 200) {
      session.save();
      return {
        rotated: false,
        reason: "refused",
        status: res.status,
        changed,
        message: `Google answered the rotation with HTTP ${res.status}`,
      };
    }
    session.markRotated(new Date(now()).toISOString());
    session.save();
    return {
      rotated: true,
      reason: "rotated",
      status: 200,
      changed,
      message: changed ? "cookies rotated" : "rotation answered, no cookie changed",
    };
  } finally {
    rmSync(lock, { force: true });
  }
}
