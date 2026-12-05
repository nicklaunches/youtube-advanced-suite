import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { writeConfig } from "../../src/core/browser/profile.ts";
import { termsNotice } from "../../src/core/browser/terms.ts";
import { ACCOUNT_SWITCHER_URL } from "../../src/core/parsers/account-switcher.ts";
import { SavedSession } from "../../src/core/session/store.ts";
import { LoginError, type LoginStatus } from "../../src/server/login-hook.ts";
import { createLoginService, LOGIN_MESSAGES } from "../../src/service/login-service.ts";
import { ProfileLock } from "../../src/service/profile-lock.ts";
import { getChannel, listChannels } from "../../src/storage/queries.ts";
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

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-login-choice-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const noFetch = (async () => {
  throw new Error("no network in tests");
}) as typeof fetch;

const A = FAKE_CHANNEL_ID;
const B = "UCFakeChannel90000000000";
const C = "UCFakeChannel90000000001";
const ACCOUNT = [
  { id: A, title: "Channel A", handle: "@a" },
  { id: B, title: "Channel B", handle: "@b" },
  { id: C, title: "Channel C" },
];

let homes = 0;
function acceptedHome(): string {
  const home = join(dir, `home-${++homes}`);
  writeConfig(home, { termsAcceptedAt: "2026-11-30T12:00:00.000Z", termsSha256: termsNotice().sha256 });
  return home;
}

/**
 * A Google account with the channels of ACCOUNT, signed in on `shown` once `signIn()` is called. A navigation to a
 * channel's Studio page switches to it only when `canOpen` says so; the switcher lists `listed`, marking the shown one.
 */
function accountPage(
  shown: string,
  o: { canOpen?: (id: string) => boolean; listed?: typeof ACCOUNT | null; signedIn?: boolean } = {},
) {
  let signed = o.signedIn ?? false;
  const gotos: string[] = [];
  const listed = o.listed === undefined ? ACCOUNT : o.listed;
  const page = new FakePage({
    afterGoto: (url) => {
      gotos.push(url);
      if (!signed) return SIGN_IN;
      const asked = /\/channel\/(UC[\w-]{22})$/.exec(url)?.[1];
      if (asked && (o.canOpen?.(asked) ?? true)) page.identity = { ...page.identity, channelId: asked };
      return `${STUDIO}/channel/${page.identity.channelId}`;
    },
    record: () => pageRequest({ channel: page.identity.channelId as string }),
    get: () =>
      listed
        ? {
            status: 200,
            text: switcherAnswer(listed.map((c) => ({ ...c, selected: c.id === page.identity.channelId }))),
          }
        : { status: 500, text: "" },
  });
  page.identity = { ...page.identity, channelId: shown, title: "Shown" };
  page.cookieJar = testCookies();
  return {
    page,
    gotos,
    signIn: () => {
      signed = true;
      page.current = `${STUDIO}/channel/${page.identity.channelId}`;
    },
    /** The user switches channels in the window by hand. */
    switchTo: (id: string) => {
      page.identity = { ...page.identity, channelId: id };
      page.current = `${STUDIO}/channel/${id}`;
    },
  };
}

function served(p: ReturnType<typeof accountPage>, o: { db?: ReturnType<typeof memDb>; timeoutMs?: number } = {}) {
  const home = acceptedHome();
  const db = o.db ?? memDb();
  const browser = fakeAttach(() => p.page);
  const clock = steppedClock();
  const lock = new ProfileLock();
  const states: LoginStatus[] = [];
  const service = createLoginService({
    db,
    home,
    lock,
    attach: browser.attach,
    sleep: clock.sleep,
    now: clock.now,
    fetch: noFetch,
    ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
    onState: (s) => states.push(structuredClone(s)),
  });
  const settle = async () => {
    for (let i = 0; i < 100 && !clock.sleeping() && service.activeLoginId !== null; i++)
      await new Promise((r) => setImmediate(r));
  };
  const status = async (id: string) => (await service.status(id)) as LoginStatus;
  /** Lets the run go on until it shows `state` again (a choice after an answer). */
  const until = async (id: string, state: string) => {
    for (let i = 0; i < 200 && service.activeLoginId !== null; i++) {
      if ((await status(id)).state === state) return;
      await new Promise((r) => setImmediate(r));
    }
    assert.equal((await status(id)).state, state);
  };
  return { home, db, browser, clock, lock, states, service, settle, status, until };
}

