import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ExitCode } from "../../src/cli/context.ts";
import { runCli } from "../../src/cli/main.ts";
import { localDay } from "../../src/core/util/dates.ts";
import { DemoPathError, demoPaths, demoStatus, ensureDemoDatabase, writeDemoDatabase } from "../../src/demo/build.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import { STATIC_FIXTURE } from "./setup.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-demo-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const cli = fileURLToPath(new URL("../../src/cli/index.ts", import.meta.url));
const skipOnWindows = process.platform === "win32" ? "no SIGINT delivery to child processes on Windows" : false;

async function run(home: string, ...argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, {
    env: { PLAUDO_HOME: home },
    stdout: { write: (s: string) => (stdout += s) },
    stderr: { write: (s: string) => (stderr += s) },
  });
  return { code, stdout, stderr };
}

interface Json {
  [key: string]: unknown;
}

describe("serve --demo", { skip: skipOnWindows }, () => {
  const home = join(dir, "home");
  let child: ReturnType<typeof spawn>;
  let url = "";
  let out = "";
  const get = async <T = Json>(path: string): Promise<T> => {
    const res = await fetch(`${url}${path}`);
    assert.equal(res.status, 200, `${path}: ${res.status}`);
    return (await res.json()) as T;
  };

  before(async () => {
    child = spawn(
      process.execPath,
      [cli, "serve", "--demo", "--home", home, "--port", "0", "--no-open", "--dashboard", STATIC_FIXTURE],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    child.stderr?.on("data", (d) => {
      out += d;
    });
    url = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no URL printed: ${out}`)), 60_000);
      child.stdout?.on("data", (d) => {
        out += d;
        const m = /dashboard: (http:\/\/127\.0\.0\.1:\d+\/)/.exec(out);
        if (m) {
          clearTimeout(timer);
          resolve(m[1] as string);
        }
      });
    });
  });

  after(async () => {
    if (child.exitCode !== null) return;
    await new Promise((resolve) => {
      child.on("exit", resolve);
      child.kill("SIGINT");
    });
  });

  test("builds the demo database in <home>/demo/ and never creates the real one", () => {
    assert.match(out, /Building the demo database \(first start\)/);
    assert.ok(existsSync(demoPaths(home).db));
    assert.equal(existsSync(join(home, "db.sqlite")), false, "the real database is never created");
  });

  test("health says demo and the MCP snippet points at the demo database", async () => {
    const health = await get<{ demo: boolean; capture: { available: boolean }; mcp: { args: string[] } }>("api/health");
    assert.equal(health.demo, true);
    assert.equal(health.capture.available, false);
    assert.equal(health.mcp.args.at(-1), demoPaths(home).db);
  });

  test("every view of both channels has data, ending today", async () => {
    const today = localDay(new Date());
    const { channels } = await get<{ channels: { id: string; title: string }[] }>("api/channels");
    assert.equal(channels.length, 2);
    for (const { id, title } of channels) {
      const overview = await get<{ daily: { day: string }[]; totals: unknown[]; topVideos: unknown[] }>(
        `api/channels/${id}/overview`,
      );
      assert.ok(overview.totals.length > 0 && overview.topVideos.length > 0, title);
      assert.equal(overview.daily.at(-1)?.day, today, `${title} ends today`);

      const traffic = await get<{ sources: unknown[]; details: Record<string, { rows: unknown[] }> }>(
        `api/channels/${id}/traffic`,
      );
      assert.ok(traffic.sources.length >= 8, `${title} traffic sources`);
      for (const source of ["YT_SEARCH", "YT_RELATED", "EXT_URL", "PLAYLIST", "YT_CHANNEL"])
        assert.ok((traffic.details[source]?.rows.length ?? 0) > 0, `${title} ${source} details`);

      const breakdowns = await get<{ breakdowns: { dimension: string; rows: unknown[] }[] }>(
        `api/channels/${id}/breakdowns`,
      );
      for (const dimension of ["CITY", "VIEWER_GENDER", "VIEWER_AGE", "COUNTRY", "DEVICE_PLATFORM_TYPE"])
        assert.ok(
          breakdowns.breakdowns.some((b) => b.dimension === dimension && b.rows.length > 0),
          `${title} ${dimension}`,
        );

      const audience = await get<{
        lists: { label: string | null; rows: unknown[] }[];
        activity: { cells: unknown[] };
      }>(`api/channels/${id}/audience`);
      assert.equal(audience.activity.cells.length, 168);
      for (const label of ["Gender", "Age", "Top geographies", "Channels your audience watches"])
        assert.ok(
          audience.lists.some((l) => l.label === label && l.rows.length > 0),
          `${title} ${label}`,
        );

      const comments = await get<{ total: number; threads: { ownerAuthored: boolean; replies: unknown[] }[] }>(
        `api/channels/${id}/comments?days=0`,
      );
      assert.ok(comments.total > 20, `${title} comments`);

      const retention = await get<{ videos: { id: string }[]; counts: { withCurve: number; tooNew: number } }>(
        `api/channels/${id}/retention`,
      );
      assert.ok(retention.counts.withCurve > 5, `${title} curves`);

      const history = await get<{ videos: unknown[]; days: unknown[] }>(`api/channels/${id}/history`);
      assert.ok(history.videos.length > 0 && history.days.length > 28, `${title} history`);

      const runs = await get<{ runs: { trigger: string; preset: string }[] }>(`api/runs?channel=${id}`);
      assert.equal(runs.runs.length, 8, `${title} runs`);
      assert.deepEqual(new Set(runs.runs.map((r) => r.trigger)), new Set(["api", "schedule"]));

      const avatar = await fetch(`${url}api/channels/${id}/avatar`);
      assert.equal(avatar.status, 200);
      assert.equal(avatar.headers.get("content-type"), "image/png");
      const { videos } = await get<{ videos: { id: string }[] }>(`api/channels/${id}/videos`);
      for (const v of videos) {
        const thumb = await fetch(`${url}api/videos/${v.id}/thumbnail`);
        assert.equal(thumb.status, 200, `${v.id} thumbnail`);
        await thumb.arrayBuffer();
      }
    }
  });

  test("a video page has retention with an earlier capture to compare, and a recent video is too new", async () => {
    const retention = await get<{ missing: { id: string; reason: string; check: { outcome: string } }[] }>(
      "api/channels/UCFakeChannel00000000101/retention",
    );
    assert.ok(retention.missing.some((v) => v.reason === "too_new" && v.check.outcome === "empty"));
    const video = await get<{ snapshots: unknown[]; curve: { points: unknown[] } | null }>(
      "api/videos/FakeVid1004/retention",
    );
    assert.ok(video.snapshots.length >= 2, "an earlier curve to compare with");
    assert.equal(video.curve?.points.length, 100);
  });

  test("capture, sign-in, setup and settings answer unavailable", async () => {
    const origin = url.replace(/\/$/, "");
    const headers = { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" };
    for (const [method, path] of [
      ["POST", "api/capture/nonce"],
      ["POST", "api/logins"],
      ["POST", "api/setup/terms"],
      ["PUT", "api/settings"],
      ["GET", "api/settings"],
    ] as const) {
      const res = await fetch(`${url}${path}`, { method, headers, ...(method === "GET" ? {} : { body: "{}" }) });
      assert.equal(res.status, 503, `${method} ${path}`);
      await res.arrayBuffer();
    }
  });
});

describe("serve --demo refuses options it cannot honour", () => {
  const home = join(dir, "flags-home");
  for (const argv of [
    ["serve", "--demo", "--db", join(dir, "other.sqlite")],
    ["serve", "--demo", "--cdp", "http://127.0.0.1:9"],
    ["serve", "--demo", "--mode", "http"],
    ["serve", "--fresh"],
  ])
    test(argv.slice(1).join(" "), async () => {
      const r = await run(home, ...argv, "--port", "0", "--no-open", "--dashboard", STATIC_FIXTURE);
      assert.equal(r.code, ExitCode.usage, r.stderr);
      assert.match(r.stderr, /--demo|--fresh/);
      assert.equal(existsSync(join(home, "db.sqlite")), false);
      assert.equal(existsSync(join(dir, "other.sqlite")), false);
      assert.equal(existsSync(demoPaths(home).db), false);
    });
});

describe("demo database generator", () => {
  const home = join(dir, "gen-home");
  const toolVersion = "9.9.9-test";
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);

  test("refuses a path outside <home>/demo/ and a symlinked demo folder", async () => {
    for (const path of [join(home, "db.sqlite"), join(dir, "elsewhere.sqlite"), join(home, "demo")])
      await assert.rejects(writeDemoDatabase(home, path, { toolVersion }), DemoPathError, path);
    assert.equal(existsSync(join(home, "db.sqlite")), false);
    const linked = join(dir, "linked-home");
    const target = join(dir, "link-target");
    mkdirSync(linked);
    mkdirSync(target);
    if (process.platform !== "win32") {
      symlinkSync(target, join(linked, "demo"));
      await assert.rejects(ensureDemoDatabase({ home: linked, toolVersion }), DemoPathError);
      assert.equal(existsSync(join(target, "db.sqlite")), false);
    }
  });

  test("a demo built yesterday is rebuilt, one built today is reused, another version is not fresh", async () => {
    assert.equal(demoStatus(home, { toolVersion }), "missing");
    const first = await ensureDemoDatabase({ home, toolVersion, now: yesterday });
    assert.equal(first.rebuilt, "missing");
    assert.equal(demoStatus(home, { toolVersion, now: yesterday }), "fresh");
    assert.equal(demoStatus(home, { toolVersion, now: today }), "stale");
    assert.equal(demoStatus(home, { toolVersion: "0.0.1-other", now: yesterday }), "version");

    const second = await ensureDemoDatabase({ home, toolVersion, now: today });
    assert.equal(second.rebuilt, "stale");
    const reused = await ensureDemoDatabase({ home, toolVersion, now: today });
    assert.equal(reused.rebuilt, null);
    assert.equal(reused.ms, 0);

    const db = openDatabase(demoPaths(home).db, { migrate: false });
    try {
      const last = db.prepare("SELECT MAX(day) AS day FROM metric_daily").get<{ day: string }>();
      assert.equal(last?.day, localDay(today));
      const runs = db.prepare("SELECT COUNT(*) AS n FROM capture_runs").get<{ n: number }>();
      assert.equal(runs?.n, 16);
    } finally {
      db.close();
    }
    assert.deepEqual(
      [existsSync(`${demoPaths(home).db}-wal`), existsSync(join(home, "db.sqlite"))],
      [false, false],
      "no WAL left behind and the real database untouched",
    );
  });
});
