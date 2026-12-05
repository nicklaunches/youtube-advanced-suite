import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { formatRows } from "../../src/cli/commands/export.ts";
import { ExitCode } from "../../src/cli/context.ts";
import { runCli } from "../../src/cli/main.ts";
import { readConfig } from "../../src/core/browser/profile.ts";
import { termsAccepted, termsNotice } from "../../src/core/browser/terms.ts";
import { runCapture } from "../../src/core/capture/engine.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import { getMeta } from "../../src/storage/runs.ts";
import { FakeStudio, fakeVideoId } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-cmd-"));
after(() => rmSync(dir, { recursive: true, force: true }));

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

describe("init", () => {
  const home = join(dir, "init-home");

  test("refuses without a terminal or --yes", async () => {
    const r = await run(home, "init");
    assert.equal(r.code, ExitCode.usage);
    assert.match(r.stderr, /Terms of Service/);
    assert.equal(termsAccepted(home), false);
  });

  test("--yes accepts the notice, creates the folder, database and token", async () => {
    const r = await run(home, "init", "--yes", "--json");
    assert.equal(r.code, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, true);
    assert.equal(j.alreadyAccepted, false);
    assert.ok(termsAccepted(home));
    assert.equal(readConfig(home).termsSha256, termsNotice().sha256);
    if (process.platform !== "win32") assert.equal(statSync(home).mode & 0o777, 0o700);
    assert.ok(existsSync(join(home, "db.sqlite")));
    const db = openDatabase(join(home, "db.sqlite"), { readOnly: true });
    assert.equal(getMeta(db, "terms_sha256"), termsNotice().sha256);
    db.close();
  });

  test("finds Chrome through the environment the CLI was given, not the process's own", async () => {
    const fakeChrome = join(dir, "fake-chrome");
    writeFileSync(fakeChrome, "");
    let stdout = "";
    const code = await runCli(["init", "--yes", "--json"], {
      env: { PLAUDO_HOME: join(dir, "env-home"), PLAUDO_CHROME: fakeChrome },
      stdout: { write: (s: string) => (stdout += s) },
      stderr: { write: () => true },
    });
    assert.equal(code, 0);
    assert.equal(JSON.parse(stdout).chrome, fakeChrome);
  });

  test("a second init does not ask again", async () => {
    const r = await run(home, "init", "--json");
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).alreadyAccepted, true);
    assert.doesNotMatch(r.stderr, /Terms of Service/);
  });

  test("the notice has no dashes and unwrapped paragraphs", () => {
    const text = termsNotice().text;
    assert.ok(![...text].some((ch) => ch === String.fromCharCode(0x2013) || ch === String.fromCharCode(0x2014)));
    for (const para of text.split(/\n\n/)) if (!para.startsWith("#")) assert.ok(!para.trim().includes("\n"), para);
  });
});

describe("doctor", () => {
  test("against an empty home: says what is missing and never starts a browser", async () => {
    const r = await run(join(dir, "empty-home"), "doctor", "--json");
    assert.equal(r.code, ExitCode.failedTasks);
    const j = JSON.parse(r.stdout);
    const by = Object.fromEntries(j.checks.map((c: { name: string; level: string }) => [c.name, c.level]));
    assert.equal(by["data folder"], "fail");
    assert.equal(by.notice, "fail");
    assert.equal(by.database, "fail");
    assert.equal(by.catalog, "ok");
    assert.equal(by["sign-in"], "skip");
    assert.match(j.catalog.id, /^[0-9a-f]{12}$/);
  });

  test("after init: data folder, notice and database are fine", async () => {
    const home = join(dir, "doctor-home");
    assert.equal((await run(home, "init", "--yes")).code, 0);
    const r = await run(home, "doctor");
    assert.match(r.stdout, /ok\s+data folder/);
    assert.match(r.stdout, /ok\s+notice/);
    assert.match(r.stdout, /ok\s+database/);
    assert.match(r.stdout, /(ok|FAIL)\s+chrome/);
  });

  test("reads PLAUDO_CHROME from the environment it was given", async () => {
    let stdout = "";
    await runCli(["doctor", "--json"], {
      env: { PLAUDO_HOME: join(dir, "doctor-env"), PLAUDO_CHROME: join(dir, "no-such-chrome") },
      stdout: { write: (s: string) => (stdout += s) },
      stderr: { write: () => true },
    });
    const chrome = JSON.parse(stdout).checks.find((c: { name: string }) => c.name === "chrome");
    assert.equal(chrome.level, "fail");
    assert.match(chrome.detail, /no-such-chrome/);
  });
});

