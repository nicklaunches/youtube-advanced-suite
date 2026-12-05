import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { ExitCode } from "../../src/cli/context.ts";
import { runCli } from "../../src/cli/main.ts";
import { profilePaths, writeConfig } from "../../src/core/browser/profile.ts";
import { termsNotice } from "../../src/core/browser/terms.ts";
import { CaptureError } from "../../src/server/capture-hook.ts";
import { createCaptureService, type StudioConnection } from "../../src/service/capture-service.ts";
import {
  PROFILE_LOCK_MAX_AGE_MS,
  ProfileLock,
  profileLockPath,
  readProfileLock,
} from "../../src/service/profile-lock.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { fakeThumbnailHost } from "../../src/testing/fake-thumbnails.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { memDb } from "../support/helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-lock-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let homes = 0;

function newHome(): string {
  const home = join(dir, `home-${++homes}`);
  writeConfig(home, { termsAcceptedAt: "2026-11-30T12:00:00.000Z", termsSha256: termsNotice().sha256 });
  return home;
}

/** A pid that belonged to a process that has ended. */
function deadPid(): number {
  return spawnSync(process.execPath, ["-e", ""]).pid as number;
}

function service(home: string, gate: Promise<void>) {
  const studio = new FakeStudio({ videoCount: 1, days: 5 });
  const db = memDb();
  ensureChannel(db, { id: studio.channelId, alias: "demo", profile: "main" });
  const transport = new FakeTransport(async (path, body) => {
    await gate;
    return studio.handle(path, body);
  });
  const connection: StudioConnection = {
    identify: async () => ({
      state: "signed_in",
      identity: { channelId: studio.channelId, channelTitle: "Demo", uiLanguage: "en", clientVersion: "1.0" },
    }),
    transport: () => Object.assign(transport, { prepare: async () => ({ channelId: studio.channelId }) }),
    release: async () => {},
  };
  return createCaptureService({
    db,
    home,
    toolVersion: "test",
    connect: async () => connection,
    fetch: fakeThumbnailHost(),
    engine: { delayMs: 0, jitterMs: 0, sleep: async () => {} },
  });
}

describe("profile lock file", () => {
  test("two services on one data folder never capture the same profile at once", async () => {
    const home = newHome();
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const a = service(home, gate);
    const b = service(home, Promise.resolve());
    await a.startCapture({ channel: "demo", preset: "quick" });
    const held = JSON.parse(readFileSync(profileLockPath(home, "main"), "utf8"));
    assert.deepEqual(Object.keys(held).sort(), ["pid", "since", "use"]);
    assert.equal(held.pid, process.pid);
    assert.equal(held.use, "capture");
    if (process.platform !== "win32") assert.equal(statSync(profileLockPath(home, "main")).mode & 0o777, 0o600);
    await assert.rejects(
      b.startCapture({ channel: "demo", preset: "quick" }),
      (e: unknown) => e instanceof CaptureError && e.code === "busy",
    );
    open();
    await a.idle();
    assert.equal(existsSync(profileLockPath(home, "main")), false, "the lock file stays after the run");
    await b.startCapture({ channel: "demo", preset: "quick" });
    await b.idle();
    assert.equal(existsSync(profileLockPath(home, "main")), false);
  });

  test("a sign-in in one process keeps a capture in another off the profile", () => {
    const home = newHome();
    const login = new ProfileLock(home).take("main", "login");
    assert.ok(login);
    assert.equal(new ProfileLock(home).take("main", "capture"), null);
    assert.equal(readProfileLock(home, "main")?.use, "login");
    assert.ok(new ProfileLock(home).take("other", "capture"), "another profile is free");
    login();
    const capture = new ProfileLock(home).take("main", "capture");
    assert.ok(capture);
    capture();
  });

  test("a stale lock file is replaced: its process is gone, it cannot be read, or it is older than a day", () => {
    const home = newHome();
    const path = profileLockPath(home, "main");
    mkdirSync(profilePaths(home, "main").dir, { recursive: true });
    for (const stale of [
      JSON.stringify({ pid: deadPid(), use: "capture", since: new Date().toISOString() }),
      "not json",
      JSON.stringify({
        pid: process.pid,
        use: "capture",
        since: new Date(Date.now() - PROFILE_LOCK_MAX_AGE_MS - 60_000).toISOString(),
      }),
    ]) {
      writeFileSync(path, stale);
      assert.equal(readProfileLock(home, "main"), null);
      const release = new ProfileLock(home).take("main", "capture");
      assert.ok(release, `not taken over: ${stale}`);
      assert.equal(JSON.parse(readFileSync(path, "utf8")).pid, process.pid);
      release();
    }
  });

  test("release leaves a lock file that another holder wrote since", () => {
    const home = newHome();
    const release = new ProfileLock(home).take("main", "capture");
    assert.ok(release);
    const other = JSON.stringify({ pid: process.pid, use: "login", since: "2099-01-01T00:00:00.000Z" });
    writeFileSync(profileLockPath(home, "main"), other);
    release();
    assert.equal(readFileSync(profileLockPath(home, "main"), "utf8"), other);
  });

  test("plaudo-yt capture takes the same lock and stops when the profile is held", async () => {
    const home = newHome();
    const held = new ProfileLock(home).take("main", "capture");
    assert.ok(held);
    let stderr = "";
    const code = await runCli(["capture", "--mode", "http"], {
      env: { PLAUDO_HOME: home, PLAUDO_CHROME: join(dir, "no-such-chrome") },
      stdout: { write: () => {} },
      stderr: { write: (s: string) => (stderr += s) },
    });
    held();
    assert.equal(code, ExitCode.failedTasks);
    assert.match(stderr, /profile main is in use by another capture \(process \d+\); wait for it to finish/);
    const free = await runCli(["capture", "--mode", "http"], {
      env: { PLAUDO_HOME: home, PLAUDO_CHROME: join(dir, "no-such-chrome") },
      stdout: { write: () => {} },
      stderr: { write: () => {} },
    });
    assert.equal(free, ExitCode.signedOut, "without a saved session the capture needs a sign-in");
    assert.equal(existsSync(profileLockPath(home, "main")), false, "the CLI left its lock file");
  });
});
