/**
 * Regenerates the dashboard screenshots in docs/screenshots from the demo server's invented data. It starts
 * `plaudo-yt serve --demo` on a free port with a temporary home (the server builds its own demo database), opens
 * the views in the installed Google Chrome (headless, with a throwaway profile) on a retina laptop viewport, writes
 * one PNG per shot, removes PNGs it no longer makes, and stops the server. It fails when a page logs an error,
 * breaks the Content-Security-Policy or an API call fails.
 *
 *   npm run build:dashboard && npm run screenshots [-- --out docs/screenshots] [--chrome <path>]
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { findChrome } from "../src/core/browser/chrome.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CHANNEL = "hollowshaft";
const BEST = "FakeVid1018";
const NEWEST = "FakeVid1001";
const LAPTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

const { values } = parseArgs({
  options: {
    out: { type: "string", default: "docs/screenshots" },
    chrome: { type: "string" },
  },
});

type Scheme = "light" | "dark";

interface Shot {
  /** File name without ".png". */
  name: string;
  path: string;
  scheme: Scheme;
  phone?: boolean;
  /** Viewport height in CSS pixels, for a view whose main content needs more than the laptop's 900. */
  height?: number;
  /** Opens an overlay before the picture. */
  open?: (page: Page) => Promise<void>;
}

const q = (path: string, params: Record<string, string> = {}) =>
  `${path}?${new URLSearchParams({ channel: CHANNEL, days: "28", ...params })}`;

const SHOTS: Shot[] = [
  { name: "overview", path: q("/"), scheme: "light", height: 1560 },
  { name: "overview-dark", path: q("/"), scheme: "dark", height: 860 },
  { name: "overview-phone", path: q("/"), scheme: "light", phone: true },
  { name: "traffic", path: q("/traffic", { source: "YT_SEARCH" }), scheme: "light", height: 1500 },
  { name: "retention-list", path: q("/retention"), scheme: "light" },
  {
    name: "retention",
    path: q("/video", { id: BEST, tab: "retention", from: "retention" }),
    scheme: "light",
    height: 1120,
  },
  { name: "video", path: q("/video", { id: BEST }), scheme: "light" },
  { name: "audience", path: q("/audience"), scheme: "light", height: 870 },
  { name: "comments", path: q("/comments"), scheme: "light" },
  { name: "history", path: q("/history"), scheme: "light", height: 790 },
  { name: "theme-menu", path: q("/"), scheme: "light", open: openThemeMenu },
];

/** Views opened only to check them for errors, in light and dark, without a picture. */
const CHECK_ONLY = [
  q("/video", { id: BEST, tab: "traffic", from: "traffic", source: "YT_SEARCH" }),
  q("/video", { id: BEST, tab: "comments", from: "comments" }),
  q("/video", { id: BEST, tab: "history", from: "history" }),
  q("/video", { id: NEWEST, tab: "retention", from: "retention" }),
  q("/video", { id: NEWEST }),
  "/?channel=wobbly-table",
  "/traffic?channel=wobbly-table",
  "/audience?channel=wobbly-table",
  "/comments?channel=wobbly-table",
];

/** The few DOM globals the in-page functions below use; this script is type-checked without the DOM library. */
declare const document: {
  querySelector(selector: string): unknown;
  querySelectorAll(selector: string): ArrayLike<{ querySelector(selector: string): unknown }>;
  documentElement: { scrollWidth: number; scrollHeight: number };
  addEventListener(
    type: "securitypolicyviolation",
    listener: (e: { violatedDirective: string; blockedURI: string; sample: string }) => void,
  ): void;
};
declare const window: { innerWidth: number; __csp?: string[] };

/** Runs in the page; Playwright passes these functions over the DevTools protocol, which the CSP does not govern. */
const IN_PAGE = {
  collectCsp: () => {
    const events: string[] = [];
    window.__csp = events;
    document.addEventListener("securitypolicyviolation", (e) =>
      events.push(`${e.violatedDirective} ${e.blockedURI || "inline"} ${e.sample}`),
    );
  },
  cspEvents: () => window.__csp ?? [],
  ready: () =>
    document.querySelectorAll("h1").length === 1 &&
    !document.querySelector("#main [aria-busy=true]") &&
    Array.from(document.querySelectorAll(".chart")).every((c) => c.querySelector("canvas")),
  overflow: () => document.documentElement.scrollWidth - window.innerWidth,
  height: () => document.documentElement.scrollHeight,
};

const problems: string[] = [];

async function openThemeMenu(page: Page): Promise<void> {
  await page.click("header [aria-label='Settings']");
  await page.locator("[data-slot=dropdown-menu-content]").waitFor({ state: "visible" });
  await page.waitForTimeout(300);
}

