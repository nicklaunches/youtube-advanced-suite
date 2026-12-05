// Runs playwright-core in a worker thread. Ending the worker drops the debugging connection without asking the browser
// to close anything, which `Browser.close()` on an attached browser would risk.

import { parentPort } from "node:worker_threads";
import { gunzipSync } from "node:zlib";
import { type Browser, chromium, type Page, type Request } from "playwright-core";
import { closeAction } from "./tab-policy.ts";
import { isSignInUrl } from "./urls.ts";

let browser: Browser | null = null;
const pages = new Map<number, Page>();
let nextPage = 1;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function pageOf(id: number): Page {
  const p = pages.get(id);
  if (!p) throw new Error(`page ${id} is not open`);
  return p;
}

function recorded(r: Request) {
  const buf = r.postDataBuffer() ?? Buffer.alloc(0);
  const gz = buf[0] === 0x1f && buf[1] === 0x8b;
  return { url: r.url(), headers: r.headers(), body: (gz ? gunzipSync(buf) : buf).toString("utf8") };
}

const ops: Record<string, (...args: never[]) => unknown> = {
  async connect(cdpUrl: string, timeoutMs: number) {
    browser = await chromium.connectOverCDP(cdpUrl, { timeout: timeoutMs });
    if (!browser.contexts()[0]) throw new Error("the browser has no default context");
    return { version: browser.version() };
  },
  async newPage() {
    const context = browser?.contexts()[0];
    if (!context) throw new Error("not connected");
    const page = await context.newPage();
    const id = nextPage++;
    pages.set(id, page);
    page.on("close", () => pages.delete(id));
    return id;
  },
  async goto(id: number, url: string, timeoutMs: number) {
    const page = pageOf(id);
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    return page.url();
  },
  url(id: number) {
    return pageOf(id).url();
  },
  async record(id: number, url: string, pathPart: string, timeoutMs: number) {
    const page = pageOf(id);
    let settled = false;
    const request = page
      .waitForRequest((r) => r.method() === "POST" && r.url().includes(pathPart), { timeout: timeoutMs })
      .then((r) => recorded(r));
    request.catch(() => {});
    const signIn = (async () => {
      const deadline = Date.now() + timeoutMs;
      while (!settled && Date.now() < deadline) {
        if (isSignInUrl(page.url())) return null;
        await sleep(400);
      }
      return await new Promise<null>(() => {});
    })();
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
      const req = await Promise.race([request, signIn]);
      return { request: req, finalUrl: page.url() };
    } finally {
      settled = true;
    }
  },
  async fetch(id: number, url: string, headers: Record<string, string>, body: string) {
    return await pageOf(id).evaluate(
      async ({ url, headers, body }) => {
        const r = await fetch(url, { method: "POST", headers, body, credentials: "include" });
        return { status: r.status, text: await r.text() };
      },
      { url, headers, body },
    );
  },
  async get(id: number, url: string, timeoutMs: number) {
    return await pageOf(id).evaluate(
      async ({ url, timeoutMs }) => {
        const r = await fetch(url, { method: "GET", credentials: "include", signal: AbortSignal.timeout(timeoutMs) });
        return { status: r.status, text: await r.text() };
      },
      { url, timeoutMs },
    );
  },
  async cookies(id: number, urls: string[]) {
    const list = await pageOf(id).context().cookies(urls);
    return list.map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path,
      expires: c.expires,
      secure: c.secure,
      httpOnly: c.httpOnly,
    }));
  },
  async evaluate(id: number, expression: string) {
    return await pageOf(id).evaluate(expression);
  },
  async closePage(id: number) {
    const page = pages.get(id);
    pages.delete(id);
    if (!page || page.isClosed()) return;
    const others = page
      .context()
      .pages()
      .filter((p) => p !== page && !p.isClosed()).length;
    if (closeAction(others) === "blank") await page.goto("about:blank").catch(() => {});
    else await page.close();
  },
};

parentPort?.on("message", async (msg: { id: number; op: string; args: never[] }) => {
  try {
    const fn = ops[msg.op];
    if (!fn) throw new Error(`unknown op ${msg.op}`);
    const value = await fn(...msg.args);
    parentPort?.postMessage({ id: msg.id, ok: true, value });
  } catch (e) {
    parentPort?.postMessage({
      id: msg.id,
      ok: false,
      error: e instanceof Error ? e.message.split("\n")[0] : String(e),
    });
  }
});
