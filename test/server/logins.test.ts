import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { writeConfig } from "../../src/core/browser/profile.ts";
import { termsNotice } from "../../src/core/browser/terms.ts";
import { type LoginAnswer, LoginError, type LoginHook, type LoginStatus } from "../../src/server/login-hook.ts";
import { NonceStore } from "../../src/server/security.ts";
import { createLoginService, LOGIN_MESSAGES } from "../../src/service/login-service.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { FAKE_CHANNEL_ID } from "../../src/testing/fake-studio.ts";
import { testCookies } from "../session/support.ts";
import {
  FakePage,
  fakeAttach,
  pageRequest,
  SIGN_IN,
  STUDIO,
  steppedClock,
  switcherAnswer,
} from "../support/fake-browser.ts";
import { memDb } from "../support/helpers.ts";
import { app, browserHeaders, FakeCapture, get, PORT, TOKEN } from "./setup.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-logins-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const ID = "0123456789abcdef";

function database() {
  const db = memDb();
  ensureChannel(db, { id: FAKE_CHANNEL_ID, alias: "demo", title: "Demo", profile: "work" });
  return db;
}

/** A LoginHook that records its calls and answers from a script. */
class FakeLogin implements LoginHook {
  readonly available = true;
  started: unknown[] = [];
  cancelled: string[] = [];
  fail: LoginError | null = null;
  async startLogin(options: { channel: string }) {
    if (this.fail) throw this.fail;
    this.started.push(options);
    return { loginId: ID };
  }
  async status(loginId: string): Promise<LoginStatus | null> {
    if (loginId !== ID) return null;
    return {
      loginId,
      channelId: FAKE_CHANNEL_ID,
      state: this.cancelled.length ? "cancelled" : "waiting",
      message: "waiting",
      startedAt: "2026-12-01T12:00:00.000Z",
      finishedAt: null,
    };
  }
  async cancel(loginId: string) {
    if (loginId !== ID) return false;
    this.cancelled.push(loginId);
    return true;
  }
  chosen: LoginAnswer[] = [];
  chooseFail: LoginError | null = null;
  async choose(loginId: string, answer: LoginAnswer) {
    if (loginId !== ID) return null;
    if (this.chooseFail) throw this.chooseFail;
    this.chosen.push(answer);
    return await this.status(loginId);
  }
}

type App = ReturnType<typeof app>;

