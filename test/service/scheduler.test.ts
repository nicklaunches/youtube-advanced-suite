import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { readConfig, writeConfig } from "../../src/core/browser/profile.ts";
import type { SignInState } from "../../src/core/browser/session.ts";
import { termsNotice } from "../../src/core/browser/terms.ts";
import { createCaptureService, type StudioConnection } from "../../src/service/capture-service.ts";
import { ProfileLock } from "../../src/service/profile-lock.ts";
import { createScheduler, runFacts, type SchedulerOptions } from "../../src/service/scheduler.ts";
import { createSettingsService } from "../../src/service/settings-service.ts";
import type { Db } from "../../src/storage/db.ts";
import { createRun, ensureChannel, finishRun, type RecentRun } from "../../src/storage/runs.ts";
import { getRun } from "../../src/storage/views.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { fakeThumbnailHost } from "../../src/testing/fake-thumbnails.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { testChannel, writeTestSession } from "../session/support.ts";
import { steppedClock } from "../support/fake-browser.ts";
import { memDb } from "../support/helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-scheduler-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const HOUR = 60 * 60_000;
const MIN = 60_000;
const noSleep = async () => {};
let homes = 0;

function newHome(accepted = true): string {
  const home = join(dir, `home-${++homes}`);
  writeConfig(home, accepted ? { termsAcceptedAt: "2026-11-30T12:00:00.000Z", termsSha256: termsNotice().sha256 } : {});
  return home;
}

interface Rig {
  db: Db;
  home: string;
  studio: FakeStudio;
  clock: ReturnType<typeof steppedClock>;
  service: ReturnType<typeof createCaptureService>;
  scheduler: ReturnType<typeof createScheduler>;
  connects: { profile: string; httpOnly: boolean }[];
  /** What Studio answers: signed in, signed out, or no connection at all. */
  studioState: "signed_in" | "signed_out" | "unreachable";
  /** When the profile's session was saved, or null without one. */
  sessionAt: number | null;
  advance(ms: number): Promise<void>;
  /** One tick, then waits for the run it started. */
  tickAndWait(): Promise<number | null>;
}

function rig(o: { home?: string; scheduler?: Partial<SchedulerOptions>; gate?: Promise<void> } = {}): Rig {
  const clock = steppedClock(Date.parse("2026-12-01T12:00:00Z"));
  const studio = new FakeStudio({ videoCount: 1, days: 10 });
  const db = memDb();
  const home = o.home ?? newHome();
  ensureChannel(db, { id: studio.channelId, alias: "demo", profile: "main" });
  const transport = new FakeTransport(async (path, body) => {
    await o.gate;
    return studio.handle(path, body);
  });
  const r = {} as Rig;
  const connection: StudioConnection = {
    identify: async (): Promise<SignInState> =>
      r.studioState === "signed_out"
        ? { state: "signed_out", host: "accounts.google.com" }
        : {
            state: "signed_in",
            identity: { channelId: studio.channelId, channelTitle: "Demo", uiLanguage: "en", clientVersion: "1.0" },
          },
    transport: () => Object.assign(transport, { prepare: async () => ({ channelId: studio.channelId }) }),
    release: async () => {},
  };
  const service = createCaptureService({
    db,
    home,
    toolVersion: "test",
    connect: async (profile, c) => {
      r.connects.push({ profile, httpOnly: c?.httpOnly === true });
      if (r.studioState === "unreachable") throw new Error("no network");
      return connection;
    },
    fetch: fakeThumbnailHost(),
    engine: { delayMs: 0, jitterMs: 0, sleep: noSleep, now: () => new Date(clock.now()) },
  });
  const scheduler = createScheduler({
    db,
    home,
    capture: service,
    now: clock.now,
    random: () => 0,
    signedInAt: () => r.sessionAt,
    ...o.scheduler,
  });
  Object.assign(r, {
    db,
    home,
    studio,
    clock,
    service,
    scheduler,
    connects: [],
    studioState: "signed_in",
    sessionAt: clock.now() - HOUR,
    async advance(ms: number) {
      const p = clock.sleep(ms);
      clock.tick();
      await p;
    },
    async tickAndWait() {
      const id = await scheduler.tick();
      await service.idle();
      return id;
    },
  });
  return r;
}

