import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { profilePaths, writeOwnerOnly } from "../browser/profile.ts";
import { SIGNING_COOKIES } from "./auth.ts";
import { CookieJar, type StoredCookie } from "./cookies.ts";

export const SESSION_FILE = "session.json";
export const SESSION_VERSION = 1;

/** What a request needs to act for one channel, taken from Studio's own request at sign-in. */
export interface ChannelSession {
  channelId: string;
  clientVersion: string | null;
  uiLanguage: string | null;
  /** Studio's `context.user` block (the channel's delegation context). */
  user: Record<string, unknown>;
  /** `x-goog-authuser`: which signed-in Google account of the browser. */
  authUser: string;
  /** `x-goog-pageid`, present for channels owned through a brand account. */
  pageId: string | null;
  /** The query string Studio's own request carried, such as `?alt=json`. */
  search: string;
  savedAt: string;
}

/** The session file as written to disk: owner-only, never logged, never in the database or an export. */
export interface SessionFileData {
  version: number;
  savedAt: string;
  rotatedAt: string | null;
  userAgent: string | null;
  /** The channel Studio showed at the last sign-in. */
  defaultChannel: string | null;
  cookies: StoredCookie[];
  channels: Record<string, ChannelSession>;
}

export class SessionFileError extends Error {
  override name = "SessionFileError";
}

export function sessionPaths(home: string, profile: string): { dir: string; file: string; lock: string } {
  const p = profilePaths(home, profile);
  return { dir: p.dir, file: join(p.dir, SESSION_FILE), lock: join(p.dir, "session.lock") };
}

