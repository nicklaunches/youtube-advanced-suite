import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import type { Attached, AttachOptions } from "../../src/core/browser/attach.ts";
import { writeConfig } from "../../src/core/browser/profile.ts";
import { StudioSession } from "../../src/core/browser/session.ts";
import { termsNotice } from "../../src/core/browser/terms.ts";
import { connectStudio, resolveMode, SessionMissingError } from "../../src/core/connect.ts";
import { JOIN_PATH } from "../../src/core/query/transport.ts";
import { saveSessionFromBrowser } from "../../src/core/session/from-browser.ts";
import { readSessionFile, SavedSession, sessionPaths } from "../../src/core/session/store.ts";
import { createCaptureService } from "../../src/service/capture-service.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { getRun } from "../../src/storage/views.ts";
import { FAKE_CHANNEL_ID, FakeStudio } from "../../src/testing/fake-studio.ts";
import { app, PORT, TOKEN } from "../server/setup.ts";
import { FakeDriver, FakePage, STUDIO } from "../support/fake-browser.ts";
import { memDb } from "../support/helpers.ts";
import { googleFetch, SECRET, testChannel, testCookies, writeTestSession } from "./support.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-connect-"));
after(() => rmSync(dir, { recursive: true, force: true }));

/** An attach that fails the test if anything tries to open or attach to a browser. */
function noBrowser() {
  const calls: AttachOptions[] = [];
  const attach = async (o: AttachOptions): Promise<Attached> => {
    calls.push(o);
    throw new Error("a browser was attached or started");
  };
  return { calls, attach };
}

/** A Chrome binary that leaves a marker file when anything starts it. */
function markerChrome(name: string): { chrome: string; marker: string } {
  const chrome = join(dir, `${name}-chrome.sh`);
  const marker = join(dir, `${name}-started`);
  writeFileSync(
    chrome,
    `#!/bin/sh\ncase "$*" in *--remote-debugging-port*) touch "${marker}";; esac\necho "Fake Chrome 1.2.3.4"\nexit 1\n`,
  );
  chmodSync(chrome, 0o755);
  return { chrome, marker };
}

function browserAttached(page: () => FakePage) {
  const driver = new FakeDriver(page);
  let released = 0;
  const calls: AttachOptions[] = [];
  const attach = async (o: AttachOptions): Promise<Attached> => {
    calls.push(o);
    const session = await StudioSession.open(driver, "http://127.0.0.1:1");
    return {
      session,
      cdpUrl: "http://127.0.0.1:1",
      startedNow: true,
      paths: null,
      release: async () => {
        released++;
        await session.close();
      },
    };
  };
  return { driver, calls, attach, released: () => released };
}