describe("scheduler", () => {
  test("a due channel starts once, stored as schedule, over HTTP only, and not again within the interval", async () => {
    const r = rig();
    const runId = await r.tickAndWait();
    assert.ok(runId);
    const run = getRun(r.db, runId);
    assert.equal(run?.trigger, "schedule");
    assert.equal(run?.status, "done");
    assert.equal(run?.preset, "quick");
    assert.deepEqual(r.connects, [{ profile: "main", httpOnly: true }]);

    assert.equal(await r.tickAndWait(), null, "started again at once");
    const state = r.scheduler.describe(r.studio.channelId);
    assert.equal(state?.status, "scheduled");
    assert.equal(state?.everyHours, 6);
    assert.equal(state?.nextAt, new Date(Date.parse("2026-12-01T12:00:00Z") + 6 * HOUR).toISOString());

    await r.advance(6 * HOUR - MIN);
    assert.equal(await r.tickAndWait(), null, "started before the interval was over");
    await r.advance(2 * MIN);
    const second = await r.tickAndWait();
    assert.ok(second && second !== runId);
    assert.equal(getRun(r.db, second)?.trigger, "schedule");
  });

  test("a due run waits its random delay", async () => {
    const r = rig({ scheduler: { random: () => 0.5, maxDelayMs: 4 * MIN } });
    assert.ok(await r.tickAndWait(), "a channel never captured is due at once");
    await r.advance(6 * HOUR);
    assert.equal(await r.tickAndWait(), null);
    assert.equal(r.scheduler.describe(r.studio.channelId)?.nextAt, new Date(r.clock.now() + 2 * MIN).toISOString());
    await r.advance(2 * MIN);
    assert.ok(await r.tickAndWait());
  });

  test("a schedule missed while the server was off runs once, not once per missed slot", async () => {
    const r = rig();
    const old = Date.parse("2026-11-28T12:00:00Z");
    const id = createRun(r.db, {
      channelId: r.studio.channelId,
      trigger: "api",
      preset: "quick",
      toolVersion: "test",
      startedAt: new Date(old).toISOString(),
    });
    finishRun(r.db, id, { status: "done", finishedAt: new Date(old + MIN).toISOString() });
    assert.ok(await r.tickAndWait());
    assert.equal(await r.tickAndWait(), null);
    await r.advance(HOUR);
    assert.equal(await r.tickAndWait(), null);
  });

  test("a scheduled run that needs a sign-in pauses the channel until a sign-in", async () => {
    const r = rig();
    r.studioState = "signed_out";
    const first = await r.tickAndWait();
    assert.ok(first);
    assert.equal(getRun(r.db, first)?.status, "needs_login");
    await r.advance(7 * HOUR);
    assert.equal(await r.tickAndWait(), null, "ran again while signed out");
    assert.deepEqual(r.scheduler.describe(r.studio.channelId), {
      everyHours: 6,
      status: "paused",
      reason: "signed_out",
      nextAt: null,
      failures: 0,
    });
    r.studioState = "signed_in";
    r.sessionAt = r.clock.now();
    const after = await r.tickAndWait();
    assert.ok(after, "did not resume after the sign-in");
    assert.equal(getRun(r.db, after)?.status, "done");
  });

  test("a manual capture that works also ends the pause", () => {
    const run = (id: number, trigger: string, status: RecentRun["status"], at: string): RecentRun => ({
      id,
      trigger,
      status,
      startedAt: at,
      finishedAt: at,
    });
    const paused = runFacts([run(2, "schedule", "needs_login", "2026-12-01T12:00:00Z")]);
    assert.equal(paused.signedOutAt, Date.parse("2026-12-01T12:00:00Z"));
    const resumed = runFacts([
      run(3, "api", "done", "2026-12-01T13:00:00Z"),
      run(2, "schedule", "needs_login", "2026-12-01T12:00:00Z"),
    ]);
    assert.equal(resumed.signedOutAt, null);
    assert.equal(resumed.lastGoodAt, Date.parse("2026-12-01T13:00:00Z"));
  });

  test("a profile without a saved session is paused and no run is stored", async () => {
    const r = rig();
    r.sessionAt = null;
    assert.equal(await r.tickAndWait(), null);
    assert.equal(r.scheduler.describe(r.studio.channelId)?.reason, "signed_out");
    assert.equal(r.db.prepare("SELECT count(*) AS n FROM capture_runs").get<{ n: number }>()?.n, 0);
    assert.equal(r.connects.length, 0);
  });

  test("the saved session file decides: none pauses, a sign-in after the pause resumes", async () => {
    const r = rig({ scheduler: { signedInAt: undefined } });
    assert.equal(await r.tickAndWait(), null);
    assert.equal(r.scheduler.describe(r.studio.channelId)?.reason, "signed_out");
    writeTestSession(r.home, "main", {
      channel: testChannel(r.studio.channelId, { savedAt: new Date(r.clock.now()).toISOString() }),
    });
    assert.ok(await r.tickAndWait());
  });

  test("after three failures in a row the wait doubles with each further one, up to a day", async () => {
    const r = rig();
    r.studioState = "unreachable";
    const fail = async () => {
      const id = await r.tickAndWait();
      assert.ok(id, "no run started");
      assert.equal(getRun(r.db, id)?.status, "failed");
    };
    const next = () => r.scheduler.describe(r.studio.channelId);
    await fail();
    assert.equal(next()?.nextAt, new Date(r.clock.now() + 6 * HOUR).toISOString());
    assert.equal(next()?.failures, 1);
    await r.advance(6 * HOUR);
    await fail();
    await r.advance(6 * HOUR);
    await fail();
    assert.equal(next()?.reason, "failures");
    assert.equal(next()?.nextAt, new Date(r.clock.now() + 12 * HOUR).toISOString());
    await r.advance(6 * HOUR);
    assert.equal(await r.tickAndWait(), null, "no back-off after three failures");
    await r.advance(6 * HOUR);
    await fail();
    assert.equal(next()?.nextAt, new Date(r.clock.now() + 24 * HOUR).toISOString());
    await r.advance(24 * HOUR);
    await fail();
    assert.equal(next()?.nextAt, new Date(r.clock.now() + 24 * HOUR).toISOString(), "the wait is capped at a day");
    r.studioState = "signed_in";
    await r.advance(24 * HOUR);
    const ok = await r.tickAndWait();
    assert.ok(ok);
    assert.equal(getRun(r.db, ok)?.status, "done");
    assert.equal(next()?.failures, 0);
    assert.equal(next()?.reason, null);
  });

  test("off when set to 0; a change of the setting applies on the next tick", async () => {
    const r = rig();
    const settings = createSettingsService({ home: r.home, scheduler: r.scheduler });
    await settings.update({ autoCapture: { everyHours: 0 } });
    assert.deepEqual(readConfig(r.home).autoCapture, { everyHours: 0 });
    assert.ok(readConfig(r.home).termsSha256, "other settings kept");
    assert.equal(await r.tickAndWait(), null);
    assert.equal(r.scheduler.describe(r.studio.channelId)?.status, "off");
    assert.equal(r.scheduler.describe(r.studio.channelId)?.reason, "setting");
    await settings.update({ autoCapture: { everyHours: 12 } });
    const id = await r.tickAndWait();
    assert.ok(id);
    assert.equal(r.scheduler.describe(r.studio.channelId)?.everyHours, 12);
    assert.equal(r.scheduler.describe(r.studio.channelId)?.nextAt, new Date(r.clock.now() + 12 * HOUR).toISOString());
    assert.deepEqual((await settings.get()).autoCapture, { everyHours: 12, disabledByServer: false });
  });

  test("an interval the tool does not offer reads as the default of 6 hours", () => {
    const r = rig();
    writeConfig(r.home, { ...readConfig(r.home), autoCapture: { everyHours: 3 } });
    assert.equal(r.scheduler.describe(r.studio.channelId)?.everyHours, 6);
  });

  test("nothing runs before the notice is accepted", async () => {
    const r = rig({ home: newHome(false) });
    assert.equal(await r.tickAndWait(), null);
    assert.equal(r.scheduler.describe(r.studio.channelId)?.reason, "terms");
    writeConfig(r.home, { termsAcceptedAt: "2026-11-30T12:00:00.000Z", termsSha256: "0".repeat(64) });
    assert.equal(await r.tickAndWait(), null, "ran on a notice that changed");
    assert.equal(r.connects.length, 0);
  });

  test("--no-auto-capture: off for this server, and start does nothing", async () => {
    const r = rig({ scheduler: { enabled: false } });
    r.scheduler.start();
    assert.equal(await r.tickAndWait(), null);
    assert.equal(r.scheduler.describe(r.studio.channelId)?.reason, "server");
    assert.equal(
      (await createSettingsService({ home: r.home, scheduler: r.scheduler }).get()).autoCapture.disabledByServer,
      true,
    );
    r.scheduler.stop();
  });

  test("a channel without a profile is off", () => {
    const r = rig();
    ensureChannel(r.db, { id: "UCFakeChannel00000000099", alias: "other" });
    assert.equal(r.scheduler.describe("other")?.reason, "no_profile");
    assert.equal(r.scheduler.describe("nobody"), null);
  });

  test("busy or locked means a later tick", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const r = rig({ gate });
    await r.service.startCapture({ channel: "demo", preset: "quick" });
    assert.equal(await r.scheduler.tick(), null, "started while a capture ran");
    open();
    await r.service.idle();

    const other = rig();
    const held = new ProfileLock(other.home).take("main", "login");
    assert.ok(held);
    assert.equal(await other.tickAndWait(), null, "started on a profile another process holds");
    held();
    assert.ok(await other.tickAndWait());
  });

  test("the minute tick runs on its own and stops; its timer never holds the process", async () => {
    const started: number[] = [];
    const r = rig({ scheduler: { tickMs: 5, onStart: (_channel, runId) => started.push(runId) } });
    r.scheduler.start();
    r.scheduler.start();
    for (let i = 0; i < 200 && !started.length; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    r.scheduler.stop();
    await r.service.idle();
    assert.equal(started.length, 1);
    assert.equal(getRun(r.db, started[0] as number)?.trigger, "schedule");
  });
});
