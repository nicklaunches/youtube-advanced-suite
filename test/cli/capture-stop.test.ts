import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { ExitCode } from "../../src/cli/context.ts";
import { runCli } from "../../src/cli/main.ts";
import { profileLockPath } from "../../src/service/profile-lock.ts";
import { reapStaleRuns } from "../../src/storage/active-run.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import { getRun } from "../../src/storage/views.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { googleFetch } from "../session/support.ts";
import { killQuietly, newCaptureHome, slowCapture } from "../support/capture-process.ts";

const skip = process.platform === "win32";
const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-capture-stop-"));
after(() => rmSync(dir, { recursive: true, force: true }));

describe("a capture in a terminal that is stopped", { skip }, () => {
  test("SIGTERM, as a closing terminal or a kill sends it, ends the run cancelled and frees the profile", async () => {
    const home = await newCaptureHome(dir);
    const run = slowCapture(home);
    try {
      await run.printed(/phase channel/);
      run.child.kill("SIGTERM");
      const code = await run.exited;
      const { stdout, stderr } = run.out();
      assert.equal(code, ExitCode.failedTasks, stderr);
      assert.match(stdout, /^run 1 cancelled: /m);
      assert.match(stdout, /continue with: plaudo-yt capture --resume 1\n$/);
      const db = openDatabase(join(home, "db.sqlite"), { readOnly: true });
      try {
        assert.equal(getRun(db, 1)?.status, "cancelled");
      } finally {
        db.close();
      }
      assert.equal(existsSync(profileLockPath(home, "work")), false);
    } finally {
      killQuietly(run.child);
    }
  });

  test("a process killed outright leaves its run running until the next start marks it failed and resumable", async () => {
    const home = await newCaptureHome(dir);
    const run = slowCapture(home);
    try {
      await run.printed(/phase channel/);
      run.child.kill("SIGKILL");
      await run.exited;
      const db = openDatabase(join(home, "db.sqlite"));
      try {
        assert.equal(getRun(db, 1)?.status, "running", "nothing ended it");
        assert.deepEqual(reapStaleRuns(db), [1]);
        const ended = getRun(db, 1);
        assert.equal(ended?.status, "failed");
        assert.match(ended?.error ?? "", /^interrupted: .* Continue with: plaudo-yt capture --resume 1$/);
      } finally {
        db.close();
      }
      let stdout = "";
      const resumed = await runCli(["capture", "--resume", "1", "--delay", "0"], {
        env: { PLAUDO_HOME: home, PLAUDO_CHROME: join(dir, "no-such-chrome") },
        stdout: { write: (s: string) => (stdout += s) },
        stderr: { write: () => true },
        fetch: googleFetch(new FakeStudio({ videoCount: 3, days: 10 })),
        sleep: async () => {},
      });
      assert.equal(resumed, ExitCode.ok, stdout);
      assert.match(stdout, /^run 1 done: /);
    } finally {
      killQuietly(run.child);
    }
  });
});

describe("an unexpected error during a capture", () => {
  test("prints capture failed with the run and the resume command, ends the run failed, exit code 1", async () => {
    const home = await newCaptureHome(dir);
    let stdout = "";
    let stderr = "";
    let thrown = false;
    const code = await runCli(["capture", "--channel", "demo", "--preset", "quick", "--delay", "0"], {
      env: { PLAUDO_HOME: home, PLAUDO_CHROME: join(dir, "no-such-chrome") },
      stdout: { write: (s: string) => (stdout += s) },
      stderr: {
        write: (s: string) => {
          if (!thrown && s.startsWith("phase videos")) {
            thrown = true;
            throw new Error("stderr went away");
          }
          stderr += s;
        },
      },
      fetch: googleFetch(new FakeStudio({ videoCount: 1, days: 5 })),
      sleep: async () => {},
    });
    assert.equal(code, ExitCode.failedTasks);
    assert.match(stderr, /^capture failed: stderr went away$/m);
    assert.match(stderr, /^run 1 failed; continue with: plaudo-yt capture --resume 1$/m);
    assert.equal(stdout, "");
    const db = openDatabase(join(home, "db.sqlite"), { readOnly: true });
    try {
      const run = getRun(db, 1);
      assert.equal(run?.status, "failed");
      assert.equal(run?.error, "stderr went away");
    } finally {
      db.close();
    }
    assert.equal(existsSync(profileLockPath(home, "work")), false);
  });
});
