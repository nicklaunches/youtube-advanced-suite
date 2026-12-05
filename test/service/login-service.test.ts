import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { ChromeNotFoundError } from "../../src/core/browser/chrome.ts";
import { profilePaths, writeConfig } from "../../src/core/browser/profile.ts";
import type { SignInState } from "../../src/core/browser/session.ts";
import { termsNotice } from "../../src/core/browser/terms.ts";
import { JOIN_PATH } from "../../src/core/query/transport.ts";
import { SavedSession } from "../../src/core/session/store.ts";
import { CaptureError } from "../../src/server/capture-hook.ts";
import { LoginError } from "../../src/server/login-hook.ts";
import { createCaptureService, type StudioConnection } from "../../src/service/capture-service.ts";
import {
  createLoginService,
  LOGIN_MESSAGES,
  type LoginServiceOptions,
  newProfileName,
} from "../../src/service/login-service.ts";
import { ProfileLock } from "../../src/service/profile-lock.ts";
import { getChannel, listChannels } from "../../src/storage/queries.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { FAKE_CHANNEL_ID, FakeStudio } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { testCookies } from "../session/support.ts";
import { FakePage, fakeAttach, SIGN_IN, STUDIO, steppedClock } from "../support/fake-browser.ts";
import { memDb } from "../support/helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-login-service-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const noFetch = (async () => {
  throw new Error("no network in tests");
}) as typeof fetch;

let homes = 0;
function acceptedHome(): string {
  const home = join(dir, `home-${++homes}`);
  writeConfig(home, { termsAcceptedAt: "2026-11-30T12:00:00.000Z", termsSha256: termsNotice().sha256 });
  return home;
}

/**
 * A page on the sign-in host until `signIn()` is called, then on the channel's Studio page. Once signed in, a
 * navigation to another channel's page shows that channel when `canOpen` allows it. Every navigation is recorded.
 */
function signInPage(channelId = FAKE_CHANNEL_ID, canOpen: (id: string) => boolean = () => true) {
  let signed = false;
  const gotos: string[] = [];
  const page = new FakePage({
    afterGoto: (url) => {
      gotos.push(url);
      if (!signed) return SIGN_IN;
      const asked = /\/channel\/(UC[\w-]{22})$/.exec(url)?.[1];
      if (asked && canOpen(asked)) {
        page.identity = { ...page.identity, channelId: asked };
        return url;
      }
      return `${STUDIO}/channel/${page.identity.channelId}`;
    },
  });
  page.identity = { ...page.identity, channelId };
  page.cookieJar = testCookies();
  return {
    page,
    gotos,
    signIn: () => {
      signed = true;
      page.current = `${STUDIO}/channel/${channelId}`;
    },
  };
}

function setup(o: { home?: string; page?: FakePage; options?: Partial<LoginServiceOptions> } = {}) {
  const home = o.home ?? acceptedHome();
  const db = memDb();
  ensureChannel(db, { id: FAKE_CHANNEL_ID, alias: "demo", title: "Demo", profile: "work" });
  const p = o.page ? { page: o.page, gotos: [] as string[], signIn: () => {} } : signInPage();
  const browser = fakeAttach(() => p.page);
  const clock = steppedClock();
  const states: string[] = [];
  const lock = o.options?.lock ?? new ProfileLock();
  const service = createLoginService({
    db,
    home,
    lock,
    attach: browser.attach,
    sleep: clock.sleep,
    now: clock.now,
    fetch: noFetch,
    onState: (s) => states.push(s.state),
    ...o.options,
  });
  return { home, db, browser, clock, states, service, lock, ...p };
}

/** Lets the background sign-in run until it sleeps again, or ends. */
async function settle(clock: ReturnType<typeof steppedClock>, service: { activeLoginId: string | null }) {
  for (let i = 0; i < 50 && !clock.sleeping() && service.activeLoginId !== null; i++)
    await new Promise((r) => setImmediate(r));
}