describe("capture and export", () => {
  const home = join(dir, "data-home");
  const studio = new FakeStudio({ videoCount: 3, days: 20 });
  before(async () => {
    assert.equal((await run(home, "init", "--yes")).code, 0);
    const db = openDatabase(join(home, "db.sqlite"));
    await runCapture({
      db,
      transport: FakeTransport.fromStudio(studio),
      channelId: studio.channelId,
      toolVersion: "test",
      request: { preset: "standard", maxBackfillDays: 60 },
      delayMs: 0,
      jitterMs: 0,
      sleep: async () => {},
    });
    db.close();
  });

  test("capture --dry-run prints the plan and the request count, and sends nothing", async () => {
    const r = await run(home, "capture", "--dry-run", "--preset", "standard", "--latest", "2");
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /phase channel: \d+ tasks/);
    assert.match(r.stdout, /total: about \d+ requests/);
    const j = JSON.parse((await run(home, "capture", "--dry-run", "--preset", "quick", "--json")).stdout);
    assert.equal(j.dryRun, true);
    assert.ok(j.total.total > 0);
    assert.ok(j.phases.find((p: { name: string }) => p.name === "videos").tasks.length > 0);
  });

  test("capture rejects bad options before touching a browser", async () => {
    assert.equal((await run(home, "capture", "--preset", "huge")).code, ExitCode.usage);
    assert.equal((await run(home, "capture", "--from", "2026-11-01")).code, ExitCode.usage);
    assert.equal((await run(home, "capture", "--video", "x")).code, ExitCode.usage);
    assert.equal((await run(join(dir, "no-terms"), "capture")).code, ExitCode.usage);
  });

  test("export a table as csv, json and ndjson", async () => {
    const csv = await run(home, "export", "--table", "videos");
    assert.equal(csv.code, 0, csv.stderr);
    const lines = csv.stdout.trim().split("\n");
    assert.equal(lines.length, 4);
    assert.match(lines[0] as string, /^id,channel_id,/);
    const json = JSON.parse((await run(home, "export", "--table", "videos", "--format", "json")).stdout);
    assert.equal(json.length, 3);
    const nd = (await run(home, "export", "--table", "videos", "--format", "ndjson")).stdout.trim().split("\n");
    assert.equal(nd.length, 3);
    assert.equal(JSON.parse(nd[0] as string).channel_id, studio.channelId);
  });

  test("export views and write to a file", async () => {
    const out = join(dir, "daily.csv");
    const r = await run(home, "export", "--view", "daily", "--out", out);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /wrote \d+ rows/);
    assert.match(readFileSync(out, "utf8"), /^entityType,entityId,day,/);
    if (process.platform !== "win32") assert.equal(statSync(out).mode & 0o777, 0o600);
    const traffic = JSON.parse((await run(home, "export", "--view", "traffic", "--format", "json")).stdout);
    assert.ok(traffic.some((t: { detail: string | null }) => t.detail !== null));
    const videos = JSON.parse((await run(home, "export", "--view", "videos", "--format", "json")).stdout);
    assert.equal(videos.length, 3);
    const v = fakeVideoId(3);
    const ret = await run(home, "export", "--view", "retention", "--video", v, "--format", "ndjson");
    assert.equal(ret.code, 0, ret.stderr);
    assert.equal((await run(home, "export", "--view", "retention")).code, ExitCode.usage);
  });

  test("export refuses blob tables and unknown names", async () => {
    assert.equal((await run(home, "export", "--table", "raw_payloads")).code, ExitCode.usage);
    assert.equal((await run(home, "export", "--view", "nope")).code, ExitCode.usage);
    assert.equal((await run(home, "export")).code, ExitCode.usage);
  });

  test("csv quoting", () => {
    assert.equal(
      formatRows(
        [
          { a: 'x,"y"', b: null },
          { a: 1, c: { k: 1 } },
        ],
        "csv",
      ),
      'a,b,c\n"x,""y""",,\n1,,"{""k"":1}"\n',
    );
    assert.equal(formatRows([], "csv"), "");
  });
});
