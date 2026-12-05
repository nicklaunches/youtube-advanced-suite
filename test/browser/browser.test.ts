import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { attachStudio } from "../../src/core/browser/attach.ts";
import { ChromeNotFoundError, chromeCandidates, findChrome } from "../../src/core/browser/chrome.ts";
import { isProcessAlive, launchChrome, runningBrowser, stopChrome } from "../../src/core/browser/launch.ts";
import { ProfileError, profilePaths, readBrowserState, writeBrowserState } from "../../src/core/browser/profile.ts";
import { StudioSession } from "../../src/core/browser/session.ts";
import { closeAction } from "../../src/core/browser/tab-policy.ts";
import { recordingFrom, SignedOutError, StudioTransport } from "../../src/core/browser/transport.ts";
import { channelExploreUrl, channelIdFromStudioUrl, isSignInUrl } from "../../src/core/browser/urls.ts";
import { JOIN_PATH } from "../../src/core/query/transport.ts";
import { FAKE_CHANNEL_ID } from "../../src/testing/fake-studio.ts";
import { FakeDriver, FakePage, pageRequest, SIGN_IN, STUDIO } from "../support/fake-browser.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-browser-"));
after(() => rmSync(dir, { recursive: true, force: true }));

describe("urls", () => {
  test("channel ids from Studio URLs, sign-in hosts, explore deep link", () => {
    assert.equal(channelIdFromStudioUrl(`${STUDIO}/channel/${FAKE_CHANNEL_ID}/analytics`), FAKE_CHANNEL_ID);
    assert.equal(channelIdFromStudioUrl("https://example.com/channel/UCxxxxxxxxxxxxxxxxxxxxxx"), null);
    assert.ok(isSignInUrl(SIGN_IN));
    assert.ok(!isSignInUrl(STUDIO));
    const u = new URL(channelExploreUrl(FAKE_CHANNEL_ID));
    assert.equal(u.host, "studio.youtube.com");
    assert.equal(u.searchParams.get("entity_id"), FAKE_CHANNEL_ID);
    assert.throws(() => channelExploreUrl("nope"));
  });
});

describe("recording", () => {
  test("keeps the context and the request headers, drops the page-only fields and browser headers", () => {
    const r = recordingFrom(pageRequest());
    assert.equal(r.origin, STUDIO);
    assert.equal(r.search, "?alt=json");
    assert.equal(r.channelId, FAKE_CHANNEL_ID);
    assert.equal(r.clientVersion, "1.0");
    assert.equal(r.uiLanguage, "en");
    assert.deepEqual(Object.keys(r.headers).sort(), [
      "authorization",
      "content-type",
      "x-goog-authuser",
      "x-youtube-client-version",
    ]);
    assert.equal(r.headers["content-type"], "application/json");
    const ctx = r.context as { client: Record<string, unknown>; request: Record<string, unknown> };
    assert.equal(ctx.client.experimentsToken, undefined);
    assert.equal(ctx.request.sessionInfo, undefined);
    assert.equal(ctx.request.eats, undefined);
    assert.equal(ctx.request.returnLogEntry, true);
    assert.equal((r.context as Record<string, unknown>).clickTracking, undefined);
    assert.equal((r.context as Record<string, unknown>).clientScreenNonce, undefined);
  });
});

describe("studio transport", () => {
  test("records once, then sends from the page with the context added", async () => {
    const page = new FakePage();
    const t = new StudioTransport(page, { recordUrl: `${STUDIO}/x` });
    const a = await t.post(JOIN_PATH, { nodes: [1] });
    await t.post("/youtubei/v1/browse", { browseId: "b" });
    assert.equal(a.status, 200);
    assert.equal(t.recordings, 1);
    assert.equal(page.sent[0]?.url, `${STUDIO}${JOIN_PATH}?alt=json`);
    assert.equal(page.sent[1]?.url, `${STUDIO}/youtubei/v1/browse?alt=json`);
    const body = page.sent[0]?.body as { context: unknown; nodes: unknown };
    assert.deepEqual(body.nodes, [1]);
    assert.ok(body.context);
    assert.equal(page.sent[0]?.headers.cookie, undefined);
  });

  test("on 401 it records again once and retries", async () => {
    const page = new FakePage({
      fetch: (n) => (n === 0 ? { status: 401, text: "{}" } : { status: 200, text: '{"ok":1}' }),
    });
    const t = new StudioTransport(page, { recordUrl: `${STUDIO}/x` });
    const r = await t.post(JOIN_PATH, {});
    assert.equal(r.status, 200);
    assert.equal(t.recordings, 2);
    assert.equal(page.sent.length, 2);
  });

  test("still 403 after recording again: the 403 goes back to the caller", async () => {
    const page = new FakePage({ fetch: () => ({ status: 403, text: "{}" }) });
    const t = new StudioTransport(page, { recordUrl: `${STUDIO}/x` });
    assert.equal((await t.post(JOIN_PATH, {})).status, 403);
    assert.equal(t.recordings, 2);
    assert.equal(page.sent.length, 2);
  });

  test("a sign-in page instead of a request means signed out", async () => {
    const page = new FakePage({ record: () => null });
    const t = new StudioTransport(page, { recordUrl: `${STUDIO}/x` });
    await assert.rejects(t.prepare(), SignedOutError);
    const page2 = new FakePage({
      record: (n) => (n === 0 ? pageRequest() : null),
      fetch: () => ({ status: 401, text: "" }),
    });
    const t2 = new StudioTransport(page2, { recordUrl: `${STUDIO}/x` });
    assert.equal((await t2.post(JOIN_PATH, {})).status, 401);
  });
});