async function startNew(s: ReturnType<typeof served>, p: ReturnType<typeof accountPage>) {
  const { loginId } = await s.service.startLogin({ new: true });
  await s.settle();
  p.signIn();
  s.clock.tick();
  await s.settle();
  return loginId;
}

describe("adding a channel from an account with several channels", () => {
  test("the list is shown with the added ones not pickable; a pick opens that channel and saves it", async () => {
    const db = memDb();
    ensureChannel(db, { id: A, alias: "a", title: "Channel A", profile: "main" });
    const p = accountPage(A);
    const s = served(p, { db });
    const loginId = await startNew(s, p);
    const st = await s.status(loginId);
    assert.equal(st.state, "choose_channel", st.message);
    assert.equal(st.message, LOGIN_MESSAGES.chooseSeveral);
    assert.equal(st.channelId, null);
    assert.deepEqual(st.choice, {
      reason: "several_channels",
      channels: [
        { channelId: A, title: "Channel A", handle: "@a", shown: true, requested: false, added: true, pickable: false },
        {
          channelId: B,
          title: "Channel B",
          handle: "@b",
          shown: false,
          requested: false,
          added: false,
          pickable: true,
        },
        {
          channelId: C,
          title: "Channel C",
          handle: null,
          shown: false,
          requested: false,
          added: false,
          pickable: true,
        },
      ],
      shown: { channelId: A, title: "Shown" },
      canTryAgain: false,
      canAddShown: false,
    });
    assert.ok(!JSON.stringify(st).includes("avatar"), "Studio's picture URL is not passed on");
    assert.deepEqual(p.page.gets, [ACCOUNT_SWITCHER_URL]);
    assert.deepEqual(s.browser.releases, []);
    assert.equal(s.lock.holder("channel-2"), "login");

    await assert.rejects(
      s.service.choose(loginId, { channelId: A }),
      (e) => e instanceof LoginError && e.code === "not_listed",
      "an added channel is not pickable here",
    );
    await assert.rejects(
      s.service.choose(loginId, { channelId: "UCFakeChannel90000000009" }),
      (e) => e instanceof LoginError && e.code === "not_listed",
    );
    await assert.rejects(
      s.service.choose(loginId, { action: "try_again" }),
      (e) => e instanceof LoginError && e.code === "not_offered",
    );
    await assert.rejects(
      s.service.choose(loginId, { action: "add_shown" }),
      (e) => e instanceof LoginError && e.code === "not_offered",
    );
    assert.equal((await s.status(loginId)).state, "choose_channel");

    const picked = await s.service.choose(loginId, { channelId: B });
    assert.equal(picked?.state, "waiting");
    assert.equal(picked?.message, LOGIN_MESSAGES.openingPick);
    assert.equal(picked?.choice, undefined);
    await assert.rejects(
      s.service.choose(loginId, { channelId: C }),
      (e) => e instanceof LoginError && e.code === "not_choosing",
      "one answer per question",
    );
    await s.service.idle();
    const done = await s.status(loginId);
    assert.equal(done.state, "done", done.message);
    assert.equal(done.channelId, B);
    assert.equal(done.newChannel, true);
    assert.equal(done.sessionSaved, true);
    assert.ok(p.gotos.includes(`${STUDIO}/channel/${B}`));
    assert.equal(getChannel(db, B)?.profile, "channel-2");
    assert.equal(getChannel(db, A)?.profile, "main", "the added channel keeps its profile");
    assert.deepEqual(SavedSession.load(s.home, "channel-2")?.summary().channels, [B]);
    assert.deepEqual(s.browser.releases, [{ keepOpen: false }]);
    assert.equal(s.lock.holder("channel-2"), null);
    assert.deepEqual(
      s.states.map((x) => x.state),
      ["opening", "waiting", "choose_channel", "waiting", "saving", "done"],
    );
  });

  test("one channel in the account, or a list that cannot be read: the channel Studio shows, as before", async () => {
    for (const listed of [[ACCOUNT[0] as (typeof ACCOUNT)[number]], null]) {
      const p = accountPage(A, { listed });
      const s = served(p);
      const loginId = await startNew(s, p);
      await s.service.idle();
      const done = await s.status(loginId);
      assert.equal(done.state, "done", done.message);
      assert.equal(done.channelId, A);
      assert.ok(!s.states.some((x) => x.state === "choose_channel"));
      assert.equal(p.page.gets.length, 1);
    }
  });

  test("every listed channel already added: nothing is pickable, Cancel closes the window", async () => {
    const db = memDb();
    for (const c of ACCOUNT) ensureChannel(db, { id: c.id, profile: c.id === A ? "main" : `p-${c.id.slice(-1)}` });
    const p = accountPage(A);
    const s = served(p, { db });
    const loginId = await startNew(s, p);
    const st = await s.status(loginId);
    assert.equal(st.message, LOGIN_MESSAGES.chooseAllAdded);
    assert.ok(st.choice?.channels?.every((c) => !c.pickable && c.added));
    assert.equal(await s.service.cancel(loginId), true);
    await s.service.idle();
    assert.equal((await s.status(loginId)).state, "cancelled");
    assert.deepEqual(s.browser.releases, [{ keepOpen: false }]);
    assert.equal(listChannels(db).length, 3);
    assert.equal(SavedSession.load(s.home, "channel-4"), null);
  });

  test("no pick before the deadline: timed out with its own sentence, the window closed", async () => {
    const p = accountPage(A);
    const s = served(p, { timeoutMs: 3000 });
    const loginId = await startNew(s, p);
    assert.equal((await s.status(loginId)).state, "choose_channel");
    for (let i = 0; i < 10 && s.service.activeLoginId; i++) {
      s.clock.tick();
      await s.settle();
    }
    await s.service.idle();
    const st = await s.status(loginId);
    assert.equal(st.state, "timed_out");
    assert.equal(st.message, LOGIN_MESSAGES.choiceTimedOut);
    assert.equal(st.choice, undefined);
    assert.deepEqual(s.browser.releases, [{ keepOpen: false }]);
    assert.equal(listChannels(s.db).length, 0);
  });
});