export function sessionExists(home: string, profile: string): boolean {
  return existsSync(sessionPaths(home, profile).file);
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

function validCookie(c: unknown): c is StoredCookie {
  return (
    isObj(c) &&
    typeof c.name === "string" &&
    typeof c.value === "string" &&
    typeof c.domain === "string" &&
    typeof c.path === "string" &&
    typeof c.expires === "number"
  );
}

/** The parsed file, or null when there is none. A file that is not a session throws without echoing its content. */
export function readSessionFile(file: string): SessionFileData | null {
  if (!existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new SessionFileError("the session file is not valid JSON; run `plaudo-yt login` again");
  }
  if (!isObj(raw) || raw.version !== SESSION_VERSION || !Array.isArray(raw.cookies) || !isObj(raw.channels))
    throw new SessionFileError("the session file has an unknown format; run `plaudo-yt login` again");
  return {
    version: SESSION_VERSION,
    savedAt: typeof raw.savedAt === "string" ? raw.savedAt : new Date(0).toISOString(),
    rotatedAt: typeof raw.rotatedAt === "string" ? raw.rotatedAt : null,
    userAgent: typeof raw.userAgent === "string" ? raw.userAgent : null,
    defaultChannel: typeof raw.defaultChannel === "string" ? raw.defaultChannel : null,
    cookies: raw.cookies
      .filter(validCookie)
      .map((c) => ({ ...c, secure: c.secure === true, httpOnly: c.httpOnly === true })),
    channels: raw.channels as Record<string, ChannelSession>,
  };
}

/** Creates the profile folder owner-only and writes the file atomically with mode 0600. */
export function writeSessionFile(home: string, profile: string, data: SessionFileData): string {
  const { dir, file } = sessionPaths(home, profile);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(dir, 0o700);
  writeOwnerOnly(file, `${JSON.stringify(data, null, 2)}\n`);
  return file;
}

export function deleteSessionFile(home: string, profile: string): boolean {
  const { file, lock } = sessionPaths(home, profile);
  const had = existsSync(file);
  rmSync(file, { force: true });
  rmSync(lock, { force: true });
  return had;
}

/** What `doctor` and `--json` may show about a session: no cookie values, no headers. */
export interface SessionSummary {
  present: true;
  savedAt: string;
  rotatedAt: string | null;
  channels: string[];
  defaultChannel: string | null;
  cookies: number;
  /** True when the cookie that signs requests is there. */
  canSign: boolean;
  /** Earliest expiry of the signing cookies, ISO, when they have one. */
  signingCookiesExpire: string | null;
}

/** A saved session loaded in memory. It prints as a summary only. */
export class SavedSession {
  readonly home: string;
  readonly profile: string;
  readonly jar: CookieJar;
  #data: Omit<SessionFileData, "cookies">;
  #metaChanged = false;

  private constructor(home: string, profile: string, data: SessionFileData) {
    this.home = home;
    this.profile = profile;
    const { cookies, ...rest } = data;
    this.jar = new CookieJar(cookies);
    this.#data = rest;
  }

  static load(home: string, profile: string): SavedSession | null {
    const data = readSessionFile(sessionPaths(home, profile).file);
    return data ? new SavedSession(home, profile, data) : null;
  }

  /** A new session in memory from a signed-in browser; `save` writes it. */
  static create(
    home: string,
    profile: string,
    init: {
      cookies: StoredCookie[];
      userAgent: string | null;
      channel: ChannelSession;
      previous?: SavedSession | null;
    },
  ): SavedSession {
    const channels = { ...(init.previous?.channels ?? {}), [init.channel.channelId]: init.channel };
    const s = new SavedSession(home, profile, {
      version: SESSION_VERSION,
      savedAt: init.channel.savedAt,
      rotatedAt: null,
      userAgent: init.userAgent,
      defaultChannel: init.channel.channelId,
      cookies: init.cookies,
      channels,
    });
    s.#metaChanged = true;
    return s;
  }

  get file(): string {
    return sessionPaths(this.home, this.profile).file;
  }
  get savedAt(): string {
    return this.#data.savedAt;
  }
  get rotatedAt(): string | null {
    return this.#data.rotatedAt;
  }
  get userAgent(): string | null {
    return this.#data.userAgent;
  }
  get defaultChannel(): string | null {
    return this.#data.defaultChannel;
  }
  get channels(): Record<string, ChannelSession> {
    return structuredClone(this.#data.channels);
  }

  channel(channelId?: string | null): ChannelSession | null {
    const id = channelId ?? this.#data.defaultChannel ?? Object.keys(this.#data.channels)[0];
    return id ? (this.#data.channels[id] ?? null) : null;
  }

  markRotated(at: string): void {
    this.#data.rotatedAt = at;
    this.#metaChanged = true;
  }

  /** Takes the cookies and rotation time another process wrote to the file. */
  reload(): void {
    const data = readSessionFile(this.file);
    if (!data) return;
    if (!this.jar.changed) this.jar.replaceWith(new CookieJar(data.cookies));
    this.#data.rotatedAt = data.rotatedAt;
  }

  /** Writes the file when a cookie or the rotation time changed (or always with `force`). Returns true when written. */
  save(options: { force?: boolean } = {}): boolean {
    if (!options.force && !this.jar.changed && !this.#metaChanged) return false;
    writeSessionFile(this.home, this.profile, { ...this.#data, cookies: this.jar.export() });
    this.jar.markSaved();
    this.#metaChanged = false;
    return true;
  }

  summary(): SessionSummary {
    const exp = this.jar.expiryOf(SIGNING_COOKIES);
    return {
      present: true,
      savedAt: this.#data.savedAt,
      rotatedAt: this.#data.rotatedAt,
      channels: Object.keys(this.#data.channels),
      defaultChannel: this.#data.defaultChannel,
      cookies: this.jar.size,
      canSign: this.jar.has("SAPISID"),
      signingCookiesExpire: exp ? new Date(exp * 1000).toISOString() : null,
    };
  }

  toJSON(): SessionSummary {
    return this.summary();
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return `SavedSession { profile: ${this.profile}, ${this.jar.size} cookies }`;
  }
}
