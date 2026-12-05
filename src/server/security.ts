import { createHash, randomBytes } from "node:crypto";
import type { MiddlewareHandler } from "hono";

/** The only address the server listens on. */
export const LOOPBACK = "127.0.0.1";

export function allowedHosts(port: number): string[] {
  return [`${LOOPBACK}:${port}`, `localhost:${port}`];
}

const COMMON_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
};

export const API_CSP = "default-src 'none'; frame-ancestors 'none'";

/** CSP for a dashboard page: everything from this origin, and inline scripts and styles only by their hash. */
export function pageCsp(hashes: { scripts: string[]; styles: string[] }): string {
  const q = (h: string) => `'sha256-${h}'`;
  return [
    "default-src 'self'",
    `script-src 'self'${hashes.scripts.map((h) => ` ${q(h)}`).join("")}`,
    `style-src 'self'${hashes.styles.map((h) => ` ${q(h)}`).join("")}`,
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

const INLINE_SCRIPT = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi;
const INLINE_STYLE = /<style([^>]*)>([\s\S]*?)<\/style>/gi;
const NON_JS_TYPE = /\btype=["']?(application\/(ld\+)?json|text\/x-component)["']?/i;

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("base64");

/** Hashes of the inline scripts and style blocks of an HTML document, for its CSP. */
export function inlineHashes(html: string): { scripts: string[]; styles: string[] } {
  const scripts = new Set<string>();
  const styles = new Set<string>();
  for (const m of html.matchAll(INLINE_SCRIPT)) {
    const body = m[2] ?? "";
    if (!body || NON_JS_TYPE.test(m[1] ?? "")) continue;
    scripts.add(sha256(body));
  }
  for (const m of html.matchAll(INLINE_STYLE)) if (m[2]) styles.add(sha256(m[2]));
  return { scripts: [...scripts], styles: [...styles] };
}

const STATE_CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function forbidden(reason: string): Response {
  return new Response(JSON.stringify({ error: "forbidden", reason }), {
    status: 403,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/**
 * Every request: exact Host, no CORS preflight, a foreign Origin refused on every method, browsers' cross-site and
 * same-site fetches refused on the API, and JSON bodies only on anything that changes state. Security headers go on
 * every response, refusals included.
 */
export function guard(port: () => number): MiddlewareHandler {
  return async (c, next) => {
    const res = await check(c.req.raw, port());
    if (res) c.res = res;
    else await next();
    for (const [k, v] of Object.entries(COMMON_HEADERS)) c.res.headers.set(k, v);
    for (const k of [...c.res.headers.keys()])
      if (k.toLowerCase().startsWith("access-control-")) c.res.headers.delete(k);
    if (!c.res.headers.has("Content-Security-Policy")) c.res.headers.set("Content-Security-Policy", API_CSP);
  };
}

async function check(req: Request, port: number): Promise<Response | null> {
  const host = req.headers.get("host");
  if (!host || !allowedHosts(port).includes(host.toLowerCase())) return forbidden("host");
  if (req.method === "OPTIONS") return forbidden("preflight");
  const origin = req.headers.get("origin");
  if (origin !== null && origin !== `http://${host.toLowerCase()}`) return forbidden("origin");
  const path = new URL(req.url).pathname;
  const site = req.headers.get("sec-fetch-site");
  if (path.startsWith("/api/") && (site === "cross-site" || site === "same-site")) return forbidden("fetch-site");
  if (STATE_CHANGING.has(req.method)) {
    const type = req.headers.get("content-type") ?? "";
    if (!/^application\/json\s*(;|$)/i.test(type)) return forbidden("content-type");
  }
  return null;
}

/**
 * True for a request that a page of this dashboard made with fetch: own Origin and the browser's own statement that
 * the request is same-origin. Browsers set Sec-Fetch-Site themselves and scripts cannot change it. Browsers send no
 * Origin on a same-origin GET, so a GET passes without one (a foreign Origin is refused earlier, by the guard).
 */
export function isSameOriginBrowserRequest(req: Request): boolean {
  const host = req.headers.get("host")?.toLowerCase();
  const origin = req.headers.get("origin");
  return (
    !!host &&
    (origin === `http://${host}` || (origin === null && req.method === "GET")) &&
    req.headers.get("sec-fetch-site") === "same-origin" &&
    req.headers.get("sec-fetch-mode") !== "navigate"
  );
}

/** One-time nonces for the dashboard's capture button: short-lived, single use, few at a time. */
export class NonceStore {
  readonly ttlMs: number;
  readonly max: number;
  private readonly now: () => number;
  private readonly live = new Map<string, number>();

  constructor(options: { ttlMs?: number; max?: number; now?: () => number } = {}) {
    this.ttlMs = options.ttlMs ?? 60_000;
    this.max = options.max ?? 16;
    this.now = options.now ?? Date.now;
  }

  issue(): { nonce: string; expiresAt: number } {
    this.sweep();
    while (this.live.size >= this.max) {
      const oldest = this.live.keys().next().value as string;
      this.live.delete(oldest);
    }
    const nonce = randomBytes(24).toString("base64url");
    const expiresAt = this.now() + this.ttlMs;
    this.live.set(nonce, expiresAt);
    return { nonce, expiresAt };
  }

  /** True once per issued nonce, before it expires. */
  consume(nonce: string | null | undefined): boolean {
    if (!nonce) return false;
    const exp = this.live.get(nonce);
    if (exp === undefined) return false;
    this.live.delete(nonce);
    return exp > this.now();
  }

  private sweep(): void {
    const t = this.now();
    for (const [k, exp] of this.live) if (exp <= t) this.live.delete(k);
  }
}
