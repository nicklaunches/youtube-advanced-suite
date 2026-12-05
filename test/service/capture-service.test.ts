import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { CREATOR_CHANNELS_PATH } from "../../src/core/avatar.ts";
import { writeConfig } from "../../src/core/browser/profile.ts";
import type { SignInState } from "../../src/core/browser/session.ts";
import { termsNotice } from "../../src/core/browser/terms.ts";
import { JOIN_PATH, type TransportResponse } from "../../src/core/query/transport.ts";
import { sessionPaths } from "../../src/core/session/store.ts";
import { CaptureError, unavailableCapture } from "../../src/server/capture-hook.ts";
import {
  type CaptureServiceOptions,
  createCaptureService,
  SIGNED_OUT_MESSAGE,
  type StudioConnection,
} from "../../src/service/capture-service.ts";
import { avatarState, getAvatar } from "../../src/storage/avatars.ts";
import type { Db } from "../../src/storage/db.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { getThumbnail } from "../../src/storage/thumbnails.ts";
import { getRun } from "../../src/storage/views.ts";
import { demoAvatarPng } from "../../src/testing/demo-avatar.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { type FakeThumbnailFetch, fakeThumbnailHost } from "../../src/testing/fake-thumbnails.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { app, browserHeaders, PORT, TOKEN } from "../server/setup.ts";
import { SECRET, testChannel, writeTestSession } from "../session/support.ts";
import { memDb } from "../support/helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-service-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const accepted = join(dir, "accepted");
writeConfig(accepted, { termsAcceptedAt: "2026-11-30T12:00:00.000Z", termsSha256: termsNotice().sha256 });
const noSleep = async () => {};