describe("mode selection", () => {
  test("http by default, with or without a session file; an explicit mode wins; always browser with --cdp", () => {
    assert.equal(resolveMode({}), "http");
    assert.equal(resolveMode({ mode: null, cdpUrl: null }), "http");
    assert.equal(resolveMode({ mode: "browser" }), "browser");
    assert.equal(resolveMode({ mode: "auto" }), "auto");
    assert.equal(resolveMode({ mode: "http", cdpUrl: "http://127.0.0.1:9" }), "browser");
    assert.equal(resolveMode({ cdpUrl: "http://127.0.0.1:9" }), "browser");
  });

  test("no mode and no session file: signed out, and no browser is opened", async () => {
    const b = noBrowser();
    await assert.rejects(
      connectStudio({ home: join(dir, "none-default"), profile: "main", attach: b.attach }),
      (e) => e instanceof SessionMissingError && /plaudo-yt login --profile main/.test(e.message),
    );
    assert.equal(b.calls.length, 0);
  });

  test("the capture service and the capture route end as needs_login without a session, and never start Chrome", {
    skip: process.platform === "win32",
  }, async () => {
    const home = join(dir, "service-no-session");
    writeConfig(home, { termsAcceptedAt: new Date().toISOString(), termsSha256: termsNotice().sha256 });
    const { chrome, marker } = markerChrome("no-session");
    const db = memDb();
    ensureChannel(db, { id: FAKE_CHANNEL_ID, alias: "demo", profile: "work" });
    const service = createCaptureService({
      db,
      home,
      toolVersion: "test",
      fetch: googleFetch(new FakeStudio()),
      env: { PLAUDO_CHROME: chrome },
      engine: { delayMs: 0, jitterMs: 0, sleep: async () => {} },
    });
    assert.equal((await service.describe("demo"))?.mode, "http");
    const { runId } = await service.startCapture({ channel: "demo", preset: "quick" });
    await service.idle();
    const s = await service.status(runId);
    assert.equal(s?.state, "needs_login", s?.message);
    assert.match(s?.message ?? "", /plaudo-yt login/);
    assert.equal(getRun(db, runId)?.status, "needs_login");

    const res = await app(db, { capture: service }).request("/api/captures", {
      method: "POST",
      headers: { Host: `127.0.0.1:${PORT}`, "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ channel: "demo" }),
    });
    assert.equal(res.status, 202);
    const second = ((await res.json()) as { runId: number }).runId;
    await service.idle();
    assert.equal((await service.status(second))?.state, "needs_login");
    assert.equal(existsSync(marker), false, "Chrome was started");
  });
  test("http mode without a session file says to run login, and opens no browser", async () => {
    const b = noBrowser();
    await assert.rejects(
      connectStudio({ home: join(dir, "none"), profile: "main", mode: "http", attach: b.attach }),
      (e) => e instanceof SessionMissingError && /plaudo-yt login --profile main/.test(e.message),
    );
    assert.equal(b.calls.length, 0);
  });
});

describe("http mode", () => {
  test("identifies from the session file and sends over HTTP; the launcher is never called", async () => {
    const home = join(dir, "http");
    writeTestSession(home, "main");
    const studio = new FakeStudio({ videoCount: 2, days: 5 });
    const f = googleFetch(studio);
    const b = noBrowser();
    const conn = await connectStudio({
      home,
      profile: "main",
      fetch: f,
      attach: b.attach,
      env: { PLAUDO_NO_ROTATE: "1" },
    });
    assert.equal(conn.mode, "http");
    const state = await conn.identify(FAKE_CHANNEL_ID);
    assert.equal(state.state, "signed_in");
    const t = conn.transport(FAKE_CHANNEL_ID);
    await t.prepare?.();
    const r = await t.post(JOIN_PATH, { nodes: [], connectors: [], allowFailureResultNodes: true });
    assert.equal(r.status, 200);
    await conn.release();
    assert.equal(b.calls.length, 0);
    assert.ok(
      f.seen.every((s) => s.url.startsWith("https://studio.youtube.com/")),
      "rotation is off",
    );
  });

  test("a channel the session has no record of is a clear sign-in error", async () => {
    const home = join(dir, "http-other");
    writeTestSession(home, "main");
    const conn = await connectStudio({ home, profile: "main", attach: noBrowser().attach });
    await assert.rejects(conn.identify("UCFakeChannel90000000000"), /no record of this channel/);
  });

  test("the capture service captures over HTTP with no Chrome started", {
    skip: process.platform === "win32",
  }, async () => {
    const home = join(dir, "service");
    writeConfig(home, { termsAcceptedAt: new Date().toISOString(), termsSha256: termsNotice().sha256 });
    writeTestSession(home, "work");
    const { chrome, marker } = markerChrome("service");
    const studio = new FakeStudio({ videoCount: 2, days: 10 });
    const db = memDb();
    ensureChannel(db, { id: studio.channelId, alias: "demo", profile: "work" });
    const service = createCaptureService({
      db,
      home,
      toolVersion: "test",
      fetch: googleFetch(studio),
      env: { PLAUDO_CHROME: chrome },
      engine: { delayMs: 0, jitterMs: 0, sleep: async () => {} },
    });
    const { runId } = await service.startCapture({ channel: "demo", preset: "quick", latest: 1 });
    await service.idle();
    const s = await service.status(runId);
    assert.equal(s?.state, "done", s?.message);
    assert.equal(getRun(db, runId)?.status, "done");
    assert.equal(existsSync(marker), false, "Chrome was started");
  });
});

describe("auto mode", () => {
  test("signed out over HTTP: opens the profile's Chrome, saves the session again, and goes on over HTTP", async () => {
    const home = join(dir, "auto");
    writeTestSession(home, "main");
    const studio = new FakeStudio({ videoCount: 1, days: 3 });
    const f = googleFetch(studio, { studioStatus: (n) => (n === 0 ? 401 : null) });
    const fresh = testCookies().map((c) => (c.name === "SAPISID" ? { ...c, value: "testsecret-fresh-sapisid" } : c));
    const b = browserAttached(() => {
      const p = new FakePage({ afterGoto: () => `${STUDIO}/channel/${FAKE_CHANNEL_ID}` });
      p.cookieJar = fresh;
      return p;
    });
    const notices: string[] = [];
    const conn = await connectStudio({
      home,
      profile: "main",
      mode: "auto",
      fetch: f,
      attach: b.attach,
      env: { PLAUDO_NO_ROTATE: "1" },
      onNotice: (t) => notices.push(t),
    });
    const t = conn.transport(FAKE_CHANNEL_ID);
    const prep = await t.prepare?.();
    assert.equal(prep?.channelId, FAKE_CHANNEL_ID);
    assert.equal(b.calls.length, 1);
    assert.equal(b.calls[0]?.cdpUrl, undefined, "the profile's own Chrome, never an attached one");
    assert.equal(SavedSession.load(home, "main")?.jar.value("SAPISID"), "testsecret-fresh-sapisid");
    const before = f.seen.length;
    assert.equal((await t.post(JOIN_PATH, { nodes: [], connectors: [], allowFailureResultNodes: true })).status, 200);
    assert.equal(f.seen.length, before + 1, "the run continues over HTTP");
    assert.ok(String(f.seen.at(-1)?.headers.cookie).includes("testsecret-fresh-sapisid"));
    await conn.release();
    assert.equal(b.released(), 1);
    assert.ok(notices.some((n) => /opening the profile's Chrome/.test(n)));
    assert.ok(!notices.join("\n").includes("testsecret"));
  });

  test("signed out in the profile's Chrome too: a sign-in error, and the window is released", async () => {
    const home = join(dir, "auto-out");
    writeTestSession(home, "main");
    const f = googleFetch(new FakeStudio(), { studioStatus: () => 401 });
    const b = browserAttached(
      () => new FakePage({ afterGoto: () => "https://accounts.google.com/v3/signin/identifier" }),
    );
    const conn = await connectStudio({
      home,
      profile: "main",
      mode: "auto",
      fetch: f,
      attach: b.attach,
      env: { PLAUDO_NO_ROTATE: "1" },
    });
    await assert.rejects(conn.transport(FAKE_CHANNEL_ID).prepare?.() as Promise<unknown>, /signed out/);
    await conn.release();
    assert.equal(b.released(), 1);
  });
});

describe("login saves the session", () => {
  test("cookies through the page's cookies() and the recorded request, owner-only, earlier channels kept", async () => {
    const home = join(dir, "login");
    writeTestSession(home, "work", { channel: testChannel("UCFakeChannel90000000000") });
    const page = new FakePage({ afterGoto: () => `${STUDIO}/channel/${FAKE_CHANNEL_ID}` });
    page.cookieJar = testCookies();
    const driver = new FakeDriver(() => page);
    const session = await StudioSession.open(driver, "http://127.0.0.1:1");
    const state = await session.identify({ timeoutMs: 100 });
    assert.equal(state.state, "signed_in");
    const recording = await session.transport(FAKE_CHANNEL_ID).prepare();
    const saved = await saveSessionFromBrowser({
      home,
      profile: "work",
      page: session.page,
      recording,
      channelId: FAKE_CHANNEL_ID,
    });
    await session.close();
    assert.deepEqual(page.cookieCalls, [["https://studio.youtube.com", "https://accounts.google.com"]]);
    const data = readSessionFile(sessionPaths(home, "work").file);
    assert.ok(data);
    assert.equal(data.userAgent, "Mozilla/5.0 FakeChrome");
    assert.equal(data.defaultChannel, FAKE_CHANNEL_ID);
    assert.deepEqual(Object.keys(data.channels).sort(), [FAKE_CHANNEL_ID, "UCFakeChannel90000000000"].sort());
    const ch = data.channels[FAKE_CHANNEL_ID];
    assert.equal(ch?.authUser, "0");
    assert.equal(ch?.search, "?alt=json");
    assert.equal(ch?.clientVersion, "1.0");
    assert.deepEqual(ch?.user, { delegationContext: { externalChannelId: FAKE_CHANNEL_ID } });
    assert.ok(!JSON.stringify(data).includes(SECRET.other), "a cookie of another domain was saved");
    assert.ok(!JSON.stringify(data).includes("SAPISIDHASH"), "a recorded header was saved");
    assert.equal(saved.summary().canSign, true);
  });
});
