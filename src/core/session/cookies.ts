/** One cookie as saved in the session file. `domain` starts with a dot for a domain cookie; without it the cookie is host-only. */
export interface StoredCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  /** Unix seconds; -1 for a cookie that lives as long as the browser session. */
  expires: number;
  secure: boolean;
  httpOnly: boolean;
}

/** The only hosts the session's cookies are ever sent to. */
export const STUDIO_URL = "https://studio.youtube.com";
export const ACCOUNTS_URL = "https://accounts.google.com";
const ALLOWED_HOSTS = new Set(["studio.youtube.com", "accounts.google.com"]);
/** The cookie domains kept in the session file. */
const KEPT_DOMAINS = new Set(["youtube.com", "studio.youtube.com", "google.com", "accounts.google.com"]);

export class CookieHostError extends Error {
  override name = "CookieHostError";
}

/** Throws unless the URL is https on one of Google's own hosts the tool talks to. */
export function assertGoogleUrl(url: string): URL {
  const u = new URL(url);
  if (u.protocol !== "https:" || !ALLOWED_HOSTS.has(u.hostname))
    throw new CookieHostError(`the session is only sent to ${[...ALLOWED_HOSTS].join(" and ")}`);
  return u;
}

const bare = (domain: string) => domain.replace(/^\./, "").toLowerCase();

/** True when a cookie with this domain goes to this host: host-only cookies need the exact host. */
export function domainMatches(cookieDomain: string, host: string): boolean {
  const h = host.toLowerCase();
  if (!cookieDomain.startsWith(".")) return h === cookieDomain.toLowerCase();
  const d = bare(cookieDomain);
  return h === d || h.endsWith(`.${d}`);
}