/** A gate that holds every join request until it is opened. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((r) => {
    open = r;
  });
  return { open, opened };
}

interface Fake {
  studio: FakeStudio;
  db: Db;
  transport: FakeTransport;
  connects: string[];
  released: number;
  options: CaptureServiceOptions;
}

function setup(
  o: {
    signIn?: SignInState;
    handler?: (studio: FakeStudio, path: string, body: unknown) => TransportResponse | Promise<TransportResponse>;
    prepare?: () => Promise<{ channelId: string | null }>;
    home?: string;
  } = {},
): Fake {
  const studio = new FakeStudio({ videoCount: 3, days: 20 });
  const db = memDb();
  ensureChannel(db, { id: studio.channelId, alias: "demo", profile: "work" });
  const transport = new FakeTransport((path, body) =>
    o.handler ? o.handler(studio, path, body) : studio.handle(path, body),
  );
  const fake: Fake = {
    studio,
    db,
    transport,
    connects: [],
    released: 0,
    options: {} as CaptureServiceOptions,
  };
  const connection: StudioConnection = {
    identify: async () =>
      o.signIn ?? {
        state: "signed_in",
        identity: { channelId: studio.channelId, channelTitle: "Demo", uiLanguage: "en", clientVersion: "1.0" },
      },
    transport: () =>
      Object.assign(transport, {
        prepare: o.prepare ?? (async () => ({ channelId: studio.channelId })),
      }),
    release: async () => {
      fake.released++;
    },
  };
  fake.options = {
    db,
    home: o.home ?? accepted,
    toolVersion: "test",
    connect: async (profile) => {
      fake.connects.push(profile);
      return connection;
    },
    fetch: fakeThumbnailHost(),
    engine: { delayMs: 0, jitterMs: 0, sleep: noSleep, now: () => new Date("2026-11-30T12:00:00") },
  };
  return fake;
}

describe("capture service", () => {
  test("starts a run, answers with its id at once, reports progress and finishes in the background", async () => {
    const g = gate();
    const f = setup({
      handler: async (studio, path, body) => {
        await g.opened;
        return studio.handle(path, body);
      },
    });
    const service = createCaptureService(f.options);
    const { runId } = await service.startCapture({ channel: "demo", preset: "quick" });
    assert.equal(service.activeRunId, runId);
    assert.equal(getRun(f.db, runId)?.trigger, "api");
    const early = await service.status(runId);
    assert.ok(early && ["planned", "running"].includes(early.state));
    g.open();
    await service.idle();
    const s = await service.status(runId);
    assert.equal(s?.state, "done", s?.message);
    assert.ok(s?.progress && s.progress.total > 0 && s.progress.done === s.progress.total, JSON.stringify(s));
    assert.equal(getRun(f.db, runId)?.status, "done");
    assert.deepEqual(f.connects, ["work"], "the channel's own profile");
    assert.equal(f.released, 1, "the tab is released after the run");
    assert.equal(service.activeRunId, null);
  });

  test("maxVideos: a run that names no videos takes the newest n and backfills none", async () => {
    const f = setup();
    const service = createCaptureService({ ...f.options, maxVideos: 1 });
    const { runId } = await service.startCapture({ channel: "demo", preset: "quick" });
    await service.idle();
    assert.equal(getRun(f.db, runId)?.status, "done");
    const videos = f.db
      .prepare("SELECT DISTINCT entity_id AS id FROM capture_tasks WHERE run_id = :run AND entity_type = 'VIDEO'")
      .all<{ id: string }>({ run: runId });
    assert.equal(videos.length, 1);
  });

  test("one run at a time: a second start is refused as busy", async () => {
    const g = gate();
    const f = setup({
      handler: async (studio, path, body) => {
        await g.opened;
        return studio.handle(path, body);
      },
    });
    const service = createCaptureService(f.options);
    await service.startCapture({ channel: "demo" });
    await assert.rejects(
      service.startCapture({ channel: "demo" }),
      (e) => e instanceof CaptureError && e.code === "busy",
    );
    g.open();
    await service.idle();
    const again = await service.startCapture({ channel: "demo" });
    await service.idle();
    assert.equal((await service.status(again.runId))?.state, "done");
  });

  test("signed out before the run: needs_login with a message that names plaudo-yt login", async () => {
    const f = setup({ signIn: { state: "signed_out", host: "accounts.google.com" } });
    const service = createCaptureService(f.options);
    const { runId } = await service.startCapture({ channel: "demo" });
    await service.idle();
    const s = await service.status(runId);
    assert.equal(s?.state, "needs_login");
    assert.equal(s?.message, SIGNED_OUT_MESSAGE);
    assert.match(s?.message ?? "", /plaudo-yt login/);
    assert.equal(getRun(f.db, runId)?.status, "needs_login");
    assert.equal(f.transport.calls.length, 0);
  });

  test("signed out in the middle of the run: it stops and says to run plaudo-yt login", async () => {
    const f = setup({
      handler: (studio, path, body) =>
        f.transport.calls.length > 2
          ? { status: 401, json: { error: { code: 401, status: "UNAUTHENTICATED" } } }
          : studio.handle(path, body),
    });
    const service = createCaptureService(f.options);
    const { runId } = await service.startCapture({ channel: "demo" });
    await service.idle();
    const s = await service.status(runId);
    assert.equal(s?.state, "needs_login");
    assert.match(s?.message ?? "", /plaudo-yt login/);
    assert.ok(f.transport.calls.length <= 5, `kept sending after sign-out: ${f.transport.calls.length}`);
  });

  test("a sign-in page while recording Studio's request also ends as needs_login", async () => {
    const { SignedOutError } = await import("../../src/core/browser/transport.ts");
    const f = setup({
      prepare: async () => {
        throw new SignedOutError("Studio sent the session to a sign-in page");
      },
    });
    const service = createCaptureService(f.options);
    const { runId } = await service.startCapture({ channel: "demo" });
    await service.idle();
    assert.equal((await service.status(runId))?.state, "needs_login");
  });

  test("Studio showing another channel fails the run without sending anything", async () => {
    const f = setup({
      signIn: {
        state: "signed_in",
        identity: { channelId: "UCFakeChannel90000000000", channelTitle: null, uiLanguage: null, clientVersion: null },
      },
    });
    const service = createCaptureService(f.options);
    const { runId } = await service.startCapture({ channel: "demo" });
    await service.idle();
    const s = await service.status(runId);
    assert.equal(s?.state, "failed");
    assert.match(s?.message ?? "", /another channel/);
    assert.equal(f.transport.calls.length, 0);
  });

  test("refuses unknown presets, unknown channels and a data folder without the accepted notice", async () => {
    const f = setup();
    const service = createCaptureService(f.options);
    await assert.rejects(
      service.startCapture({ channel: "demo", preset: "everything" }),
      (e) => e instanceof CaptureError && e.code === "invalid_options",
    );
    await assert.rejects(
      service.startCapture({ channel: "nope" }),
      (e) => e instanceof CaptureError && e.code === "invalid_options",
    );
    const fresh = setup({ home: join(dir, "not-initialised") });
    await assert.rejects(
      createCaptureService(fresh.options).startCapture({ channel: "demo" }),
      (e) => e instanceof CaptureError && e.code === "not_available" && /plaudo-yt init/.test(e.message),
    );
  });

  test("close cancels the run in progress", async () => {
    const g = gate();
    const f = setup({
      handler: async (studio, path, body) => {
        if (path === JOIN_PATH && f.transport.calls.length > 1) await g.opened;
        return studio.handle(path, body);
      },
    });
    const service = createCaptureService(f.options);
    const { runId } = await service.startCapture({ channel: "demo" });
    while (f.transport.calls.length < 2) await new Promise((r) => setTimeout(r, 5));
    const closing = service.close();
    g.open();
    await closing;
    assert.equal((await service.status(runId))?.state, "cancelled");
    assert.equal(getRun(f.db, runId)?.status, "cancelled");
  });
  test("a run whose work throws past its own handlers is stored failed, and the next start works", async () => {
    const f = setup();
    let failures = 0;
    const flaky = new Proxy(f.db, {
      get(target, key) {
        if (key === "prepare")
          return (sql: string) => {
            if (failures === 0 && sql.includes("UPDATE capture_runs SET status")) {
              failures++;
              throw new Error("database is locked");
            }
            return target.prepare(sql);
          };
        const v = Reflect.get(target, key);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    const broken: StudioConnection = {
      identify: async () => {
        throw new TypeError("identify broke");
      },
      transport: () => f.transport,
      release: async () => {},
    };
    const service = createCaptureService({ ...f.options, db: flaky, connect: async () => broken });
    const { runId } = await service.startCapture({ channel: "demo" });
    await service.idle();
    assert.equal(failures, 1, "ending the run failed once");
    assert.equal(service.activeRunId, null);
    const s = await service.status(runId);
    assert.equal(s?.state, "failed");
    assert.equal(s?.message, "capture failed: database is locked");
    assert.equal(getRun(f.db, runId)?.status, "failed");
    assert.equal(getRun(f.db, runId)?.error, "capture failed: database is locked");

    const next = createCaptureService(f.options);
    const again = await service.startCapture({ channel: "demo" }).catch((e) => e);
    assert.ok(!(again instanceof Error), String(again));
    await service.idle();
    assert.equal((await service.status(again.runId))?.state, "failed", "the broken connection again, but it started");
    const ok = await next.startCapture({ channel: "demo" });
    await next.idle();
    assert.equal((await next.status(ok.runId))?.state, "done");
  });
});

describe("capture service behind the server", () => {
  test("the HTTP answer comes before the run ends, and the run finishes after the request is gone", async () => {
    const g = gate();
    const f = setup({
      handler: async (studio, path, body) => {
        await g.opened;
        return studio.handle(path, body);
      },
    });
    const service = createCaptureService(f.options);
    const a = app(f.db, { capture: service });
    const ac = new AbortController();
    const res = await a.request("/api/captures", {
      method: "POST",
      signal: ac.signal,
      headers: { Host: `127.0.0.1:${PORT}`, Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "demo", preset: "quick" }),
    });
    assert.equal(res.status, 202);
    const { runId } = (await res.json()) as { runId: number };
    ac.abort();
    const busy = await a.request("/api/captures", {
      method: "POST",
      headers: { Host: `127.0.0.1:${PORT}`, Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "demo" }),
    });
    assert.equal(busy.status, 409);
    g.open();
    await service.idle();
    const st = await a.request(`/api/captures/${runId}`, { headers: { Host: `127.0.0.1:${PORT}` } });
    const body = (await st.json()) as { live: { state: string }; run: { status: string } };
    assert.equal(body.live.state, "done");
    assert.equal(body.run.status, "done");
  });

  test("latest limits the run to the newest videos; a bad latest is refused", async () => {
    const f = setup();
    const service = createCaptureService(f.options);
    const a = app(f.db, { capture: service });
    const post = (body: unknown) =>
      a.request("/api/captures", {
        method: "POST",
        headers: { Host: `127.0.0.1:${PORT}`, Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    assert.equal((await post({ channel: "demo", latest: 0 })).status, 400);
    const res = await post({ channel: "demo", preset: "quick", latest: 1 });
    assert.equal(res.status, 202);
    await service.idle();
    const videos = f.db
      .prepare("SELECT DISTINCT entity_id AS id FROM capture_tasks WHERE entity_type = 'VIDEO'")
      .all<{ id: string }>();
    assert.equal(videos.length, 1);
  });

  test("--no-capture-button: the dashboard cannot start a capture, the token still can", async () => {
    const f = setup();
    const service = createCaptureService(f.options);
    const a = app(f.db, { capture: service, dashboardCapture: false });
    const health = (await (await a.request("/api/health", { headers: browserHeaders() })).json()) as {
      capture: { available: boolean; dashboard: boolean };
    };
    assert.deepEqual(health.capture, { available: true, dashboard: false });
    const nonce = await a.request("/api/capture/nonce", { method: "POST", headers: browserHeaders(), body: "{}" });
    assert.equal(nonce.status, 503);
    const res = await a.request("/api/captures", {
      method: "POST",
      headers: { Host: `127.0.0.1:${PORT}`, Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "demo" }),
    });
    assert.equal(res.status, 202);
    await service.idle();
  });
});

describe("capture service: channel avatar", () => {
  const picture = "https://yt3.ggpht.com/fake-picture=s88-c-k";

  test("the run stores the picture before it starts, through the run's own Transport and a plain fetch", async () => {
    const png = demoAvatarPng("service");
    const seen: string[] = [];
    const f = setup({
      handler: (studio, path, body) =>
        path === CREATOR_CHANNELS_PATH
          ? new FakeStudio({ videoCount: 1, days: 3, avatarUrl: picture }).handle(path, body)
          : studio.handle(path, body),
    });
    f.options.fetch = (async (input: string | URL | Request) => {
      seen.push(String(input));
      return new Response(new Uint8Array(png), { headers: { "content-type": "image/png" } });
    }) as typeof fetch;
    const service = createCaptureService(f.options);
    const { runId } = await service.startCapture({ channel: "demo", preset: "channel" });
    await service.idle();
    assert.equal((await service.status(runId))?.state, "done");
    assert.deepEqual(seen, [picture]);
    assert.deepEqual(getAvatar(f.db, f.studio.channelId)?.bytes, png);
  });

  test("a picture that cannot be had does not fail the run", async () => {
    const f = setup({
      handler: (studio, path, body) => {
        if (path === CREATOR_CHANNELS_PATH) throw new Error("no answer");
        return studio.handle(path, body);
      },
    });
    const service = createCaptureService(f.options);
    const { runId } = await service.startCapture({ channel: "demo", preset: "channel" });
    await service.idle();
    assert.equal((await service.status(runId))?.state, "done");
    assert.equal(getRun(f.db, runId)?.status, "done");
    assert.equal(getAvatar(f.db, f.studio.channelId), null);
    assert.equal(avatarState(f.db, f.studio.channelId)?.error, "studio");
  });
});

describe("capture service: thumbnails", () => {
  test("after the analytics the run downloads the missing thumbnails with its plain fetch, not through Studio", async () => {
    const f = setup();
    const service = createCaptureService(f.options);
    const { runId } = await service.startCapture({ channel: "demo", preset: "quick" });
    await service.idle();
    const status = await service.status(runId);
    assert.equal(status?.state, "done");
    assert.match(status?.message ?? "", /, 3 new thumbnails$/);
    const seen = (f.options.fetch as FakeThumbnailFetch).seen;
    assert.deepEqual(
      seen.toSorted(),
      ["FakeVid0001", "FakeVid0002", "FakeVid0003"].map((id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`),
    );
    for (const v of f.studio.videos) assert.ok(getThumbnail(f.db, v.videoId), v.videoId);
    assert.ok(
      f.transport.calls.every((c) => !c.path.includes("ytimg")),
      "no thumbnail goes through the transport",
    );
    const studioRequests = f.transport.calls.filter((c) => c.path !== CREATOR_CHANNELS_PATH).length;
    assert.equal(getRun(f.db, runId)?.requests, studioRequests, "thumbnails are not counted as requests");
  });

  test("the channel preset downloads none", async () => {
    const f = setup();
    const service = createCaptureService(f.options);
    await service.startCapture({ channel: "demo", preset: "channel" });
    await service.idle();
    assert.deepEqual((f.options.fetch as FakeThumbnailFetch).seen, []);
  });
});

describe("capture service: describe", () => {
  const freshHome = (name: string) => {
    const home = join(dir, name);
    mkdirSync(home, { recursive: true });
    return home;
  };

  test("no session file: http mode, no session, the service's pacing, the default cap and the notice state", async () => {
    const f = setup({ home: freshHome("describe-none") });
    const setupInfo = await createCaptureService(f.options).describe("demo");
    assert.deepEqual(setupInfo, {
      mode: "http",
      session: null,
      maxRequests: 300,
      delayMs: 0,
      jitterMs: 0,
      terms: "missing",
    });
    assert.deepEqual(f.connects, [], "describing opens no connection");
  });

  test("a saved session of the channel's profile: http mode, its dates, and no cookie value anywhere", async () => {
    const home = freshHome("describe-saved");
    const f = setup({ home });
    const saved = writeTestSession(home, "work", { channel: testChannel(f.studio.channelId) });
    const service = createCaptureService({ ...f.options, maxRequests: 50 });
    const d = await service.describe(f.studio.channelId);
    assert.equal(d?.mode, "http");
    assert.deepEqual(d?.session, { savedAt: saved.savedAt, refreshedAt: null, hasChannel: true, canSign: true });
    assert.equal(d?.maxRequests, 50);
    const text = JSON.stringify(d);
    for (const value of Object.values(SECRET)) assert.equal(text.includes(value), false, "a cookie value leaked");
    assert.deepEqual(await service.describe("demo"), d, "an alias names the same channel");
  });

  test("a session saved for another channel says so", async () => {
    const home = freshHome("describe-other");
    const f = setup({ home });
    writeTestSession(home, "work", { channel: testChannel("UCFakeChannel90000000000") });
    const d = await createCaptureService(f.options).describe("demo");
    assert.equal(d?.mode, "http");
    assert.equal(d?.session?.hasChannel, false);
  });

  test("a session file that cannot be read gives no session and does not throw or echo it", async () => {
    const home = freshHome("describe-broken");
    const f = setup({ home });
    const { dir: profileDir, file } = sessionPaths(home, "work");
    mkdirSync(profileDir, { recursive: true });
    writeFileSync(file, `{"cookies": "${SECRET.sapisid}"`);
    const d = await createCaptureService(f.options).describe("demo");
    assert.equal(d?.session, null);
    assert.equal(JSON.stringify(d).includes(SECRET.sapisid), false);
  });

  test("--cdp: cdp mode, whatever the profile holds", async () => {
    const home = freshHome("describe-cdp");
    const f = setup({ home });
    writeTestSession(home, "work", { channel: testChannel(f.studio.channelId) });
    const d = await createCaptureService({ ...f.options, cdpUrl: "http://127.0.0.1:9" }).describe("demo");
    assert.equal(d?.mode, "cdp");
    assert.equal(d?.session?.hasChannel, true);
  });

  test("an explicit mode wins over the session file; an unknown channel is null", async () => {
    const f = setup({ home: freshHome("describe-mode") });
    const service = createCaptureService({ ...f.options, mode: "auto" });
    assert.equal((await service.describe("demo"))?.mode, "auto");
    assert.equal(await service.describe("nobody"), null);
  });

  test("the hook without an engine has no describe", () => {
    assert.equal(unavailableCapture.describe, undefined);
  });
});