describe("signing in a stored channel while Studio shows another one", () => {
  function storedA() {
    const db = memDb();
    ensureChannel(db, { id: A, alias: "a", title: "Channel A", profile: "main" });
    ensureChannel(db, { id: B, alias: "b", title: "Channel B", profile: "main" });
    return db;
  }

  test("navigation does not switch: the list marks the channel asked for; Try again after a switch by hand", async () => {
    let opened = 0;
    const p = accountPage(B, { signedIn: true, canOpen: () => opened++ < 0 });
    const s = served(p, { db: storedA() });
    const { loginId } = await s.service.startLogin({ channel: "a" });
    await s.settle();
    const st = await s.status(loginId);
    assert.equal(st.state, "choose_channel", st.message);
    assert.equal(st.message, LOGIN_MESSAGES.chooseOther);
    assert.equal(st.choice?.reason, "other_channel");
    assert.deepEqual(
      st.choice?.channels?.map((c) => [c.channelId, c.requested, c.shown, c.pickable]),
      [
        [A, true, false, true],
        [B, false, true, false],
        [C, false, false, false],
      ],
    );
    assert.equal(st.choice?.canTryAgain, false);
    assert.equal(st.choice?.canAddShown, false);
    await assert.rejects(
      s.service.choose(loginId, { channelId: C }),
      (e) => e instanceof LoginError && e.code === "not_listed",
    );

    await s.service.choose(loginId, { channelId: A });
    await s.until(loginId, "choose_channel");
    const again = await s.status(loginId);
    assert.equal(again.state, "choose_channel");
    assert.equal(again.choice?.reason, "not_switched");
    assert.equal(again.message, LOGIN_MESSAGES.notSwitched);
    assert.equal(again.choice?.canTryAgain, true);
    assert.equal(p.gotos.filter((u) => u === `${STUDIO}/channel/${A}`).length, 2, "the asked page, then the pick");
    assert.deepEqual(s.browser.releases, [], "the window stays open");

    const navigations = p.gotos.length;
    p.switchTo(A);
    const trying = await s.service.choose(loginId, { action: "try_again" });
    assert.equal(trying?.message, LOGIN_MESSAGES.tryingAgain);
    await s.service.idle();
    assert.equal(p.gotos.length, navigations, "Try again does not navigate");
    const done = await s.status(loginId);
    assert.equal(done.state, "done", done.message);
    assert.equal(done.sameChannel, true);
    assert.equal(done.message, LOGIN_MESSAGES.done);
    assert.deepEqual(SavedSession.load(s.home, "main")?.summary().channels, [A]);
    assert.deepEqual(s.browser.releases, [{ keepOpen: false }]);
  });

  test("the pick switches: done for the channel asked for", async () => {
    let tries = 0;
    const p = accountPage(B, { signedIn: true, canOpen: () => ++tries > 1 });
    const s = served(p, { db: storedA() });
    const { loginId } = await s.service.startLogin({ channel: "a" });
    await s.settle();
    assert.equal((await s.status(loginId)).state, "choose_channel");
    await s.service.choose(loginId, { channelId: A });
    await s.service.idle();
    const done = await s.status(loginId);
    assert.equal(done.state, "done", done.message);
    assert.equal(done.sameChannel, true);
    assert.equal(done.channelId, A);
  });

  test("the account does not list the channel: Try again and adding the shown one are offered", async () => {
    const p = accountPage(C, {
      signedIn: true,
      canOpen: () => false,
      listed: [ACCOUNT[2] as (typeof ACCOUNT)[number]],
    });
    const s = served(p, { db: storedA() });
    const { loginId } = await s.service.startLogin({ channel: "a" });
    await s.settle();
    const st = await s.status(loginId);
    assert.equal(st.message, LOGIN_MESSAGES.chooseUnlisted);
    assert.equal(st.choice?.canTryAgain, true);
    assert.equal(st.choice?.canAddShown, true);
    assert.deepEqual(
      st.choice?.channels?.map((c) => c.pickable),
      [false],
    );
    await s.service.choose(loginId, { action: "try_again" });
    await s.until(loginId, "choose_channel");
    const still = await s.status(loginId);
    assert.equal(still.state, "choose_channel", "still another channel after Try again");
    assert.equal(still.choice?.reason, "other_channel");
    await s.service.cancel(loginId);
    await s.service.idle();
    assert.equal((await s.status(loginId)).state, "cancelled");
    assert.equal(getChannel(s.db, C), null, "nothing stored after a cancel");
    assert.deepEqual(s.browser.releases, [{ keepOpen: false }]);
  });

  test("no list and the shown channel already stored: Try again only", async () => {
    const p = accountPage(B, { signedIn: true, canOpen: () => false, listed: null });
    const s = served(p, { db: storedA() });
    const { loginId } = await s.service.startLogin({ channel: "a" });
    await s.settle();
    const st = await s.status(loginId);
    assert.equal(st.message, LOGIN_MESSAGES.chooseNoList);
    assert.equal(st.choice?.channels, null);
    assert.equal(st.choice?.canTryAgain, true);
    assert.equal(st.choice?.canAddShown, false);
    await assert.rejects(
      s.service.choose(loginId, { action: "add_shown" }),
      (e) => e instanceof LoginError && e.code === "not_offered",
    );
    await assert.rejects(
      s.service.choose(loginId, { channelId: A }),
      (e) => e instanceof LoginError && e.code === "not_listed",
    );
    p.switchTo(A);
    await s.service.choose(loginId, { action: "try_again" });
    await s.service.idle();
    assert.equal((await s.status(loginId)).sameChannel, true);
  });

  test("choose on an unknown id is null; on a sign-in that waits for no choice it is not_choosing", async () => {
    const p = accountPage(A);
    const s = served(p, { db: storedA() });
    assert.equal(await s.service.choose("0123456789abcdef", { channelId: A }), null);
    const { loginId } = await s.service.startLogin({ channel: "a" });
    await s.settle();
    assert.equal((await s.status(loginId)).state, "waiting");
    await assert.rejects(
      s.service.choose(loginId, { channelId: A }),
      (e) => e instanceof LoginError && e.code === "not_choosing",
    );
    p.signIn();
    s.clock.tick();
    await s.service.idle();
    const done = await s.status(loginId);
    assert.equal(done.state, "done");
    assert.equal(p.page.gets.length, 0, "the list is read only when a choice is needed");
    await assert.rejects(
      s.service.choose(loginId, { channelId: A }),
      (e) => e instanceof LoginError && e.code === "not_choosing",
    );
  });
});