describe("login service", () => {
  test("opening, waiting, saving, done: the session is saved, the window released as the CLI does", async () => {
    const s = setup();
    const { loginId } = await s.service.startLogin({ channel: "demo" });
    assert.match(loginId, /^[0-9a-f]{16}$/);
    assert.equal((await s.service.status(loginId))?.state, "opening");
    await settle(s.clock, s.service);
    const waiting = await s.service.status(loginId);
    assert.equal(waiting?.state, "waiting");
    assert.equal(waiting?.message, LOGIN_MESSAGES.waiting);
    assert.equal(s.browser.calls.length, 1);
    assert.equal(s.browser.calls[0]?.profile, "work", "the channel's own profile");
    assert.equal(s.browser.calls[0]?.cdpUrl, null, "never another Chrome");
    s.signIn();
    s.clock.tick();
    await s.service.idle();
    const done = await s.service.status(loginId);
    assert.equal(done?.state, "done", done?.message);
    assert.equal(done?.message, LOGIN_MESSAGES.done);
    assert.equal(done?.sameChannel, true);
    assert.equal(done?.sessionSaved, true);
    assert.ok(done?.finishedAt);
    assert.deepEqual(s.states, ["opening", "waiting", "saving", "done"]);
    assert.deepEqual(s.browser.releases, [{ keepOpen: false }]);
    assert.equal(SavedSession.load(s.home, "work")?.summary().channels[0], FAKE_CHANNEL_ID);
    assert.equal(getChannel(s.db, "demo")?.profile, "work");
    assert.equal(s.service.activeLoginId, null);
    assert.equal(s.lock.holder("work"), null);
  });

  test("timed out after the timeout with a fake clock; the window is released", async () => {
    const s = setup({ options: { timeoutMs: 5000 } });
    const { loginId } = await s.service.startLogin({ channel: "demo" });
    for (let i = 0; i < 5 && s.service.activeLoginId; i++) {
      await settle(s.clock, s.service);
      s.clock.tick();
    }
    await s.service.idle();
    const st = await s.service.status(loginId);
    assert.equal(st?.state, "timed_out");
    assert.equal(st?.message, LOGIN_MESSAGES.timedOut);
    assert.equal(s.browser.releases.length, 1);
    assert.equal(SavedSession.load(s.home, "work"), null);
  });

  test("cancel stops the wait and releases the window; an unknown id is false", async () => {
    const s = setup();
    const { loginId } = await s.service.startLogin({ channel: "demo" });
    await settle(s.clock, s.service);
    assert.equal(await s.service.cancel("0123456789abcdef"), false);
    assert.equal(await s.service.cancel(loginId), true);
    await s.service.idle();
    const st = await s.service.status(loginId);
    assert.equal(st?.state, "cancelled");
    assert.equal(st?.message, LOGIN_MESSAGES.cancelled);
    assert.deepEqual(s.browser.releases, [{ keepOpen: false }]);
  });

  test("one sign-in at a time; terms, unknown channel and missing profile are refused", async () => {
    const s = setup();
    const { loginId } = await s.service.startLogin({ channel: "demo" });
    await assert.rejects(
      s.service.startLogin({ channel: "demo" }),
      (e) => e instanceof LoginError && e.code === "busy" && e.loginId === loginId,
    );
    await s.service.cancel(loginId);
    await s.service.idle();

    ensureChannel(s.db, { id: "UCFakeChannel90000000000" });
    await assert.rejects(
      s.service.startLogin({ channel: "UCFakeChannel90000000000" }),
      (e) => e instanceof LoginError && e.code === "no_profile",
    );
    await assert.rejects(
      s.service.startLogin({ channel: "nope" }),
      (e) => e instanceof LoginError && e.code === "no_profile",
    );
    const fresh = setup({ home: join(dir, "not-accepted") });
    await assert.rejects(
      fresh.service.startLogin({ channel: "demo" }),
      (e) => e instanceof LoginError && e.code === "terms_not_accepted" && /plaudo-yt init/.test(e.message),
    );
    assert.equal(fresh.browser.calls.length, 0);
  });

  test("another channel in the window that the account cannot leave, no list: the choice waits with the window open", async () => {
    const gotos: string[] = [];
    const page = new FakePage({
      afterGoto: (url) => {
        gotos.push(url);
        return `${STUDIO}/channel/UCFakeChannel90000000000`;
      },
    });
    page.identity = { ...page.identity, channelId: "UCFakeChannel90000000000" };
    page.cookieJar = testCookies();
    const s = setup({ page });
    const { loginId } = await s.service.startLogin({ channel: "demo" });
    await settle(s.clock, s.service);
    const st = await s.service.status(loginId);
    assert.equal(st?.state, "choose_channel", st?.message);
    assert.equal(st?.message, LOGIN_MESSAGES.chooseNoListAdd);
    assert.deepEqual(st?.choice, {
      reason: "other_channel",
      channels: null,
      shown: { channelId: "UCFakeChannel90000000000", title: "Demo" },
      canTryAgain: true,
      canAddShown: true,
    });
    assert.ok(gotos.includes(`${STUDIO}/channel/${FAKE_CHANNEL_ID}`), "the channel's page was not tried");
    assert.deepEqual(s.browser.releases, [], "the window stays open while the choice waits");
    assert.equal(s.lock.holder("work"), "login");
    await s.service.choose(loginId, { action: "add_shown" });
    await s.service.idle();
    const done = await s.service.status(loginId);
    assert.equal(done?.state, "done");
    assert.equal(done?.sameChannel, false);
    assert.equal(done?.addedChannelId, "UCFakeChannel90000000000");
    assert.equal(done?.message, LOGIN_MESSAGES.addedShown);
    assert.equal(done?.choice, undefined);
    assert.equal(getChannel(s.db, "UCFakeChannel90000000000")?.profile, "work");
    assert.deepEqual(s.browser.releases, [{ keepOpen: false }]);
    assert.equal(s.lock.holder("work"), null);
  });

  test("Studio shows another channel of the account: the tool's tab opens the asked channel, and its session is saved", async () => {
    const p = signInPage("UCFakeChannel90000000000");
    const s = setup({ page: p.page });
    const { loginId } = await s.service.startLogin({ channel: "demo" });
    await settle(s.clock, s.service);
    p.signIn();
    s.clock.tick();
    await s.service.idle();
    const st = await s.service.status(loginId);
    assert.equal(st?.state, "done", st?.message);
    assert.equal(st?.sameChannel, true);
    assert.equal(st?.message, LOGIN_MESSAGES.done);
    assert.ok(p.gotos.includes(`${STUDIO}/channel/${FAKE_CHANNEL_ID}`));
    const saved = SavedSession.load(s.home, "work")?.summary();
    assert.deepEqual(saved?.channels, [FAKE_CHANNEL_ID]);
    assert.equal(SavedSession.load(s.home, "work")?.channel(null)?.channelId, FAKE_CHANNEL_ID);
  });

  test("a browser that cannot open fails with a fixed message", async () => {
    const s = setup({
      options: {
        attach: async () => {
          throw new ChromeNotFoundError("Chrome not found at /some/local/path");
        },
      },
    });
    const { loginId } = await s.service.startLogin({ channel: "demo" });
    await s.service.idle();
    const st = await s.service.status(loginId);
    assert.equal(st?.state, "failed");
    assert.equal(st?.message, LOGIN_MESSAGES.noChrome);
    assert.equal(s.lock.holder("work"), null);
  });
});