describe("studio session", () => {
  test("signed in: the channel from the page, and only its own tab is closed", async () => {
    const driver = new FakeDriver(() => new FakePage({ afterGoto: () => `${STUDIO}/channel/${FAKE_CHANNEL_ID}` }));
    const s = await StudioSession.open(driver, "http://127.0.0.1:1");
    const state = await s.identify({ timeoutMs: 100 });
    assert.equal(state.state, "signed_in");
    if (state.state === "signed_in") {
      assert.equal(state.identity.channelId, FAKE_CHANNEL_ID);
      assert.equal(state.identity.channelTitle, "Demo");
    }
    await s.close();
    await s.close();
    assert.equal(driver.detached, 1);
    assert.ok(driver.pages[0]?.closed);
  });

  test("signed out: Studio sends the tab to a sign-in page", async () => {
    const driver = new FakeDriver(() => new FakePage({ afterGoto: () => SIGN_IN }));
    const s = await StudioSession.open(driver, "http://127.0.0.1:1");
    assert.equal((await s.identify({ timeoutMs: 100 })).state, "signed_out");
    await s.close();
  });

  test("--cdp never stops a Chrome, not even the profile's own one that is running", {
    skip: process.platform === "win32",
  }, async () => {
    const home = join(dir, "cdp-keep");
    const paths = profilePaths(home, "main");
    const child = spawn(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)", `--user-data-dir=${paths.userDataDir}`],
      {
        stdio: "ignore",
      },
    );
    try {
      writeBrowserState(paths, {
        pid: child.pid as number,
        port: 1,
        chromePath: process.execPath,
        userDataDir: paths.userDataDir,
        version: null,
        startedAt: new Date().toISOString(),
      });
      const driver = new FakeDriver(() => new FakePage({ afterGoto: () => `${STUDIO}/channel/${FAKE_CHANNEL_ID}` }));
      const a = await attachStudio({ home, profile: "main", cdpUrl: "http://127.0.0.1:1", driver });
      await a.session.identify({ timeoutMs: 100 });
      await a.release();
      await a.release({ keepOpen: false });
      assert.equal(isProcessAlive(child.pid as number), true, "the attached Chrome was stopped");
      assert.ok(readBrowserState(paths), "the profile's browser state was touched");
      assert.equal(driver.detached, 1);
    } finally {
      child.kill("SIGKILL");
    }
  });

  test("the tool's tab is closed only when the browser keeps another tab open", () => {
    assert.equal(closeAction(0), "blank", "closing the last tab would close the last window");
    assert.equal(closeAction(1), "close");
    assert.equal(closeAction(5), "close");
  });

  test("attach with --cdp never starts or stops a browser", async () => {
    const driver = new FakeDriver(() => new FakePage({ afterGoto: () => `${STUDIO}/channel/${FAKE_CHANNEL_ID}` }));
    const a = await attachStudio({ home: dir, profile: "main", cdpUrl: "http://127.0.0.1:1", driver });
    assert.equal(a.startedNow, false);
    assert.equal(a.paths, null);
    await a.release();
    assert.equal(driver.detached, 1);
  });
});

describe("chrome and profile", () => {
  test("finds Chrome on the usual paths, or says how to point at it", () => {
    const mac = chromeCandidates("darwin", { HOME: "/h" });
    assert.ok(mac[0]?.replaceAll("\\", "/").endsWith("Google Chrome.app/Contents/MacOS/Google Chrome"));
    assert.ok(chromeCandidates("win32", { PROGRAMFILES: "C:\\P" }).some((p) => p.includes("chrome.exe")));
    assert.equal(findChrome({ platform: "darwin", env: {}, exists: (p) => p === mac[0] }), mac[0]);
    assert.throws(() => findChrome({ platform: "linux", env: { PATH: "" }, exists: () => false }), ChromeNotFoundError);
    assert.throws(() => findChrome({ explicit: "/no/such/chrome", exists: () => false }), ChromeNotFoundError);
  });

  test("profile names are checked", () => {
    assert.equal(profilePaths(dir, "main").name, "main");
    assert.throws(() => profilePaths(dir, "../x"), ProfileError);
    assert.throws(() => profilePaths(dir, ""), ProfileError);
  });

  test("launches a browser on a free port, writes an owner-only state file, and stops only that process", {
    skip: process.platform === "win32",
  }, async () => {
    const fake = join(dir, "fake-chrome.mjs");
    writeFileSync(
      fake,
      `#!/usr/bin/env node
import { createServer } from "node:http";
if (process.argv.includes("--version")) { console.log("Fake Chrome 1.2.3.4"); process.exit(0); }
const port = Number(process.argv.find((a) => a.startsWith("--remote-debugging-port=")).split("=")[1]);
createServer((req, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ Browser: "Chrome/1.2.3.4" })); }).listen(port, "127.0.0.1");
`,
    );
    chmodSync(fake, 0o755);
    const paths = profilePaths(join(dir, "home"), "main");
    const state = await launchChrome({ chromePath: fake, paths, startTimeoutMs: 10_000 });
    try {
      assert.ok(state.port > 0);
      assert.equal(state.version, "1.2.3.4");
      assert.ok(existsSync(paths.userDataDir));
      assert.equal(statSync(paths.stateFile).mode & 0o777, 0o600);
      assert.deepEqual(readBrowserState(paths)?.pid, state.pid);
      assert.ok(await runningBrowser(paths));
    } finally {
      assert.equal(await stopChrome(paths, { timeoutMs: 5000 }), true);
    }
    assert.equal(readBrowserState(paths), null);
    assert.equal(await stopChrome(paths), false);
  });
});
