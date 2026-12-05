import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { after, before, describe, test } from "node:test";
import { runCli } from "../../src/cli/main.ts";
import { sessionPaths } from "../../src/core/session/store.ts";
import { analyticsTools } from "../../src/mcp/tools.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { dbText, googleFetch, type SeenRequest, writeTestSession } from "./support.ts";

const skip = process.platform === "win32";
const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-guard-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const home = join(dir, "home");
const chrome = join(dir, "chrome.sh");
const marker = join(dir, "chrome-started");
const studio = new FakeStudio({ videoCount: 3, days: 20 });
const seen: SeenRequest[] = [];
const outputs: string[] = [];
const MCP_TOOLS = analyticsTools({
  db: () => {
    throw new Error("unused");
  },
}).map((t) => t.name);

async function cli(argv: string[], fetchFn: typeof fetch = googleFetch(studio, { seen }), stdin?: Readable) {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, {
    env: { PLAUDO_HOME: home, PLAUDO_CHROME: chrome },
    stdout: { write: (s: string) => (stdout += s) },
    stderr: { write: (s: string) => (stderr += s) },
    fetch: fetchFn,
    ...(stdin ? { stdin } : {}),
  });
  outputs.push(stdout, stderr);
  return { code, stdout, stderr };
}

/** An MCP client's session: every tool, with no arguments, the channel, and a captured video. */
function mcpSession(): string[] {
  const video = studio.videos[0]?.videoId ?? "";
  const lines: Record<string, unknown>[] = [
    { jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {} } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 1, method: "tools/list" },
  ];
  let id = 2;
  for (const name of MCP_TOOLS)
    for (const args of [{}, { channel: "demo" }, { video }, { channel: "demo", days: 0, source: "YT_SEARCH" }])
      lines.push({ jsonrpc: "2.0", id: id++, method: "tools/call", params: { name, arguments: args } });
  return lines.map((l) => `${JSON.stringify(l)}\n`);
}

/** Every value a leak could show: the made-up cookie values and every authorization header that was sent. */
function secrets(): string[] {
  const auth = seen.map((s) => s.headers.authorization).filter((v): v is string => !!v);
  const hashes = auth.flatMap((a) => a.split(" ").filter((p) => /_[0-9a-f]{40}$/.test(p)));
  const cookies = seen.flatMap((s) => (s.headers.cookie ?? "").split("; ").map((c) => c.slice(c.indexOf("=") + 1)));
  return [...new Set(["testsecret", ...auth, ...hashes, ...cookies.filter((c) => c.length >= 8)])];
}

describe("no secret leaves the session file", { skip }, () => {
  before(async () => {
    writeFileSync(
      chrome,
      `#!/bin/sh\ncase "$*" in *--remote-debugging-port*) touch "${marker}";; esac\necho "Fake Chrome 1.2.3.4"\nexit 1\n`,
    );
    chmodSync(chrome, 0o755);
    assert.equal((await cli(["init", "--yes"])).code, 0);
    writeTestSession(home, "work");
    const db = openDatabase(join(home, "db.sqlite"));
    ensureChannel(db, { id: studio.channelId, alias: "demo", profile: "work" });
    db.close();
  });

  test("capture --mode http: no Chrome started, no cookie or header value in output, errors, MCP answers or the database", async () => {
    const r = await cli([
      "capture",
      "--mode",
      "http",
      "--channel",
      "demo",
      "--preset",
      "standard",
      "--latest",
      "2",
      "--verbose",
      "--delay",
      "0",
    ]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /failed 0/);
    const j = await cli([
      "capture",
      "--mode",
      "http",
      "--channel",
      "demo",
      "--preset",
      "quick",
      "--json",
      "--delay",
      "0",
    ]);
    assert.equal(j.code, 0, j.stderr);
    assert.equal(JSON.parse(j.stdout).mode, "http");
    assert.ok(
      seen.some((s) => s.url.startsWith("https://accounts.google.com/")),
      "rotation ran, so rotated values are covered",
    );
    assert.ok(seen.length > 20);
    assert.equal(existsSync(marker), false, "a Chrome process was started");

    const leaky = (async (_u: string | URL | Request, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      throw new Error(`socket closed ${h.get("cookie")} ${h.get("authorization")}`);
    }) as typeof fetch;
    const failed = await cli(
      ["capture", "--mode", "http", "--channel", "demo", "--preset", "channel", "--verbose", "--delay", "0"],
      leaky,
    );
    assert.notEqual(failed.code, 0);

    for (const extra of [
      ["doctor"],
      ["doctor", "--json"],
      ["doctor", "--live", "--json", "--profile", "work"],
      ["db", "stats", "--json"],
      ["export", "--table", "raw_payloads", "--format", "json"],
    ])
      await cli(extra);

    const mcp = await cli(["mcp", "--verbose"], undefined, Readable.from(mcpSession()));
    assert.equal(mcp.code, 0, mcp.stderr);
    const answers = mcp.stdout
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.equal(answers.length, mcpSession().length - 1, "one answer per request");
    const texts = answers.flatMap((a) => (a.result?.content ?? []).map((c: { text: string }) => c.text));
    assert.ok(
      texts.some((t) => t.includes(studio.channelId)),
      "the tools read the captured channel",
    );
    assert.ok(
      texts.every((t) => !t.includes(home)),
      "no tool names a path under the home",
    );
    for (const client of ["generic", "claude-code"]) await cli(["mcp", "--print-config", client]);

    const all = `${outputs.join("\n")}\n${dbText(join(home, "db.sqlite"))}`;
    for (const s of secrets())
      assert.ok(!all.includes(s), `a secret reached the output or the database: ${s.slice(0, 12)}...`);
    assert.ok(
      !readFileSync(sessionPaths(home, "work").file, "utf8").includes("SAPISIDHASH"),
      "a computed header was saved",
    );
    assert.equal(existsSync(marker), false, "a Chrome process was started");
  });
});
