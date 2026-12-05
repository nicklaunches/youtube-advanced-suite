import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { sessionText } from "../../dashboard/lib/capture.ts";
import {
  ADD_CHANNEL_ORIGIN,
  type CaptureTarget,
  captureBody,
  captureCommand,
  channelNotes,
  createCaptureRuns,
  createLoginRuns,
  defaultPick,
  FIRST_CAPTURE_PRESET,
  IDLE_LOGIN,
  IDLE_RUN,
  isChoosing,
  isRunBusy,
  LOGIN_CAPTURE_RUNNING,
  progressText,
  type RunDeps,
  runNeedsSignIn,
} from "../../dashboard/lib/capture-run.ts";
import { acceptNotice, loadSetup, noticeParagraphs } from "../../dashboard/lib/setup.ts";

/** An answer the page's fetch helpers reject with, shaped like `ApiError`. */
class Refused extends Error {
  status: number;
  code: string | null;
  body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    super(typeof body.message === "string" ? body.message : `request failed (${status})`);
    this.status = status;
    this.body = body;
    this.code = typeof body.error === "string" ? body.error : null;
  }
}

type Handler = (body: unknown, headers: Record<string, string>) => unknown;

/** Fetches answered by path from a table; timers run when the test says so. */
function fakeDeps(routes: Record<string, Handler | Handler[]>) {
  const calls: { method: string; path: string; body?: unknown; headers?: Record<string, string> }[] = [];
  const timers: (() => void)[] = [];
  let invalidated = 0;
  const answer = (path: string, body: unknown, headers: Record<string, string>) => {
    const r = routes[path];
    const h = Array.isArray(r) ? (r.length > 1 ? r.shift() : r[0]) : r;
    if (!h) return Promise.reject(new Refused(404, { error: "not_found", message: `no route ${path}` }));
    try {
      return Promise.resolve(h(body, headers));
    } catch (e) {
      return Promise.reject(e);
    }
  };
  const deps: RunDeps = {
    getJson: <T>(path: string, headers: Record<string, string> = {}) => {
      calls.push({ method: "GET", path, headers });
      return answer(path, undefined, headers) as Promise<T>;
    },
    postJson: <T>(path: string, body: unknown, headers: Record<string, string> = {}) => {
      calls.push({ method: "POST", path, body, headers });
      return answer(path, body, headers) as Promise<T>;
    },
    invalidate: () => {
      invalidated++;
    },
    later: (fn) => {
      timers.push(fn);
    },
  };
  return {
    deps,
    calls,
    invalidated: () => invalidated,
    /** Runs the timers that are due and lets their fetches settle. */
    tick: async () => {
      for (const t of timers.splice(0)) t();
      await flush();
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

const nonce = () => ({ nonce: "n-1" });
const CHANNEL: CaptureTarget = { channelId: "UCFakeChannel00000000001", channelKey: "demo", preset: "quick" };
const status =
  (live: Record<string, unknown> | null, run: Record<string, unknown> | null = null) =>
  () => ({
    runId: 5,
    live,
    run,
  });
const text = (s: string) => s.replaceAll("_", " ");

describe("capture targets", () => {
  test("the commands are the ones the empty states always showed", () => {
    assert.equal(captureCommand(CHANNEL), "plaudo-yt capture --channel demo --preset quick");
    assert.equal(captureCommand({ channelId: "UCx", channelKey: "demo" }), "plaudo-yt capture --channel demo");
    assert.equal(
      captureCommand({ channelId: "UCx", channelKey: "demo", videoId: "FakeVid0001" }),
      "plaudo-yt capture --video FakeVid0001",
    );
  });

  test("the request carries the channel id, the preset and the one video, never the origin", () => {
    assert.deepEqual(captureBody({ ...CHANNEL, origin: "dialog" }), { channel: CHANNEL.channelId, preset: "quick" });
    assert.deepEqual(captureBody({ channelId: "UCx", channelKey: "demo" }), { channel: "UCx" });
    assert.deepEqual(captureBody({ channelId: "UCx", channelKey: "demo", videoId: "FakeVid0001" }), {
      channel: "UCx",
      videos: ["FakeVid0001"],
    });
    const several = { channelId: "UCx", channelKey: "demo", videoIds: ["FakeVid0001", "FakeVid0002"] };
    assert.equal(captureCommand(several), "plaudo-yt capture --video FakeVid0001,FakeVid0002");
    assert.deepEqual(captureBody(several), { channel: "UCx", videos: ["FakeVid0001", "FakeVid0002"] });
  });

  test("the session line names the command only when there is no button", () => {
    const setup = { mode: "browser" as const, session: null, maxRequests: 300, delayMs: 1, jitterMs: 1 };
    assert.equal(sessionText(setup).text, "Not signed in yet. Run plaudo-yt login to sign in.");
    assert.equal(sessionText(setup, { signInButton: true }).text, "Not signed in yet. Sign in to capture.");
  });
});

describe("the shared capture run", () => {
  test("starts with a nonce, polls with progress and the server's note, and refreshes every view at the end", async () => {
    const f = fakeDeps({
      "/api/capture/nonce": nonce,
      "/api/captures": () => ({ runId: 5 }),
      "/api/captures/5": [
        status({ state: "running", message: "opening YouTube Studio" }),
        status({ state: "running", progress: { done: 3, total: 40 } }),
        status({ state: "done", progress: { done: 40, total: 40 }, message: "41 requests" }),
      ],
    });
    const runs = createCaptureRuns(f.deps);
    const seen: string[] = [];
    runs.subscribe(() => seen.push(runs.get().phase));
    await runs.start({ ...CHANNEL, origin: "a" });
    await flush();
    assert.deepEqual(f.calls.slice(0, 2), [
      { method: "POST", path: "/api/capture/nonce", body: {}, headers: {} },
      {
        method: "POST",
        path: "/api/captures",
        body: { channel: CHANNEL.channelId, preset: "quick" },
        headers: { "X-Capture-Nonce": "n-1" },
      },
    ]);
    assert.equal(progressText(runs.get(), text), "Run 5 is running, opening YouTube Studio.");
    assert.equal(isRunBusy(runs.get()), true);
    await runs.start(CHANNEL);
    assert.equal(f.calls.filter((c) => c.path === "/api/captures").length, 1, "a second start while one runs");
    await f.tick();
    assert.equal(progressText(runs.get(), text), "Run 5 is running: 3 of 40 tasks.");
    assert.equal(f.invalidated(), 0);
    await f.tick();
    const end = runs.get();
    assert.equal(end.phase, "ended");
    assert.equal(end.target?.origin, "a");
    assert.equal(progressText(end, text), "Run 5 ended: done. 41 requests");
    assert.equal(f.invalidated(), 1, "the views fetch again once");
    assert.equal(seen[0], "starting");
  });

  test("409 with a run id: says so and follows that run; without one: the reason", async () => {
    const f = fakeDeps({
      "/api/capture/nonce": nonce,
      "/api/captures": () => {
        throw new Refused(409, { error: "busy", message: "run 9 is still capturing", runId: 9 });
      },
      "/api/captures/9": status({ state: "running", progress: { done: 1, total: 2 } }, { channelId: "UCother" }),
    });
    const runs = createCaptureRuns(f.deps);
    await runs.start(CHANNEL);
    await flush();
    const r = runs.get();
    assert.equal(r.problem, "busy");
    assert.equal(r.runId, 9);
    assert.equal(r.phase, "running");
    assert.match(progressText(r, text), /^A capture was already running, so this page follows it\. Run 9 is running/);

    const g = fakeDeps({
      "/api/capture/nonce": nonce,
      "/api/captures": () => {
        throw new Refused(409, { error: "busy", message: "a sign-in is in progress for this channel's profile" });
      },
    });
    const other = createCaptureRuns(g.deps);
    await other.start(CHANNEL);
    assert.equal(other.get().phase, "ended");
    assert.equal(other.get().problem, "busy");
    assert.equal(
      progressText(other.get(), text),
      "The capture did not start: a sign-in is in progress for this channel's profile.",
    );
  });

  test("503 from the nonce means the page cannot start captures; the empty state then shows the command", async () => {
    const f = fakeDeps({
      "/api/capture/nonce": () => {
        throw new Refused(503, {
          error: "capture_unavailable",
          message: "capture is not available from the dashboard",
        });
      },
    });
    const runs = createCaptureRuns(f.deps);
    await runs.start(CHANNEL);
    assert.equal(runs.get().problem, "unavailable");
    assert.equal(runs.get().channelId, CHANNEL.channelId);
    assert.equal(f.calls.length, 1, "no capture request without a nonce");
  });

  test("a run that needs a sign-in, and a status that cannot be read twice in a row", async () => {
    const f = fakeDeps({
      "/api/capture/nonce": nonce,
      "/api/captures": () => ({ runId: 5 }),
      "/api/captures/5": status({ state: "needs_login", message: "YouTube Studio answered as signed out." }),
    });
    const runs = createCaptureRuns(f.deps);
    await runs.start(CHANNEL);
    await flush();
    assert.equal(runNeedsSignIn(runs.get()), true);
    assert.equal(
      progressText(runs.get(), (x) => (x === "needs_login" ? "needs sign-in" : x)),
      "Run 5 ended: needs sign-in. YouTube Studio answered as signed out.",
      "the sign-in step is the button or command shown under it, not the server's terminal hint",
    );
    assert.equal(runNeedsSignIn(IDLE_RUN), false);

    const g = fakeDeps({
      "/api/capture/nonce": nonce,
      "/api/captures": () => ({ runId: 6 }),
      "/api/captures/6": () => {
        throw new Refused(500, { message: "boom" });
      },
    });
    const lost = createCaptureRuns(g.deps);
    await lost.start(CHANNEL);
    await flush();
    assert.equal(lost.get().phase, "running", "one failed poll is retried");
    await g.tick();
    assert.equal(lost.get().phase, "ended");
    assert.match(lost.get().message ?? "", /status is unavailable/);
    assert.equal(g.invalidated(), 1);
  });
});

describe("following a run the page did not start", () => {
  const INTERRUPTED =
    "interrupted: the process that ran this capture stopped before it finished. Continue with: plaudo-yt capture --resume 7";

  test("adopt follows a terminal capture with its progress and ends with the stored error", async () => {
    const f = fakeDeps({
      "/api/captures/7": [
        () => ({
          runId: 7,
          live: { state: "running", progress: { done: 40, total: 141 }, message: "started from a terminal" },
          run: { status: "running", error: null, channelId: CHANNEL.channelId },
        }),
        () => ({ runId: 7, live: null, run: { status: "failed", error: INTERRUPTED, channelId: CHANNEL.channelId } }),
      ],
    });
    const runs = createCaptureRuns(f.deps);
    runs.adopt(7, CHANNEL.channelId);
    assert.equal(isRunBusy(runs.get()), true);
    assert.equal(runs.get().target, null, "a run it only follows");
    await flush();
    assert.equal(progressText(runs.get(), text), "Run 7 is running: 40 of 141 tasks, started from a terminal.");
    assert.equal(runs.get().channelId, CHANNEL.channelId);
    await f.tick();
    const end = runs.get();
    assert.equal(end.phase, "ended");
    assert.equal(end.state, "failed");
    assert.equal(progressText(end, text), `Run 7 ended: failed. ${INTERRUPTED}`);
    assert.equal(f.invalidated(), 1);
    runs.adopt(7, CHANNEL.channelId);
    assert.equal(runs.get().phase, "ended", "the run that just ended here is not followed again");
    assert.equal(f.calls.filter((c) => c.path === "/api/captures/7").length, 2);
  });

  test("adopt does nothing while the page starts or follows its own run", async () => {
    const f = fakeDeps({
      "/api/capture/nonce": nonce,
      "/api/captures": () => ({ runId: 5 }),
      "/api/captures/5": status({ state: "running", progress: { done: 1, total: 9 } }),
    });
    const runs = createCaptureRuns(f.deps);
    const starting = runs.start(CHANNEL);
    runs.adopt(8, CHANNEL.channelId);
    await starting;
    await flush();
    assert.equal(runs.get().runId, 5);
    runs.adopt(8, CHANNEL.channelId);
    assert.equal(runs.get().runId, 5);
    assert.equal(runs.get().target, CHANNEL);
    assert.equal(
      f.calls.some((c) => c.path === "/api/captures/8"),
      false,
    );
  });
});

describe("the shared sign-in", () => {
  const loginStatus =
    (state: string, extra: Record<string, unknown> = {}) =>
    () => ({
      loginId: "abcdef0123456789",
      channelId: CHANNEL.channelId,
      state,
      message: `server says ${state}`,
      ...extra,
    });

  test("waiting, then done: refreshes the views and starts the failed capture again, once", async () => {
    const f = fakeDeps({
      "/api/capture/nonce": nonce,
      "/api/logins": () => ({ loginId: "abcdef0123456789" }),
      "/api/logins/abcdef0123456789": [
        loginStatus("waiting"),
        loginStatus("done", { sameChannel: true, sessionSaved: true }),
      ],
    });
    const started: CaptureTarget[] = [];
    const logins = createLoginRuns(f.deps, { start: async (t) => void started.push(t) });
    await logins.start(CHANNEL.channelId, CHANNEL);
    await flush();
    assert.deepEqual(f.calls[1], {
      method: "POST",
      path: "/api/logins",
      body: { channel: CHANNEL.channelId },
      headers: { "X-Capture-Nonce": "n-1" },
    });
    assert.equal(logins.get().phase, "active");
    assert.equal(logins.get().message, "server says waiting");
    await logins.start(CHANNEL.channelId, CHANNEL);
    assert.equal(f.calls.filter((c) => c.path === "/api/logins").length, 1, "one sign-in at a time");
    await f.tick();
    assert.equal(logins.get().phase, "ended");
    assert.equal(logins.get().state, "done");
    assert.deepEqual(started, [CHANNEL]);
    assert.equal(f.invalidated(), 1);
    assert.equal(logins.get().retry, null, "the retry is used up");
  });

  test("after a sign-in, a channel with no finished capture gets a Full capture; one with captures the one asked for", async () => {
    const videos: CaptureTarget = { ...CHANNEL, videoIds: ["FakeVid0001"], origin: "retention" };
    const full: CaptureTarget = {
      channelId: CHANNEL.channelId,
      channelKey: "demo",
      preset: "full",
      origin: "retention",
    };
    const cases: [{ status: string }[], CaptureTarget, CaptureTarget][] = [
      [[{ status: "failed" }, { status: "needs_login" }], videos, full],
      [[], videos, full],
      [[{ status: "needs_login" }, { status: "partial" }], videos, videos],
      [[{ status: "done" }], CHANNEL, CHANNEL],
    ];
    for (const [runs, retry, expected] of cases) {
      const f = fakeDeps({
        "/api/capture/nonce": nonce,
        "/api/logins": () => ({ loginId: "abcdef0123456789" }),
        "/api/logins/abcdef0123456789": loginStatus("done", { sameChannel: true }),
        [`/api/runs?channel=${CHANNEL.channelId}&limit=500`]: () => ({ runs }),
      });
      const started: CaptureTarget[] = [];
      const logins = createLoginRuns(f.deps, { start: async (t) => void started.push(t) });
      await logins.start(CHANNEL.channelId, retry);
      await flush();
      assert.deepEqual(started, [expected], JSON.stringify(runs));
    }
    assert.equal(FIRST_CAPTURE_PRESET, "full");
  });

  test("done on another channel, timed out or cancelled: no capture starts", async () => {
    for (const end of [
      loginStatus("done", { sameChannel: false }),
      loginStatus("timed_out"),
      loginStatus("cancelled"),
    ]) {
      const f = fakeDeps({
        "/api/capture/nonce": nonce,
        "/api/logins": () => ({ loginId: "abcdef0123456789" }),
        "/api/logins/abcdef0123456789": end,
      });
      const started: CaptureTarget[] = [];
      const logins = createLoginRuns(f.deps, { start: async (t) => void started.push(t) });
      await logins.start(CHANNEL.channelId, CHANNEL);
      await flush();
      assert.equal(logins.get().phase, "ended");
      assert.deepEqual(started, []);
    }
  });

  test("cancel asks with a fresh nonce", async () => {
    const f = fakeDeps({
      "/api/capture/nonce": nonce,
      "/api/logins": () => ({ loginId: "abcdef0123456789" }),
      "/api/logins/abcdef0123456789": [loginStatus("waiting"), loginStatus("cancelled")],
      "/api/logins/abcdef0123456789/cancel": () => ({}),
    });
    const logins = createLoginRuns(f.deps, { start: async () => {} });
    await logins.start(CHANNEL.channelId);
    await flush();
    await logins.cancel();
    assert.deepEqual(f.calls.at(-1), {
      method: "POST",
      path: "/api/logins/abcdef0123456789/cancel",
      body: {},
      headers: { "X-Capture-Nonce": "n-1" },
    });
    assert.equal(logins.get().cancelling, true);
    await f.tick();
    assert.equal(logins.get().state, "cancelled");
    assert.equal(logins.get().cancelling, false);
  });

  test("terms, no profile and a server without the button fall back to the command; a capture says to wait", async () => {
    const cases: [Refused, boolean, string | RegExp][] = [
      [new Refused(409, { error: "terms_not_accepted", message: "run `plaudo-yt init` first" }), true, /init/],
      [new Refused(409, { error: "no_profile", message: "no stored profile" }), true, /profile/],
      [new Refused(503, { error: "login_unavailable", message: "off" }), true, "off"],
      [new Refused(409, { error: "capture_running", message: "x", runId: 3 }), false, LOGIN_CAPTURE_RUNNING],
    ];
    for (const [err, fallback, message] of cases) {
      const f = fakeDeps({
        "/api/capture/nonce": nonce,
        "/api/logins": () => {
          throw err;
        },
      });
      const logins = createLoginRuns(f.deps, { start: async () => {} });
      await logins.start(CHANNEL.channelId);
      assert.equal(logins.get().phase, "ended", err.code ?? "");
      assert.equal(logins.get().fallback, fallback, err.code ?? "");
      if (typeof message === "string") assert.equal(logins.get().message, message);
      else assert.match(logins.get().message ?? "", message);
    }
  });

  test("another sign-in in progress is followed, without starting a capture after it", async () => {
    const f = fakeDeps({
      "/api/capture/nonce": nonce,
      "/api/logins": () => {
        throw new Refused(409, { error: "busy", message: "busy", loginId: "1111111111111111" });
      },
      "/api/logins/1111111111111111": () => ({
        loginId: "1111111111111111",
        channelId: CHANNEL.channelId,
        state: "done",
        message: "Signed in.",
        sameChannel: true,
      }),
    });
    const started: CaptureTarget[] = [];
    const logins = createLoginRuns(f.deps, { start: async (t) => void started.push(t) });
    await logins.start(CHANNEL.channelId, CHANNEL);
    await flush();
    assert.equal(logins.get().loginId, "1111111111111111");
    assert.equal(logins.get().state, "done");
    assert.deepEqual(started, []);
  });
});

describe("adding a channel from the page", () => {
  const NEW_ID = "UCFakeChannel00000000002";

  test("startNew posts { new: true } with a nonce, follows the status and starts a Quick capture of the channel shown", async () => {
    const f = fakeDeps({
      "/api/capture/nonce": nonce,
      "/api/logins": () => ({ loginId: "abcdef0123456789" }),
      "/api/logins/abcdef0123456789": [
        () => ({ loginId: "abcdef0123456789", channelId: null, state: "waiting", message: "w", newChannel: true }),
        () => ({
          loginId: "abcdef0123456789",
          channelId: NEW_ID,
          state: "done",
          message: "d",
          newChannel: true,
          sameChannel: true,
        }),
      ],
    });
    const started: CaptureTarget[] = [];
    const logins = createLoginRuns(f.deps, { start: async (t) => void started.push(t) });
    await logins.startNew({ capture: "quick" });
    assert.equal(logins.get().isNew, true);
    assert.equal(logins.get().channelId, null);
    const post = f.calls.find((c) => c.path === "/api/logins");
    assert.deepEqual(post?.body, { new: true });
    assert.equal(post?.headers?.["X-Capture-Nonce"], "n-1");
    await flush();
    assert.equal(logins.get().state, "waiting");
    assert.equal(started.length, 0);
    await f.tick();
    assert.equal(logins.get().state, "done");
    assert.equal(logins.get().channelId, NEW_ID);
    assert.equal(f.invalidated(), 1);
    assert.deepEqual(started, [{ channelId: NEW_ID, channelKey: NEW_ID, preset: "quick", origin: ADD_CHANNEL_ORIGIN }]);
  });

  test("a sign-in that ends without a channel starts no capture; a refusal falls back to the commands", async () => {
    const f = fakeDeps({
      "/api/capture/nonce": nonce,
      "/api/logins": () => ({ loginId: "abcdef0123456789" }),
      "/api/logins/abcdef0123456789": () => ({
        loginId: "abcdef0123456789",
        channelId: null,
        state: "timed_out",
        message: "t",
        newChannel: true,
      }),
    });
    const started: CaptureTarget[] = [];
    const logins = createLoginRuns(f.deps, { start: async (t) => void started.push(t) });
    await logins.startNew({ capture: "quick" });
    await flush();
    assert.equal(logins.get().phase, "ended");
    assert.equal(started.length, 0);

    const refused = fakeDeps({
      "/api/capture/nonce": nonce,
      "/api/logins": () => {
        throw new Refused(409, { error: "terms_not_accepted", message: "accept the notice first" });
      },
    });
    const r = createLoginRuns(refused.deps, { start: async () => {} });
    await r.startNew({ capture: "quick" });
    assert.equal(r.get().fallback, true);
    assert.equal(r.get().isNew, true);
    assert.equal(r.get().message, "accept the notice first");
  });

  test("the notice is read and accepted with a fresh nonce each time, by the hash the page showed", async () => {
    const sha = "a".repeat(64);
    const f = fakeDeps({
      "/api/capture/nonce": [() => ({ nonce: "n-1" }), () => ({ nonce: "n-2" })],
      "/api/setup": () => ({ terms: "missing", notice: { text: "# Notice\n\nRead `this`.", sha256: sha } }),
      "/api/setup/terms": () => ({ terms: "accepted" }),
    });
    const setup = await loadSetup(f.deps);
    assert.equal(setup.terms, "missing");
    assert.deepEqual(f.calls.find((c) => c.path === "/api/setup")?.headers, { "X-Capture-Nonce": "n-1" });
    assert.equal(
      f.calls.some((c) => c.path === "/api/setup/terms"),
      false,
      "reading never accepts",
    );
    await acceptNotice(f.deps, setup.notice.sha256);
    const post = f.calls.find((c) => c.path === "/api/setup/terms");
    assert.deepEqual(post?.body, { sha256: sha });
    assert.equal(post?.headers?.["X-Capture-Nonce"], "n-2");
    assert.equal(f.invalidated(), 1);
  });

  test("the notice's Markdown becomes plain headings and paragraphs", () => {
    assert.deepEqual(noticeParagraphs("# Title\r\n\r\nOne line\nsame paragraph.\n\n\n## Next\n\nLast `code`."), [
      { kind: "heading", text: "Title" },
      { kind: "text", text: "One line\nsame paragraph." },
      { kind: "heading", text: "Next" },
      { kind: "text", text: "Last `code`." },
    ]);
  });

  test("clear forgets an ended run only", async () => {
    const f = fakeDeps({
      "/api/capture/nonce": () => {
        throw new Refused(503, { error: "capture_unavailable", message: "accept the notice" });
      },
    });
    const runs = createCaptureRuns(f.deps);
    await runs.start(CHANNEL);
    assert.equal(runs.get().phase, "ended");
    runs.clear();
    assert.deepEqual(runs.get(), IDLE_RUN);
  });
});

describe("picking a channel while the sign-in waits", () => {
  const ID = "abcdef0123456789";
  const PICK = "UCFakeChannel00000000002";
  const choice = {
    reason: "several_channels",
    channels: [
      {
        channelId: "UCFakeChannel00000000001",
        title: "One",
        handle: null,
        shown: true,
        requested: false,
        added: true,
        pickable: false,
      },
      { channelId: PICK, title: "Two", handle: "@two", shown: false, requested: false, added: false, pickable: true },
    ],
    shown: { channelId: "UCFakeChannel00000000001", title: "One" },
    canTryAgain: false,
    canAddShown: false,
  };
  const choosing = () => ({
    loginId: ID,
    channelId: null,
    state: "choose_channel",
    message: "pick",
    newChannel: true,
    choice,
  });

  test("the status carries the list; choose posts the pick with a fresh nonce; the capture follows the picked channel", async () => {
    const f = fakeDeps({
      "/api/capture/nonce": [() => ({ nonce: "n-1" }), () => ({ nonce: "n-2" })],
      "/api/logins": () => ({ loginId: ID }),
      [`/api/logins/${ID}`]: [
        choosing,
        () => ({ loginId: ID, channelId: PICK, state: "done", message: "d", newChannel: true, sameChannel: true }),
      ],
      [`/api/logins/${ID}/choose`]: () => ({ loginId: ID, channelId: null, state: "waiting", message: "opening" }),
    });
    const started: CaptureTarget[] = [];
    const logins = createLoginRuns(f.deps, { start: async (t) => void started.push(t) });
    await logins.startNew({ capture: "quick" });
    await flush();
    assert.equal(logins.get().state, "choose_channel");
    assert.deepEqual(logins.get().choice, choice);
    await logins.choose({ channelId: PICK });
    const post = f.calls.find((c) => c.path === `/api/logins/${ID}/choose`);
    assert.deepEqual(post?.body, { channelId: PICK });
    assert.equal(post?.headers?.["X-Capture-Nonce"], "n-2");
    assert.equal(logins.get().state, "waiting");
    assert.equal(logins.get().choice, null);
    assert.equal(logins.get().choosing, false);
    await f.tick();
    assert.equal(logins.get().state, "done");
    assert.deepEqual(started, [{ channelId: PICK, channelKey: PICK, preset: "quick", origin: ADD_CHANNEL_ORIGIN }]);
  });

  test("choose does nothing outside choose_channel; a refusal keeps the choice and says why", async () => {
    const f = fakeDeps({
      "/api/capture/nonce": nonce,
      "/api/logins": () => ({ loginId: ID }),
      [`/api/logins/${ID}`]: choosing,
      [`/api/logins/${ID}/choose`]: () => {
        throw new Refused(400, { error: "not_listed", message: "pick one of the channels this sign-in offers" });
      },
    });
    const logins = createLoginRuns(f.deps, { start: async () => {} });
    await logins.choose({ action: "try_again" });
    assert.equal(f.calls.length, 0, "idle: nothing is sent");
    await logins.startNew();
    await flush();
    await logins.choose({ channelId: "UCFakeChannel00000000001" });
    assert.equal(logins.get().state, "choose_channel");
    assert.deepEqual(logins.get().choice, choice);
    assert.equal(logins.get().choosing, false);
    assert.equal(logins.get().message, "The choice did not go through: pick one of the channels this sign-in offers.");
  });
});

describe("the channel list's marks", () => {
  const row = (o: Partial<Parameters<typeof channelNotes>[0]>) => ({
    channelId: "UCFakeChannel00000000001",
    title: "One",
    handle: null,
    shown: false,
    requested: false,
    added: false,
    pickable: true,
    ...o,
  });

  test("preselects the channel asked for, else the only pickable one, else none", () => {
    const a = row({ channelId: "UCFakeChannel00000000001" });
    const b = row({ channelId: "UCFakeChannel00000000002" });
    assert.equal(defaultPick([a, { ...b, requested: true }]), b.channelId);
    assert.equal(defaultPick([a, b]), null);
    assert.equal(defaultPick([{ ...a, pickable: false }, b]), b.channelId);
    assert.equal(defaultPick([{ ...a, pickable: false, requested: true }]), null);
  });

  test("notes: shown in Studio, and why an added channel cannot be added again", () => {
    assert.deepEqual(channelNotes(row({ shown: true, added: true, pickable: false }), true), [
      "Shown in Studio now",
      "Already added: use its own Sign in button",
    ]);
    assert.deepEqual(channelNotes(row({ added: true }), false), []);
  });

  test("isChoosing needs an active sign-in in choose_channel with a choice", () => {
    assert.equal(isChoosing(IDLE_LOGIN), false);
    const choice = {
      reason: "other_channel" as const,
      channels: null,
      shown: { channelId: "UCFakeChannel00000000001", title: null },
      canTryAgain: true,
      canAddShown: false,
    };
    assert.equal(isChoosing({ ...IDLE_LOGIN, phase: "active", state: "choose_channel", choice }), true);
    assert.equal(isChoosing({ ...IDLE_LOGIN, phase: "ended", state: "choose_channel", choice }), false);
    assert.equal(isChoosing({ ...IDLE_LOGIN, phase: "active", state: "waiting", choice }), false);
  });
});
