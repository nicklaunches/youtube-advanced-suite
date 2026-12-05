import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { inlineHashes, pageCsp } from "./security.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

/**
 * The dashboard build next to the running code: `dist/dashboard/` in the package, else `dashboard/out/` in a source
 * checkout. Null when neither holds an index.html.
 */
export function defaultDashboardDir(): string | null {
  for (const rel of ["../dashboard/", "../../dashboard/out/"]) {
    const dir = fileURLToPath(new URL(rel, import.meta.url));
    if (existsSync(join(dir, "index.html"))) return dir;
  }
  return null;
}

const NOT_BUILT = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Dashboard not built</title></head>
<body><h1>Dashboard not built</h1><p>The API is running. Build the dashboard with <code>npm run build:dashboard</code>
and <code>npm run build</code>, then restart <code>plaudo-yt serve</code>.</p></body></html>`;

interface CachedPage {
  mtimeMs: number;
  body: Buffer;
  csp: string;
}

/**
 * Serves a Next.js static export: `/` is index.html, an exported route such as `/video` is video.html (with or
 * without a trailing slash, query strings ignored), anything with an extension is a file under the root, and the rest
 * is 404.html with status 404. Paths that leave the root are refused.
 */
export function createStaticHandler(rootDir: string | null): (req: Request) => Response {
  const root = rootDir ? resolve(rootDir) : null;
  const pages = new Map<string, CachedPage>();

  const page = (file: string): CachedPage => {
    const mtimeMs = statSync(file).mtimeMs;
    const hit = pages.get(file);
    if (hit && hit.mtimeMs === mtimeMs) return hit;
    const body = readFileSync(file);
    const p = { mtimeMs, body, csp: pageCsp(inlineHashes(body.toString("utf8"))) };
    pages.set(file, p);
    return p;
  };

  const fileAt = (rel: string): string | null => {
    if (!root) return null;
    const full = resolve(root, rel);
    if (full !== root && !full.startsWith(root + sep)) return null;
    try {
      return statSync(full).isFile() ? full : null;
    } catch {
      return null;
    }
  };

  const send = (file: string, status: number, method: string, pathname: string): Response => {
    const ext = extname(file).toLowerCase();
    const headers = new Headers({ "Content-Type": TYPES[ext] ?? "application/octet-stream" });
    let body: Buffer;
    if (ext === ".html") {
      const p = page(file);
      body = p.body;
      headers.set("Content-Security-Policy", p.csp);
      headers.set("Cache-Control", "no-cache");
    } else {
      body = readFileSync(file);
      headers.set(
        "Cache-Control",
        pathname.startsWith("/_next/static/") ? "public, max-age=31536000, immutable" : "no-cache",
      );
    }
    headers.set("Content-Length", String(body.length));
    return new Response(method === "HEAD" ? null : new Uint8Array(body), { status, headers });
  };

  return (req) => {
    const method = req.method;
    if (method !== "GET" && method !== "HEAD")
      return new Response("method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    if (!root)
      return new Response(NOT_BUILT, {
        status: 503,
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      });
    const pathname = new URL(req.url).pathname;
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return new Response("bad request", { status: 400 });
    }
    if (decoded.includes("\0") || decoded.includes("\\") || decoded.split("/").some((s) => s === ".." || s === "."))
      return new Response("bad request", { status: 400 });
    const rel = decoded.replace(/^\/+/, "").replace(/\/+$/, "");
    const candidates = !rel ? ["index.html"] : extname(rel) ? [rel] : [`${rel}.html`, `${rel}/index.html`];
    for (const c of candidates) {
      const file = fileAt(c);
      if (file) return send(file, 200, method, pathname);
    }
    const notFound = fileAt("404.html");
    if (notFound) return send(notFound, 404, method, pathname);
    return new Response("not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  };
}