const post = (a: App, path: string, headers: Record<string, string>, body: unknown = { channel: "demo" }) =>
  a.request(path, {
    method: "POST",
    headers: { Host: `127.0.0.1:${PORT}`, "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const bearer = { Authorization: `Bearer ${TOKEN}` };

async function nonceFor(a: App): Promise<string> {
  const res = await a.request("/api/capture/nonce", { method: "POST", headers: browserHeaders(), body: "{}" });
  assert.equal(res.status, 200);
  return ((await res.json()) as { nonce: string }).nonce;
}

describe("POST /api/logins: guards", () => {
  test("503 when the dashboard buttons are off, without a sign-in hook or without a capture hook", async () => {
    const db = database();
    const cases: [string, App][] = [
      ["--no-capture-button", app(db, { capture: new FakeCapture(), login: new FakeLogin(), dashboardCapture: false })],
      ["no sign-in hook", app(db, { capture: new FakeCapture() })],
      ["no capture hook", app(db, { login: new FakeLogin() })],
    ];
    for (const [name, a] of cases) {
      for (const path of ["/api/logins", `/api/logins/${ID}/cancel`, `/api/logins/${ID}/choose`]) {
        const res = await post(a, path, bearer);
        assert.equal(res.status, 503, `${name} ${path}`);
        assert.equal(((await res.json()) as { error: string }).error, "login_unavailable");
      }
      const health = (await (await get(a, "/api/health")).json()) as { login: { dashboard: boolean } };
      assert.equal(health.login.dashboard, false, name);
    }
    const on = app(db, { capture: new FakeCapture(), login: new FakeLogin() });
    const health = (await (await get(on, "/api/health")).json()) as { login: { dashboard: boolean } };
    assert.equal(health.login.dashboard, true);
  });

  test("401 without the token or a nonce; the token starts it", async () => {
    const login = new FakeLogin();
    const a = app(database(), { capture: new FakeCapture(), login });
    const attempts: Record<string, string>[] = [
      {},
      { Authorization: "Bearer wrong" },
      { Authorization: TOKEN },
      { "X-Capture-Nonce": "made-up" },
    ];
    for (const h of attempts) {
      const res = await post(a, "/api/logins", h);
      assert.equal(res.status, 401, JSON.stringify(h));
      assert.match(res.headers.get("www-authenticate") ?? "", /^Bearer/);
    }
    assert.equal(login.started.length, 0);
    const res = await post(a, "/api/logins", bearer);
    assert.equal(res.status, 202);
    assert.deepEqual(await res.json(), { loginId: ID });
    assert.deepEqual(login.started, [{ channel: "demo" }]);
  });

  test("a nonce works once and only from a same-origin page; cross-site is refused before routing", async () => {
    const login = new FakeLogin();
    const nonces = new NonceStore();
    const a = app(database(), { capture: new FakeCapture(), login, nonces });
    const start = (nonce: string, h = browserHeaders()) =>
      a.request("/api/logins", {
        method: "POST",
        headers: { ...h, "X-Capture-Nonce": nonce },
        body: JSON.stringify({ channel: "demo" }),
      });
    const first = await nonceFor(a);
    assert.equal(
      (await start(first, { Host: `127.0.0.1:${PORT}`, "Content-Type": "application/json" })).status,
      401,
      "no browser headers",
    );
    assert.equal((await start(await nonceFor(a), browserHeaders({ "Sec-Fetch-Site": "cross-site" }))).status, 403);
    assert.equal((await start(await nonceFor(a), browserHeaders({ Origin: "http://evil.example" }))).status, 403);
    const good = await nonceFor(a);
    assert.equal((await start(good)).status, 202);
    assert.equal((await start(good)).status, 401, "a nonce works once");
    assert.equal(login.started.length, 1);

    const cancel = (nonce: string) =>
      a.request(`/api/logins/${ID}/cancel`, {
        method: "POST",
        headers: { ...browserHeaders(), "X-Capture-Nonce": nonce },
        body: "{}",
      });
    assert.equal((await cancel("made-up")).status, 401);
    const res = await cancel(await nonceFor(a));
    assert.equal(res.status, 202);
    assert.equal(((await res.json()) as LoginStatus).state, "cancelled");
    assert.deepEqual(login.cancelled, [ID]);
  });

  test("the body names a stored channel and nothing else", async () => {
    const login = new FakeLogin();
    const a = app(database(), { capture: new FakeCapture(), login });
    const bad = async (body: unknown, status: number, field?: string) => {
      const res = await post(a, "/api/logins", bearer, body);
      assert.equal(res.status, status, JSON.stringify(body));
      if (field) assert.equal(((await res.json()) as { field: string }).field, field);
    };
    await bad({}, 400, "channel");
    await bad({ channel: "../x" }, 400, "channel");
    await bad([], 400, "body");
    await bad({ channel: "demo", profile: "/some/where" }, 400, "profile");
    await bad({ channel: "demo", cdpUrl: "http://127.0.0.1:9222" }, 400, "cdpUrl");
    await bad({ channel: "demo", chrome: "/bin/sh" }, 400, "chrome");
    await bad({ channel: "demo", url: "https://example.com/" }, 400, "url");
    await bad({ channel: "nope" }, 404);
    await bad({ new: false }, 400, "new");
    await bad({ new: "yes" }, 400, "new");
    await bad({ new: true, channel: "demo" }, 400, "channel");
    await bad({ new: true, profile: "x" }, 400, "profile");
    assert.equal(login.started.length, 0);
    const res = await post(a, "/api/logins", bearer, { new: true });
    assert.equal(res.status, 202);
    assert.deepEqual(login.started, [{ new: true }]);
  });

  test("busy, a capture on the profile, terms and a channel without a profile answer 409 with a code", async () => {
    const login = new FakeLogin();
    const a = app(database(), { capture: new FakeCapture(), login });
    const cases: [LoginError, Record<string, unknown>][] = [
      [new LoginError("busy", "busy", { loginId: ID }), { error: "busy", loginId: ID }],
      [new LoginError("capture_running", "capturing", { runId: 7 }), { error: "capture_running", runId: 7 }],
      [new LoginError("terms_not_accepted", "run init"), { error: "terms_not_accepted" }],
      [new LoginError("no_profile", "no profile"), { error: "no_profile" }],
    ];
    for (const [err, expected] of cases) {
      login.fail = err;
      const res = await post(a, "/api/logins", bearer);
      assert.equal(res.status, 409, err.code);
      const body = (await res.json()) as Record<string, unknown>;
      for (const [k, v] of Object.entries(expected)) assert.equal(body[k], v, `${err.code} ${k}`);
    }
  });

  test("status and cancel: 400 for a malformed id, 404 for an unknown one", async () => {
    const a = app(database(), { capture: new FakeCapture(), login: new FakeLogin() });
    assert.equal((await get(a, "/api/logins/not-an-id")).status, 400);
    assert.equal((await get(a, "/api/logins/ffffffffffffffff")).status, 404);
    assert.equal((await post(a, "/api/logins/ffffffffffffffff/cancel", bearer, {})).status, 404);
    const st = await get(a, `/api/logins/${ID}`);
    assert.equal(st.status, 200);
    assert.equal(st.headers.get("cache-control"), "no-store");
  });

  test("the capture dialog's info says whether the channel can sign in from the dashboard", async () => {
    const db = database();
    ensureChannel(db, { id: "UCFakeChannel90000000000", alias: "noprofile" });
    const a = app(db, { capture: new FakeCapture(), login: new FakeLogin() });
    const info = async (k: string) =>
      ((await (await get(a, `/api/channels/${k}/capture`)).json()) as { login: boolean }).login;
    assert.equal(await info("demo"), true);
    assert.equal(await info("noprofile"), false);
  });
});

describe("POST /api/logins with the login service and a fake browser", () => {
  function served(timeoutMs?: number, db = database()) {
    const home = join(dir, `home-${Math.random().toString(36).slice(2)}`);
    writeConfig(home, { termsAcceptedAt: "2026-11-30T12:00:00.000Z", termsSha256: termsNotice().sha256 });
    let signed = false;
    const gotos: string[] = [];
    const page = new FakePage({
      afterGoto: (url) => {
        gotos.push(url);
        if (!signed) return SIGN_IN;
        const asked = /\/channel\/(UC[\w-]{22})$/.exec(url)?.[1];
        if (asked) page.identity = { ...page.identity, channelId: asked };
        return url;
      },
    });
    page.cookieJar = testCookies();
    const browser = fakeAttach(() => page);
    const clock = steppedClock();
    const login = createLoginService({
      db,
      home,
      attach: browser.attach,
      sleep: clock.sleep,
      now: clock.now,
      ...(timeoutMs ? { timeoutMs } : {}),
      fetch: (async () => {
        throw new Error("no network");
      }) as typeof fetch,
    });
    const a = app(db, { capture: new FakeCapture(), login });
    const status = async (id: string) => (await (await get(a, `/api/logins/${id}`)).json()) as LoginStatus;
    const until = async (id: string, state: string) => {
      for (let i = 0; i < 100; i++) {
        if ((await status(id)).state === state) return;
        await new Promise((r) => setImmediate(r));
      }
      assert.fail(`never reached ${state}: ${(await status(id)).state}`);
    };
    const signIn = (channelId: string) => {
      signed = true;
      page.identity = { ...page.identity, channelId };
      page.current = `${STUDIO}/channel/${channelId}`;
    };
    return { a, db, home, page, gotos, browser, clock, login, status, until, signIn };
  }

  test("waiting, then done once Studio shows the channel; the answers carry fixed strings only", async () => {
    const s = served();
    const res = await post(s.a, "/api/logins", bearer);
    assert.equal(res.status, 202);
    const { loginId } = (await res.json()) as { loginId: string };
    await s.until(loginId, "waiting");
    const again = await post(s.a, "/api/logins", bearer);
    assert.equal(again.status, 409);
    assert.deepEqual(await again.json(), {
      error: "busy",
      message: "a sign-in is already in progress; wait for it to finish",
      loginId,
    });
    s.signIn(FAKE_CHANNEL_ID);
    s.clock.tick();
    await s.login.idle();
    const done = await s.status(loginId);
    assert.equal(done.state, "done");
    assert.deepEqual(Object.keys(done).sort(), [
      "channelId",
      "finishedAt",
      "loginId",
      "message",
      "sameChannel",
      "sessionSaved",
      "startedAt",
      "state",
    ]);
    assert.equal(done.message, LOGIN_MESSAGES.done);
    assert.equal(s.browser.releases.length, 1);
  });

  test("cancel through the route, and a timeout with a fake clock", async () => {
    const s = served();
    const { loginId } = (await (await post(s.a, "/api/logins", bearer)).json()) as { loginId: string };
    await s.until(loginId, "waiting");
    const res = await post(s.a, `/api/logins/${loginId}/cancel`, bearer, {});
    assert.equal(res.status, 202);
    await s.login.idle();
    assert.equal((await s.status(loginId)).state, "cancelled");

    const t = served(4000);
    const { loginId: id2 } = (await (await post(t.a, "/api/logins", bearer)).json()) as { loginId: string };
    for (let i = 0; i < 10 && t.login.activeLoginId; i++) {
      await t.until(id2, "waiting");
      for (let j = 0; j < 20 && !t.clock.sleeping(); j++) await new Promise((r) => setImmediate(r));
      t.clock.tick();
    }
    await t.login.idle();
    const st = await t.status(id2);
    assert.equal(st.state, "timed_out");
    assert.equal(st.message, LOGIN_MESSAGES.timedOut);
    assert.equal(t.browser.releases.length, 1);
  });

  test("Studio on another channel of the account: the tool's tab is sent to the stored channel's page", async () => {
    const s = served();
    const { loginId } = (await (await post(s.a, "/api/logins", bearer)).json()) as { loginId: string };
    await s.until(loginId, "waiting");
    s.signIn("UCFakeChannel90000000000");
    s.clock.tick();
    await s.login.idle();
    const done = await s.status(loginId);
    assert.equal(done.state, "done", done.message);
    assert.equal(done.sameChannel, true);
    assert.ok(s.gotos.includes(`${STUDIO}/channel/${FAKE_CHANNEL_ID}`));
  });

  test("{ new: true } on an empty database: the channel row on profile main; a second one on a new profile", async () => {
    const db = memDb();
    const s = served(undefined, db);
    assert.deepEqual(((await (await get(s.a, "/api/channels")).json()) as { channels: unknown[] }).channels, []);
    const res = await post(s.a, "/api/logins", bearer, { new: true });
    assert.equal(res.status, 202);
    const { loginId } = (await res.json()) as { loginId: string };
    await s.until(loginId, "waiting");
    assert.equal((await s.status(loginId)).channelId, null);
    s.signIn(FAKE_CHANNEL_ID);
    s.clock.tick();
    await s.login.idle();
    const done = await s.status(loginId);
    assert.equal(done.state, "done", done.message);
    assert.equal(done.channelId, FAKE_CHANNEL_ID);
    assert.equal(done.newChannel, true);
    assert.equal(s.browser.calls[0]?.profile, "main");
    const channels = ((await (await get(s.a, "/api/channels")).json()) as { channels: { id: string }[] }).channels;
    assert.deepEqual(
      channels.map((c) => c.id),
      [FAKE_CHANNEL_ID],
    );

    const second = served(undefined, db);
    const { loginId: id2 } = (await (await post(second.a, "/api/logins", bearer, { new: true })).json()) as {
      loginId: string;
    };
    await second.until(id2, "waiting");
    second.signIn("UCFakeChannel90000000000");
    second.clock.tick();
    await second.login.idle();
    assert.equal((await second.status(id2)).state, "done");
    assert.equal(second.browser.calls[0]?.profile, "channel-2");
  });
});

describe("POST /api/logins/:id/choose", () => {
  const OTHER = "UCFakeChannel90000000000";

  test("the token or a one-time same-origin nonce, as the other sign-in routes", async () => {
    const login = new FakeLogin();
    const a = app(database(), { capture: new FakeCapture(), login, nonces: new NonceStore() });
    const attempts: Record<string, string>[] = [
      {},
      { Authorization: "Bearer wrong" },
      { "X-Capture-Nonce": "made-up" },
    ];
    for (const h of attempts) {
      const res = await post(a, `/api/logins/${ID}/choose`, h, { channelId: FAKE_CHANNEL_ID });
      assert.equal(res.status, 401, JSON.stringify(h));
    }
    const choose = (nonce: string, h = browserHeaders()) =>
      a.request(`/api/logins/${ID}/choose`, {
        method: "POST",
        headers: { ...h, "X-Capture-Nonce": nonce },
        body: JSON.stringify({ channelId: FAKE_CHANNEL_ID }),
      });
    assert.equal((await choose(await nonceFor(a), browserHeaders({ "Sec-Fetch-Site": "cross-site" }))).status, 403);
    const good = await nonceFor(a);
    assert.equal((await choose(good)).status, 202);
    assert.equal((await choose(good)).status, 401, "a nonce works once");
    assert.equal((await post(a, `/api/logins/${ID}/choose`, bearer, { action: "try_again" })).status, 202);
    assert.deepEqual(login.chosen, [{ channelId: FAKE_CHANNEL_ID }, { action: "try_again" }]);
  });

  test("the body is a channel id or one action; ids are checked before the service sees them", async () => {
    const login = new FakeLogin();
    const a = app(database(), { capture: new FakeCapture(), login });
    const bad = async (body: unknown, field: string) => {
      const res = await post(a, `/api/logins/${ID}/choose`, bearer, body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(((await res.json()) as { field: string }).field, field);
    };
    await bad({}, "action");
    await bad([], "body");
    await bad({ channelId: "demo" }, "channelId");
    await bad({ channelId: "../x" }, "channelId");
    await bad({ channelId: 7 }, "channelId");
    await bad({ channelId: FAKE_CHANNEL_ID, action: "try_again" }, "action");
    await bad({ action: "click" }, "action");
    await bad({ channelId: FAKE_CHANNEL_ID, url: "https://example.com/" }, "url");
    assert.equal((await post(a, "/api/logins/not-an-id/choose", bearer, { channelId: FAKE_CHANNEL_ID })).status, 400);
    assert.equal(
      (await post(a, "/api/logins/ffffffffffffffff/choose", bearer, { channelId: FAKE_CHANNEL_ID })).status,
      404,
    );
    assert.deepEqual(login.chosen, []);
  });

  test("409 when the sign-in waits for no choice, 400 for a channel or action it does not offer", async () => {
    const login = new FakeLogin();
    const a = app(database(), { capture: new FakeCapture(), login });
    const cases: [LoginError, number][] = [
      [new LoginError("not_choosing", "not waiting"), 409],
      [new LoginError("not_listed", "not listed"), 400],
      [new LoginError("not_offered", "not offered"), 400],
    ];
    for (const [err, status] of cases) {
      login.chooseFail = err;
      const res = await post(a, `/api/logins/${ID}/choose`, bearer, { channelId: FAKE_CHANNEL_ID });
      assert.equal(res.status, status, err.code);
      assert.deepEqual(await res.json(), { error: err.code, message: err.message });
    }
  });

  test("with the service: the list in the status, a pick outside it refused, a pick opens the channel and saves it", async () => {
    const home = join(dir, `choose-${Math.random().toString(36).slice(2)}`);
    writeConfig(home, { termsAcceptedAt: "2026-11-30T12:00:00.000Z", termsSha256: termsNotice().sha256 });
    const db = memDb();
    ensureChannel(db, { id: FAKE_CHANNEL_ID, alias: "demo", title: "Demo", profile: "main" });
    let signed = false;
    const page = new FakePage({
      afterGoto: (url) => {
        if (!signed) return SIGN_IN;
        const asked = /\/channel\/(UC[\w-]{22})$/.exec(url)?.[1];
        if (asked) page.identity = { ...page.identity, channelId: asked };
        return `${STUDIO}/channel/${page.identity.channelId}`;
      },
      record: () => pageRequest({ channel: page.identity.channelId as string }),
      get: () => ({
        status: 200,
        text: switcherAnswer([
          { id: FAKE_CHANNEL_ID, title: "Demo", selected: true },
          { id: OTHER, title: "Second", handle: "@second" },
        ]),
      }),
    });
    page.cookieJar = testCookies();
    const browser = fakeAttach(() => page);
    const clock = steppedClock();
    const login = createLoginService({
      db,
      home,
      attach: browser.attach,
      sleep: clock.sleep,
      now: clock.now,
      fetch: (async () => {
        throw new Error("no network");
      }) as typeof fetch,
    });
    const a = app(db, { capture: new FakeCapture(), login });
    const status = async (id: string) => (await (await get(a, `/api/logins/${id}`)).json()) as LoginStatus;
    const until = async (id: string, state: string) => {
      for (let i = 0; i < 200; i++) {
        if ((await status(id)).state === state) return;
        await new Promise((r) => setImmediate(r));
      }
      assert.fail(`never reached ${state}: ${(await status(id)).state}`);
    };
    const { loginId } = (await (await post(a, "/api/logins", bearer, { new: true })).json()) as { loginId: string };
    await until(loginId, "waiting");
    signed = true;
    page.current = `${STUDIO}/channel/${FAKE_CHANNEL_ID}`;
    clock.tick();
    await until(loginId, "choose_channel");
    const st = await status(loginId);
    assert.deepEqual(
      st.choice?.channels?.map((c) => [c.channelId, c.title, c.handle, c.added, c.pickable, c.shown]),
      [
        [FAKE_CHANNEL_ID, "Demo", null, true, false, true],
        [OTHER, "Second", "@second", false, true, false],
      ],
    );
    const refused = await post(a, `/api/logins/${loginId}/choose`, bearer, { channelId: FAKE_CHANNEL_ID });
    assert.equal(refused.status, 400);
    assert.equal(((await refused.json()) as { error: string }).error, "not_listed");
    const res = await post(a, `/api/logins/${loginId}/choose`, bearer, { channelId: OTHER });
    assert.equal(res.status, 202);
    assert.equal(((await res.json()) as LoginStatus).state, "waiting");
    await login.idle();
    const done = await status(loginId);
    assert.equal(done.state, "done", done.message);
    assert.equal(done.channelId, OTHER);
    assert.equal(done.sessionSaved, true);
    const late = await post(a, `/api/logins/${loginId}/choose`, bearer, { channelId: OTHER });
    assert.equal(late.status, 409);
    assert.equal(((await late.json()) as { error: string }).error, "not_choosing");
    assert.deepEqual(browser.releases, [{ keepOpen: false }]);

    const second = (await (await post(a, "/api/logins", bearer, { new: true })).json()) as { loginId: string };
    await until(second.loginId, "choose_channel");
    assert.equal((await post(a, `/api/logins/${second.loginId}/cancel`, bearer, {})).status, 202);
    await login.idle();
    assert.equal((await status(second.loginId)).state, "cancelled");
    assert.equal(browser.releases.length, 2, "the window is released after a cancel");
  });
});