function watch(page: Page, where: () => string): void {
  page.on("console", (m) => {
    if (m.type() === "error" || /Content.Security.Policy|Refused to/i.test(m.text()))
      problems.push(`${where()}: console ${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`${where()}: page error: ${e.message}`));
  page.on("requestfailed", (r) =>
    problems.push(`${where()}: request failed: ${r.url()} ${r.failure()?.errorText ?? ""}`),
  );
  page.on("response", (r) => {
    if (r.status() >= 400) problems.push(`${where()}: HTTP ${r.status()} ${new URL(r.url()).pathname}`);
  });
}

async function newContext(
  browser: Browser,
  scheme: Scheme,
  phone: boolean,
  height = LAPTOP.height,
): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: phone ? PHONE : { ...LAPTOP, height },
    deviceScaleFactor: phone ? 3 : 2,
    isMobile: phone,
    hasTouch: phone,
    colorScheme: scheme,
    locale: "en-US",
    timezoneId: "America/New_York",
    serviceWorkers: "block",
  });
  await context.addInitScript(IN_PAGE.collectCsp);
  return context;
}

/** Waits until the view has its data: one h1, no loading placeholder, every chart drawn. */
async function ready(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(IN_PAGE.ready, null, { timeout: 15_000 });
  await page.waitForTimeout(250);
}

async function checkPage(page: Page, where: string): Promise<void> {
  const csp = await page.evaluate(IN_PAGE.cspEvents);
  for (const v of csp) problems.push(`${where}: CSP violation: ${v}`);
  const overflow = await page.evaluate(IN_PAGE.overflow);
  if (overflow > 1) problems.push(`${where}: page is ${overflow}px wider than the viewport`);
}

function startServer(home: string): Promise<{ child: ChildProcess; url: string }> {
  const child = spawn(
    process.execPath,
    [join(ROOT, "src/cli/index.ts"), "serve", "--demo", "--home", home, "--no-open", "--port", "0", "--json"],
    { cwd: ROOT, env: { ...process.env, PLAUDO_HOME: home }, stdio: ["ignore", "pipe", "pipe"] },
  );
  return new Promise((done, fail) => {
    let out = "";
    let err = "";
    const timer = setTimeout(() => fail(new Error(`serve did not start: ${err || out}`)), 120_000);
    child.stderr?.on("data", (d: Buffer) => {
      err += d.toString();
    });
    child.stdout?.on("data", (d: Buffer) => {
      out += d.toString();
      try {
        const info = JSON.parse(out) as { url: string; dashboard: boolean };
        clearTimeout(timer);
        if (!info.dashboard) fail(new Error("serve found no dashboard build"));
        else done({ child, url: info.url.replace(/\/$/, "") });
      } catch {
        // The JSON is not complete yet.
      }
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      fail(new Error(`serve exited with ${code}: ${err || out}`));
    });
  });
}

function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const force = setTimeout(() => child.kill("SIGKILL"), 5000);
    child.once("exit", () => {
      clearTimeout(force);
      done();
    });
    child.kill("SIGTERM");
  });
}

async function main(): Promise<void> {
  if (!existsSync(join(ROOT, "dashboard/out/index.html")))
    throw new Error("dashboard/out is not built: run npm run build:dashboard first");
  const outDir = resolve(ROOT, values.out as string);
  mkdirSync(outDir, { recursive: true });
  const chrome = findChrome({ explicit: (values.chrome as string | undefined) ?? null });
  const home = mkdtempSync(join(tmpdir(), "plaudo-yt-screenshots-"));
  let server: ChildProcess | null = null;
  let browser: Browser | null = null;
  try {
    const started = await startServer(home);
    server = started.child;
    const base = started.url;
    const captures = (await (await fetch(`${base}/api/videos/${BEST}/retention?channel=${CHANNEL}`)).json()) as {
      snapshots: { snapshotDate: string }[];
    };
    const [latest, oldest] = [captures.snapshots[0]?.snapshotDate, captures.snapshots.at(-1)?.snapshotDate];
    if (!latest || !oldest || latest === oldest) throw new Error(`${BEST} needs two retention captures`);
    const retention = SHOTS.find((s) => s.name === "retention");
    if (retention)
      retention.path = q("/video", {
        id: BEST,
        tab: "retention",
        from: "retention",
        snapshot: latest,
        compare: oldest,
      });
    browser = await chromium.launch({ executablePath: chrome, headless: true });

    for (const shot of SHOTS) {
      const context = await newContext(browser, shot.scheme, shot.phone ?? false, shot.height);
      const page = await context.newPage();
      const where = `${shot.name} (${shot.path})`;
      watch(page, () => where);
      await page.goto(base + shot.path);
      await ready(page);
      if (shot.open) await shot.open(page);
      await page.mouse.move(0, 0);
      await page.waitForTimeout(300);
      const tall = await page.evaluate(IN_PAGE.height);
      if (!shot.phone && tall > (shot.height ?? LAPTOP.height) + 1)
        process.stdout.write(
          `  note: ${shot.name} content is ${tall}px tall, the shot is ${shot.height ?? LAPTOP.height}\n`,
        );
      await page.screenshot({ path: join(outDir, `${shot.name}.png`), animations: "disabled", caret: "hide" });
      await checkPage(page, where);
      await context.close();
      process.stdout.write(`${relative(ROOT, join(outDir, `${shot.name}.png`))}\n`);
    }

    for (const path of CHECK_ONLY)
      for (const scheme of ["light", "dark"] as const) {
        const context = await newContext(browser, scheme, false);
        const page = await context.newPage();
        const where = `${path} ${scheme}`;
        watch(page, () => where);
        await page.goto(base + path);
        await ready(page);
        await checkPage(page, where);
        await context.close();
      }

    const made = new Set(SHOTS.map((s) => `${s.name}.png`));
    for (const f of readdirSync(outDir))
      if (f.endsWith(".png") && !made.has(f)) {
        rmSync(join(outDir, f));
        process.stdout.write(`removed ${relative(ROOT, join(outDir, f))}\n`);
      }
  } finally {
    await browser?.close();
    if (server) await stopServer(server);
    rmSync(home, { recursive: true, force: true });
  }
  if (problems.length) {
    process.stderr.write(`${problems.length} problem(s):\n${problems.map((p) => `  ${p}`).join("\n")}\n`);
    process.exitCode = 1;
  } else process.stdout.write(`${SHOTS.length} screenshots, no console errors, no CSP violations\n`);
}

await main();
