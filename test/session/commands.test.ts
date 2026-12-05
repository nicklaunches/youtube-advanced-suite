import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { ExitCode } from "../../src/cli/context.ts";
import { runCli } from "../../src/cli/main.ts";
import { profilePaths, readConfig, writeConfig } from "../../src/core/browser/profile.ts";
import { termsAccepted, termsMessage, termsNotice, termsState } from "../../src/core/browser/terms.ts";
import { sessionPaths } from "../../src/core/session/store.ts";
import { CaptureError } from "../../src/server/capture-hook.ts";
import { createCaptureService } from "../../src/service/capture-service.ts";
import { memDb } from "../support/helpers.ts";
import { writeTestSession } from "./support.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-sesscmd-"));
after(() => rmSync(dir, { recursive: true, force: true }));

async function run(home: string, ...argv: string[]) {
  return await runWith(join(dir, "no-such-chrome"), home, ...argv);
}

async function runWith(chrome: string, home: string, ...argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, {
    env: { PLAUDO_HOME: home, PLAUDO_CHROME: chrome },
    stdout: { write: (s: string) => (stdout += s) },
    stderr: { write: (s: string) => (stderr += s) },
  });
  return { code, stdout, stderr };
}

describe("a changed notice is asked for again", () => {
  const home = join(dir, "terms");
  const old = "0".repeat(64);

  test("init shows the new text and wants a yes again; capture, login and Capture now say to run init", async () => {
    assert.equal((await run(home, "init", "--yes")).code, 0);
    writeConfig(home, { ...readConfig(home), termsSha256: old });
    assert.equal(termsState(home), "changed");
    assert.equal(termsAccepted(home), false);
    assert.match(termsMessage(home), /changed since you accepted it/);

    const asked = await run(home, "init");
    assert.equal(asked.code, ExitCode.usage, "accepted silently although the notice changed");
    assert.match(asked.stderr, /The notice changed since you accepted it/);
    assert.match(asked.stderr, /Terms of Service/);
    assert.equal(readConfig(home).termsSha256, old);

    for (const argv of [["capture", "--mode", "http"], ["login"]]) {
      const r = await run(home, ...argv);
      assert.equal(r.code, ExitCode.usage);
      assert.match(r.stderr, /notice changed since you accepted it: run `plaudo-yt init`/);
    }
    const doctor = JSON.parse((await run(home, "doctor", "--json")).stdout);
    const notice = doctor.checks.find((c: { name: string }) => c.name === "notice");
    assert.equal(notice.level, "fail");
    assert.match(notice.detail, /changed/);
    await assert.rejects(
      createCaptureService({ db: memDb(), home, toolVersion: "t" }).startCapture({ channel: "x" }),
      (e) => e instanceof CaptureError && /changed since you accepted it/.test(e.message),
    );

    const again = await run(home, "init", "--yes", "--json");
    assert.equal(again.code, 0);
    assert.equal(JSON.parse(again.stdout).alreadyAccepted, false);
    assert.equal(readConfig(home).termsSha256, termsNotice().sha256);
    assert.equal(termsState(home), "accepted");
  });
});

describe("session commands", () => {
  const home = join(dir, "cmds");

  test("capture: --mode is checked, --cdp is always browser, http without a session says to run login", async () => {
    assert.equal((await run(home, "init", "--yes")).code, 0);
    const bad = await run(home, "capture", "--mode", "fast");
    assert.equal(bad.code, ExitCode.usage);
    assert.match(bad.stderr, /--mode is one of http, browser, auto/);
    const cdp = await run(home, "capture", "--mode", "http", "--cdp", "http://127.0.0.1:9");
    assert.equal(cdp.code, ExitCode.usage);
    assert.match(cdp.stderr, /--cdp always captures in browser mode/);
    const none = await run(home, "capture", "--mode", "http", "--profile", "work");
    assert.equal(none.code, ExitCode.signedOut);
    assert.match(none.stderr, /no saved session: run `plaudo-yt login --profile work`/);
  });

  test("capture without --mode and without a session: exit 3, says to run login, and never starts Chrome", {
    skip: process.platform === "win32",
  }, async () => {
    const chrome = join(dir, "marker-chrome.sh");
    const marker = join(dir, "marker-started");
    writeFileSync(
      chrome,
      `#!/bin/sh\ncase "$*" in *--remote-debugging-port*) touch "${marker}";; esac\necho "Fake Chrome 1.2.3.4"\nexit 1\n`,
    );
    chmodSync(chrome, 0o755);
    const r = await runWith(chrome, home, "capture", "--profile", "nosession");
    assert.equal(r.code, ExitCode.signedOut, r.stderr);
    assert.match(r.stderr, /no saved session: run `plaudo-yt login --profile nosession`/);
    assert.equal(existsSync(marker), false, "Chrome was started");
  });

  test("doctor reports the session without a secret", async () => {
    writeTestSession(home, "work");
    const r = await run(home, "doctor", "--profile", "work", "--json");
    const j = JSON.parse(r.stdout);
    const s = j.checks.find((c: { name: string }) => c.name === "session");
    assert.equal(s.level, "ok");
    assert.match(s.detail, /\(owner-only\), saved \d+ min ago, last rotation never, 9 cookies, channel UCFake/);
    assert.equal(
      j.checks.find((c: { name: string }) => c.name === "chrome").level,
      "warn",
      "Chrome is optional with a session",
    );
    const text = (await run(home, "doctor", "--profile", "work")).stdout;
    assert.match(text, /ok\s+session/);
    assert.doesNotMatch(`${r.stdout}${text}`, /testsecret|SAPISIDHASH/);
    const none = JSON.parse((await run(home, "doctor", "--json")).stdout);
    assert.equal(none.checks.find((c: { name: string }) => c.name === "session").level, "warn");
  });

  test("logout deletes the session file; --purge also the profile folder", async () => {
    writeTestSession(home, "gone");
    mkdirSync(profilePaths(home, "gone").userDataDir, { recursive: true });
    const r = await run(home, "logout", "--profile", "gone", "--json");
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { ok: true, profile: "gone", sessionDeleted: true, profilePurged: false });
    assert.equal(existsSync(sessionPaths(home, "gone").file), false);
    assert.ok(existsSync(profilePaths(home, "gone").userDataDir), "the Chrome profile stays without --purge");
    const again = await run(home, "logout", "--profile", "gone");
    assert.match(again.stdout, /had no saved session/);
    writeTestSession(home, "gone");
    const purge = await run(home, "logout", "--profile", "gone", "--purge");
    assert.equal(purge.code, 0, purge.stderr);
    assert.equal(existsSync(profilePaths(home, "gone").dir), false);
  });
});