describe("login service: adding a channel", () => {
  function fresh(channelId: string, db = memDb(), home = acceptedHome()) {
    const p = signInPage(channelId);
    const browser = fakeAttach(() => p.page);
    const clock = steppedClock();
    const service = createLoginService({
      db,
      home,
      attach: browser.attach,
      sleep: clock.sleep,
      now: clock.now,
      fetch: noFetch,
    });
    return { db, home, p, browser, clock, service };
  }

  async function signInNew(f: ReturnType<typeof fresh>) {
    const { loginId } = await f.service.startLogin({ new: true });
    const opening = await f.service.status(loginId);
    assert.equal(opening?.channelId, null);
    assert.equal(opening?.newChannel, true);
    await settle(f.clock, f.service);
    f.p.signIn();
    f.clock.tick();
    await f.service.idle();
    return await f.service.status(loginId);
  }

  test("with no channel stored: profile main, the channel row created as login does, the session saved there", async () => {
    const f = fresh(FAKE_CHANNEL_ID);
    const st = await signInNew(f);
    assert.equal(st?.state, "done", st?.message);
    assert.equal(st?.channelId, FAKE_CHANNEL_ID);
    assert.equal(st?.newChannel, true);
    assert.equal(st?.sameChannel, true);
    assert.equal(st?.sessionSaved, true);
    assert.equal(f.browser.calls[0]?.profile, "main");
    assert.equal(getChannel(f.db, FAKE_CHANNEL_ID)?.profile, "main");
    assert.equal(getChannel(f.db, FAKE_CHANNEL_ID)?.title, "Demo");
    assert.deepEqual(SavedSession.load(f.home, "main")?.summary().channels, [FAKE_CHANNEL_ID]);
    assert.equal(f.p.gotos.filter((u) => u.includes("/channel/")).length, 0, "no channel was asked for");
  });

  test("a further channel gets a new profile of its own", async () => {
    const first = fresh(FAKE_CHANNEL_ID);
    await signInNew(first);
    const second = fresh("UCFakeChannel90000000000", first.db, first.home);
    const st = await signInNew(second);
    assert.equal(st?.state, "done", st?.message);
    assert.equal(st?.channelId, "UCFakeChannel90000000000");
    assert.equal(second.browser.calls[0]?.profile, "channel-2");
    assert.deepEqual(
      listChannels(first.db).map((c) => [c.id, c.profile]),
      [
        [FAKE_CHANNEL_ID, "main"],
        ["UCFakeChannel90000000000", "channel-2"],
      ],
    );
  });

  test("the profile name: the default for an empty database, else a free valid channel-<n>", () => {
    const home = acceptedHome();
    const db = memDb();
    assert.equal(newProfileName(db, home), "main");
    assert.equal(newProfileName(db, home, "work"), "work");
    ensureChannel(db, { id: FAKE_CHANNEL_ID, profile: "main" });
    assert.equal(newProfileName(db, home), "channel-2");
    mkdirSync(profilePaths(home, "channel-2").dir, { recursive: true });
    assert.equal(newProfileName(db, home), "channel-3");
    ensureChannel(db, { id: "UCFakeChannel90000000000", profile: "channel-3" });
    assert.equal(newProfileName(db, home), "channel-4");
    assert.throws(() => newProfileName(memDb(), home, "../x"), /invalid profile name/);
  });

  test("terms not accepted: refused before any window opens", async () => {
    const f = fresh(FAKE_CHANNEL_ID, memDb(), join(dir, "not-accepted-new"));
    await assert.rejects(
      f.service.startLogin({ new: true }),
      (e) => e instanceof LoginError && e.code === "terms_not_accepted",
    );
    assert.equal(f.browser.calls.length, 0);
  });
});

