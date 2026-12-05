import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { resolveHome } from "../../src/cli/context.ts";
import { sessionExists } from "../../src/core/session/store.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import { ensureChannel, type RecentRun, recentRuns } from "../../src/storage/runs.ts";

/**
 * Live check, never part of `npm test`: a real `serve` process starts a capture by itself and finishes it against real
 * Studio, with the saved sign-in of the data folder and no Chrome. Settings come from `.env.live` (see
 * `.env.live.example`). The server writes to a temporary database, which is deleted afterwards; the output is statuses
 * and counts only.
 */
const CLI = fileURLToPath(new URL("../../src/cli/index.ts", import.meta.url));
const env = process.env;
const channelId = env.PLAUDO_LIVE_CHANNEL_ID ?? "";
const profile = env.PLAUDO_LIVE_PROFILE || "main";
const home = env.PLAUDO_LIVE_HOME || resolveHome();
const maxVideos = Number(env.PLAUDO_LIVE_MAX_VIDEOS || 3);
const timeoutMs = Number(env.PLAUDO_LIVE_TIMEOUT_MIN || 8) * 60_000;
/** Two scheduler ticks and a bit: long enough for a wrong second run to start. */
const QUIET_MS = 130_000;

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-live-"));
const dbPath = join(dir, "db.sqlite");
const chromeMarker = join(dir, "chrome-was-started");
let server: ChildProcess | null = null;

after(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise((done) => server?.once("exit", done));
    server.kill("SIGTERM");
    await Promise.race([exited, sleep(10_000)]);
    if (server.exitCode === null) server.kill("SIGKILL");
  }
  rmSync(dir, { recursive: true, force: true });
});

function runs(): RecentRun[] {
  const db = openDatabase(dbPath, { readOnly: true });
  try {
    return recentRuns(db, channelId);
  } finally {
    db.close();
  }
}

function count(sql: string, params: Record<string, string | number>): number {
  const db = openDatabase(dbPath, { readOnly: true });
  try {
    return db.prepare(sql).get<{ n: number }>(params)?.n ?? 0;
  } finally {
    db.close();
  }
}

const skip = !channelId
  ? "set PLAUDO_LIVE_CHANNEL_ID in .env.live (copy .env.live.example)"
  : !sessionExists(home, profile)
    ? `no saved sign-in for profile ${profile}: run \`plaudo-yt login\` first`
    : false;

test("serve captures a signed-in channel by itself, over HTTP, within the video limit", { skip }, async () => {
  assert.match(channelId, /^UC[A-Za-z0-9_-]{22}$/, "PLAUDO_LIVE_CHANNEL_ID is a channel id (UC...)");
  assert.ok(Number.isInteger(maxVideos) && maxVideos >= 1, "PLAUDO_LIVE_MAX_VIDEOS is a whole number of at least 1");

  const seed = openDatabase(dbPath);
  ensureChannel(seed, { id: channelId, alias: "live", profile });
  seed.close();

  const fakeChrome = join(dir, "chrome.sh");
  writeFileSync(fakeChrome, `#!/bin/sh\ntouch "${chromeMarker}"\nexit 1\n`);
  chmodSync(fakeChrome, 0o755);

  let log = "";
  server = spawn(
    process.execPath,
    [CLI, "serve", "--home", home, "--db", dbPath, "--no-open", "--port", "0", "--max-videos", String(maxVideos)],
    { stdio: ["ignore", "pipe", "pipe"], env: { ...env, PLAUDO_CHROME: fakeChrome } },
  );
  server.stdout?.on("data", (d) => {
    log += d;
  });
  server.stderr?.on("data", (d) => {
    log += d;
  });
  const hint = () =>
    `\nIs another plaudo-yt serve running on this data folder, is the notice accepted, is Auto-capture on?\nServer output:\n${log.replaceAll(channelId, "<channel>")}`;

  const deadline = Date.now() + timeoutMs;
  let run: RecentRun | undefined;
  while (Date.now() < deadline) {
    assert.equal(server.exitCode, null, `serve stopped early.${hint()}`);
    run = runs().find((r) => r.trigger === "schedule" && r.status !== "planned" && r.status !== "running");
    if (run) break;
    await sleep(5_000);
  }
  assert.ok(run, `no automatic capture finished within ${timeoutMs / 60_000} minutes.${hint()}`);
  assert.ok(["done", "partial"].includes(run.status), `the automatic run ended ${run.status}.${hint()}`);

  const captured = count(
    "SELECT count(DISTINCT entity_id) AS n FROM capture_tasks WHERE run_id = :run AND entity_type = 'VIDEO'",
    { run: run.id },
  );
  assert.ok(captured >= 1, "the run captured at least one video");
  assert.ok(captured <= maxVideos, `the run stayed within ${maxVideos} videos, it took ${captured}`);
  assert.ok(count("SELECT count(*) AS n FROM videos WHERE channel_id = :ch", { ch: channelId }) > 0, "videos stored");
  assert.equal(existsSync(chromeMarker), false, "Chrome was never started");

  await sleep(QUIET_MS);
  assert.equal(runs().length, 1, "no second run inside the interval");
  assert.equal(existsSync(chromeMarker), false, "Chrome was never started");
  console.log(`automatic run: ${run.status}, ${captured} of at most ${maxVideos} videos`);
});
