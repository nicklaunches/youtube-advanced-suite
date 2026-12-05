import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { ExitCode } from "../../src/cli/context.ts";
import { runCli } from "../../src/cli/main.ts";
import { ProfileLock } from "../../src/service/profile-lock.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import { FAKE_CHANNEL_ID, FakeStudio } from "../../src/testing/fake-studio.ts";
import { FakePage, fakeAttach, STUDIO } from "../support/fake-browser.ts";
import { googleFetch, testCookies } from "./support.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-login-capture-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const home = join(dir, "home");
const studio = new FakeStudio({ videoCount: 1, days: 5 });

const signedIn = () => {
  const p = new FakePage({ afterGoto: () => `${STUDIO}/channel/${FAKE_CHANNEL_ID}` });
  p.cookieJar = testCookies();
  return p;
};

async function login(argv: string[], fetchFn: typeof fetch = googleFetch(studio)) {
  let stdout = "";
  let stderr = "";
  const code = await runCli(["login", ...argv], {
    env: { PLAUDO_HOME: home, PLAUDO_CHROME: join(dir, "no-such-chrome") },
    stdout: { write: (s: string) => (stdout += s) },
    stderr: { write: (s: string) => (stderr += s) },
    fetch: fetchFn,
    attach: fakeAttach(signedIn).attach,
    sleep: async () => {},
  });
  return { code, stdout, stderr };
}

interface StoredRun {
  id: number;
  trigger: string;
  preset: string;
  status: string;
}

function runs(): StoredRun[] {
  const db = openDatabase(join(home, "db.sqlite"), { readOnly: true });
  try {
    return db
      .prepare("SELECT id, trigger, preset, status FROM capture_runs ORDER BY id")
      .all<StoredRun>()
      .map((r) => ({ ...r }));
  } finally {
    db.close();
  }
}

describe("login starts a full capture once the session is saved", () => {
  before(async () => {
    const init = await runCli(["init", "--yes"], {
      env: { PLAUDO_HOME: home },
      stdout: { write: () => true },
      stderr: { write: () => true },
    });
    assert.equal(init, 0);
  });

  test("a sign-in runs a Full capture of the channel, stored as a terminal run, after the sign-in lines", async () => {
    const r = await login(["--profile", "work", "--alias", "demo"]);
    assert.equal(r.code, ExitCode.ok, r.stderr);
    assert.match(r.stderr, /Starting a full capture of Demo\. Ctrl\+C stops it; the sign-in is kept\.\n/);
    assert.match(r.stderr, /started run 1 \(preset full\)/);
    const lines = r.stdout.trim().split("\n");
    assert.match(lines[0] ?? "", /^signed in: Demo \[UC[\w-]{22}\]$/);
    assert.equal(lines[2], "profile work");
    assert.match(lines[3] ?? "", /^run 1 (done|partial): \d+ requests in/);
    const [stored, ...more] = runs();
    assert.deepEqual(more, []);
    assert.deepEqual({ ...stored, status: null }, { id: 1, trigger: "cli", preset: "full", status: null });
    assert.ok(["done", "partial"].includes(stored?.status as string));
  });

  test("--json prints one document: the sign-in with the capture's run, status and requests", async () => {
    const r = await login(["--profile", "work", "--json"]);
    assert.equal(r.code, ExitCode.ok, r.stderr);
    const doc = JSON.parse(r.stdout);
    assert.equal(doc.signedIn, true);
    assert.equal(doc.capture.runId, 2);
    assert.ok(["done", "partial"].includes(doc.capture.status));
    assert.ok(doc.capture.requests > 0);
    assert.deepEqual(Object.keys(doc.capture).sort(), ["requests", "runId", "status"]);
  });

  test("--no-capture, and a sign-in whose session is not saved, start no capture", async () => {
    const before = runs().length;
    const skipped = await login(["--profile", "work", "--no-capture", "--json"]);
    assert.equal(skipped.code, ExitCode.ok, skipped.stderr);
    assert.equal(JSON.parse(skipped.stdout).capture, null);
    const unsaved = await login(["--profile", "work", "--no-session"]);
    assert.equal(unsaved.code, ExitCode.ok, unsaved.stderr);
    assert.match(unsaved.stdout, /profile work; next: plaudo-yt capture --preset full\n$/);
    assert.doesNotMatch(unsaved.stderr, /Starting a full capture/);
    assert.equal(runs().length, before);
  });

  test("a capture that fails, or cannot start, is reported and the sign-in still exits 0", async () => {
    const failing = await login(["--profile", "work", "--json"], googleFetch(studio, { studioStatus: () => 500 }));
    assert.equal(failing.code, ExitCode.ok, failing.stderr);
    const doc = JSON.parse(failing.stdout);
    assert.equal(doc.ok, true);
    assert.equal(doc.capture.status, "failed");
    assert.equal(runs().at(-1)?.status, "failed");

    const text = await login(["--profile", "work"], googleFetch(studio, { studioStatus: () => 500 }));
    assert.equal(text.code, ExitCode.ok, text.stderr);
    assert.match(text.stdout, /^signed in: /);
    assert.match(text.stdout, /run \d+ failed: /);
    assert.match(text.stdout, /continue with: plaudo-yt capture --resume \d+\n$/);

    const release = new ProfileLock(home).take("work", "capture");
    assert.ok(release);
    try {
      const busy = await login(["--profile", "work", "--json"]);
      assert.equal(busy.code, ExitCode.ok, busy.stderr);
      assert.match(busy.stderr, /capture failed: profile work is in use by another capture/);
      const held = JSON.parse(busy.stdout);
      assert.equal(held.signedIn, true);
      assert.deepEqual(held.capture, {
        runId: null,
        status: "not_started",
        requests: 0,
        error: held.capture.error,
      });
    } finally {
      release?.();
    }
  });
});