describe("a sign-in and a capture never share a profile", () => {
  function captureFor(lock: ProfileLock, db: ReturnType<typeof memDb>, home: string) {
    const studio = new FakeStudio({ videoCount: 1, days: 3 });
    let open!: () => void;
    const opened = new Promise<void>((r) => {
      open = r;
    });
    const transport = new FakeTransport(async (path, body) => {
      if (path === JOIN_PATH) await opened;
      return studio.handle(path, body);
    });
    const signedIn: SignInState = {
      state: "signed_in",
      identity: { channelId: FAKE_CHANNEL_ID, channelTitle: "Demo", uiLanguage: "en", clientVersion: "1" },
    };
    const conn: StudioConnection = {
      identify: async () => signedIn,
      transport: () => transport,
      release: async () => {},
    };
    const service = createCaptureService({
      db,
      home,
      toolVersion: "test",
      lock,
      connect: async () => conn,
      engine: { delayMs: 0, jitterMs: 0, sleep: async () => {} },
    });
    return { service, open };
  }

  test("no capture while the profile is signing in, no sign-in while it captures", async () => {
    const s = setup();
    const capture = captureFor(s.lock, s.db, s.home);
    const { loginId } = await s.service.startLogin({ channel: "demo" });
    await settle(s.clock, s.service);
    await assert.rejects(
      capture.service.startCapture({ channel: "demo", preset: "quick" }),
      (e) => e instanceof CaptureError && e.code === "busy" && /sign-in/.test(e.message) && e.runId === null,
    );
    await s.service.cancel(loginId);
    await s.service.idle();

    const login = createLoginService({
      db: s.db,
      home: s.home,
      lock: s.lock,
      activeCaptureRun: () => capture.service.activeRunId,
      attach: s.browser.attach,
    });
    const { runId } = await capture.service.startCapture({ channel: "demo", preset: "quick" });
    await assert.rejects(
      login.startLogin({ channel: "demo" }),
      (e) => e instanceof LoginError && e.code === "capture_running" && e.runId === runId,
    );
    await assert.rejects(
      capture.service.startCapture({ channel: "demo", preset: "quick" }),
      (e) => e instanceof CaptureError && e.code === "busy" && e.runId === runId,
    );
    capture.open();
    await capture.service.idle();
    assert.equal(s.lock.holder("work"), null, "the capture gave the profile back");
  });
});
