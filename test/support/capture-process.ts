import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "../../src/cli/main.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { FAKE_CHANNEL_ID } from "../../src/testing/fake-studio.ts";
import { writeTestSession } from "../session/support.ts";

const CHILD = fileURLToPath(new URL("./cli-child.ts", import.meta.url));
let homes = 0;

/**
 * A data folder inside `dir` with the notice accepted, a saved session (made-up cookies) for profile `work` and the
 * fake channel stored as `demo` on that profile.
 */
export async function newCaptureHome(dir: string): Promise<string> {
  const home = join(dir, `home-${++homes}`);
  const code = await runCli(["init", "--yes"], {
    env: { PLAUDO_HOME: home },
    stdout: { write: () => true },
    stderr: { write: () => true },
  });
  assert.equal(code, 0);
  writeTestSession(home, "work");
  const db = openDatabase(join(home, "db.sqlite"));
  ensureChannel(db, { id: FAKE_CHANNEL_ID, alias: "demo", profile: "work" });
  db.close();
  return home;
}

/**
 * `plaudo-yt capture --preset full` in a process of its own against the fake Studio (`cli-child.ts`), with a real gap
 * between requests, so it can be watched and stopped midway.
 */
export function slowCapture(home: string, extra: string[] = []) {
  const child = spawn(
    process.execPath,
    [CHILD, "capture", "--channel", "demo", "--preset", "full", "--delay", "150", ...extra],
    {
      env: { ...process.env, PLAUDO_HOME: home, PLAUDO_CHROME: join(home, "no-such-chrome") },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (b) => {
    stdout += b;
  });
  child.stderr.on("data", (b) => {
    stderr += b;
  });
  const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  return {
    child,
    exited,
    out: () => ({ stdout, stderr }),
    /** Resolves once the child has printed a line matching `re` on stderr. */
    printed: (re: RegExp) =>
      new Promise<void>((resolve, reject) => {
        const look = () => {
          if (re.test(stderr)) return resolve();
          if (child.exitCode !== null) return reject(new Error(`exited first:\n${stderr}`));
          setTimeout(look, 20);
        };
        look();
      }),
  };
}

export const killQuietly = (c: ChildProcess) => {
  if (c.exitCode === null && c.signalCode === null) c.kill("SIGKILL");
};