function pathMatches(cookiePath: string, requestPath: string): boolean {
  if (cookiePath === "/" || requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith("/") || requestPath[cookiePath.length] === "/";
}

const expired = (c: StoredCookie, nowSec: number) => c.expires !== -1 && c.expires <= nowSec;

/** Keeps only the cookies of the four domains the session needs, dropping expired ones. */
export function keepSessionCookies(cookies: readonly StoredCookie[], now = Date.now()): StoredCookie[] {
  const nowSec = Math.floor(now / 1000);
  return cookies.filter((c) => KEPT_DOMAINS.has(bare(c.domain)) && !expired(c, nowSec)).map((c) => ({ ...c }));
}

export interface SetCookieResult {
  cookie: StoredCookie;
  /** True when the header deletes the cookie (expired or Max-Age not above zero). */
  remove: boolean;
}

/** Parses one `Set-Cookie` header for a response from `url`; null when it is malformed or names another domain. */
export function parseSetCookie(header: string, url: string, now = Date.now()): SetCookieResult | null {
  const u = new URL(url);
  const [pair, ...attrs] = header.split(";");
  const eq = pair?.indexOf("=") ?? -1;
  if (!pair || eq <= 0) return null;
  const name = pair.slice(0, eq).trim();
  const value = pair.slice(eq + 1).trim();
  if (!name) return null;
  let domain = u.hostname.toLowerCase();
  let path = "/";
  let expires = -1;
  let maxAge: number | null = null;
  let secure = false;
  let httpOnly = false;
  for (const a of attrs) {
    const i = a.indexOf("=");
    const k = (i < 0 ? a : a.slice(0, i)).trim().toLowerCase();
    const v = i < 0 ? "" : a.slice(i + 1).trim();
    if (k === "domain" && v) {
      const d = bare(v);
      if (!domainMatches(`.${d}`, u.hostname)) return null;
      domain = `.${d}`;
    } else if (k === "path" && v.startsWith("/")) path = v;
    else if (k === "expires") {
      const t = Date.parse(v);
      if (!Number.isNaN(t)) expires = Math.floor(t / 1000);
    } else if (k === "max-age" && /^-?\d+$/.test(v)) maxAge = Number(v);
    else if (k === "secure") secure = true;
    else if (k === "httponly") httpOnly = true;
  }
  const nowSec = Math.floor(now / 1000);
  if (maxAge !== null) expires = maxAge <= 0 ? 0 : nowSec + maxAge;
  const remove = expires !== -1 && expires <= nowSec;
  return { cookie: { name, value, domain, path, expires, secure, httpOnly }, remove };
}

const keyOf = (c: Pick<StoredCookie, "name" | "domain" | "path">) => `${c.name}\u0000${c.domain}\u0000${c.path}`;

/**
 * The session's cookies in memory. Values never leave it except as a `Cookie` header for one of Google's own hosts,
 * and it prints as a count only.
 */
export class CookieJar {
  readonly #cookies = new Map<string, StoredCookie>();
  #changed = false;

  constructor(cookies: readonly StoredCookie[] = []) {
    for (const c of keepSessionCookies(cookies)) this.#cookies.set(keyOf(c), c);
  }

  get size(): number {
    return this.#cookies.size;
  }

  /** True after a `Set-Cookie` changed a value, added or removed a cookie. */
  get changed(): boolean {
    return this.#changed;
  }

  markSaved(): void {
    this.#changed = false;
  }

  /** Takes over every cookie of another jar (a fresher copy read from the file). */
  replaceWith(other: CookieJar): void {
    this.#cookies.clear();
    for (const c of other.export()) this.#cookies.set(keyOf(c), c);
    this.#changed = false;
  }

  /** The value of the first live cookie with this name that would go to `url`. */
  value(name: string, url: string = STUDIO_URL, now = Date.now()): string | null {
    return this.forUrl(url, now).find((c) => c.name === name)?.value ?? null;
  }

  has(name: string, url?: string, now?: number): boolean {
    return this.value(name, url, now) !== null;
  }

  /** The live cookies that go with a request to `url` (domain, path, secure and expiry checked). */
  forUrl(url: string, now = Date.now()): StoredCookie[] {
    const u = new URL(url);
    const nowSec = Math.floor(now / 1000);
    return [...this.#cookies.values()]
      .filter(
        (c) =>
          domainMatches(c.domain, u.hostname) &&
          pathMatches(c.path, u.pathname) &&
          (!c.secure || u.protocol === "https:") &&
          !expired(c, nowSec),
      )
      .sort((a, b) => b.path.length - a.path.length);
  }

  /** The `Cookie` header for a request to `url`, which must be one of Google's own hosts. */
  header(url: string, now = Date.now()): string {
    assertGoogleUrl(url);
    return this.forUrl(url, now)
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
  }

  /** Applies the `Set-Cookie` headers of a response from `url`; returns true when anything changed. */
  apply(setCookies: readonly string[], url: string, now = Date.now()): boolean {
    let changed = false;
    for (const h of setCookies) {
      const r = parseSetCookie(h, url, now);
      if (!r || !KEPT_DOMAINS.has(bare(r.cookie.domain))) continue;
      const k = keyOf(r.cookie);
      const old = this.#cookies.get(k);
      if (r.remove) {
        if (old) {
          this.#cookies.delete(k);
          changed = true;
        }
        continue;
      }
      if (!old || old.value !== r.cookie.value || old.expires !== r.cookie.expires) changed = true;
      this.#cookies.set(k, r.cookie);
    }
    if (changed) this.#changed = true;
    return changed;
  }

  /** Every value, for the redaction guard. */
  secrets(): string[] {
    return [...this.#cookies.values()].map((c) => c.value).filter((v) => v.length >= 4);
  }

  /** The cookies to write to the session file. */
  export(now = Date.now()): StoredCookie[] {
    return keepSessionCookies([...this.#cookies.values()], now);
  }

  /** The earliest expiry among the cookies that sign the requests, for `doctor`. */
  expiryOf(names: readonly string[]): number | null {
    const t = [...this.#cookies.values()]
      .filter((c) => names.includes(c.name) && c.expires !== -1)
      .map((c) => c.expires);
    return t.length ? Math.min(...t) : null;
  }

  toJSON(): { cookies: number } {
    return { cookies: this.size };
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return `CookieJar { ${this.size} cookies }`;
  }
}
