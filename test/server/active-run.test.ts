import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { openDatabase } from "../../src/storage/migrate.ts";
import { killQuietly, newCaptureHome, slowCapture } from "../support/capture-process.ts";
import { app, FakeCapture, get } from "./setup.ts";

const skip = process.platform === "win32";
const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-active-run-"));
after(() => rmSync(dir, { recursive: true, force: true }));

// biome-ignore lint/suspicious/noExplicitAny: response bodies are checked field by field
async function json(a: ReturnType<typeof app>, path: string): Promise<any> {
  const res = await get(a, path);
  assert.equal(res.status, 200, path);
  return res.json();
}

const until = async (check: () => Promise<boolean>, what: string) => {
  for (let i = 0; i < 600; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
};

describe("a capture another process runs", { skip }, () => {
  test("capture info and the run's status show it running with its progress, then its stored end", async () => {
    const home = await newCaptureHome(dir);
    const db = openDatabase(join(home, "db.sqlite"));
    const server = app(db, { capture: new FakeCapture() });
    const run = slowCapture(home, ["--max-requests", "12"]);
    try {
      await run.printed(/started run 1 /);
      const info = await json(server, "/api/channels/demo/capture");
      assert.equal(info.activeRun.runId, 1);
      assert.equal(info.activeRun.trigger, "cli");
      assert.equal(info.activeRun.preset, "full");
      assert.ok(Date.parse(info.activeRun.startedAt) > 0);

      const seen: number[] = [];
      await until(async () => {
        const s = await json(server, "/api/captures/1");
        if (s.live) {
          assert.equal(s.live.state, "running");
          assert.equal(s.live.message, "started from a terminal");
          seen.push(s.live.progress.done);
        }
        return s.live === null;
      }, "the run to end");
      assert.ok(Math.max(...seen) > Math.min(...seen), `progress rose: ${seen.join(", ")}`);
      assert.equal(await run.exited, 1, run.out().stderr);
      const ended = await json(server, "/api/captures/1");
      assert.equal(ended.live, null);
      assert.equal(ended.run.status, "partial", "stopped at the request cap");
      assert.equal((await json(server, "/api/channels/demo/capture")).activeRun, null);
    } finally {
      killQuietly(run.child);
      db.close();
    }
  });

  test("a run whose process was killed is marked failed with the resume command on the next read", async () => {
    const home = await newCaptureHome(dir);
    const db = openDatabase(join(home, "db.sqlite"));
    const server = app(db);
    const run = slowCapture(home);
    try {
      await run.printed(/phase channel/);
      assert.equal((await json(server, "/api/channels/demo/capture")).activeRun.runId, 1);
      run.child.kill("SIGKILL");
      await run.exited;
      const s = await json(server, "/api/captures/1");
      assert.equal(s.live, null);
      assert.equal(s.run.status, "failed");
      assert.match(s.run.error, /^interrupted: .* Continue with: plaudo-yt capture --resume 1$/);
      assert.equal((await json(server, "/api/channels/demo/capture")).activeRun, null);
      const [listed] = (await json(server, "/api/runs")).runs;
      assert.equal(listed.status, "failed");
    } finally {
      killQuietly(run.child);
      db.close();
    }
  });

  test("a run this server started is answered by its own capture hook", async () => {
    const home = await newCaptureHome(dir);
    const db = openDatabase(join(home, "db.sqlite"));
    try {
      const s = await json(app(db, { capture: new FakeCapture() }), "/api/captures/4242");
      assert.deepEqual(s.live, { runId: 4242, state: "running", progress: { done: 1, total: 10 } });
      assert.equal(s.run, null);
    } finally {
      db.close();
    }
  });
});
