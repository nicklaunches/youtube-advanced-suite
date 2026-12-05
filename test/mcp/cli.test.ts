import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { launchFolders } from "../../src/cli/commands/mcp.ts";
import { resolveHome } from "../../src/cli/context.ts";
import { runCli } from "../../src/cli/main.ts";
import { claudeCodeCommand, FALLBACK_LAUNCH, mcpLaunch, printConfig } from "../../src/mcp/launch.ts";
import { demoHome } from "./support.ts";

const CLI = fileURLToPath(new URL("../../src/cli/index.ts", import.meta.url));
let home: string;
before(async () => {
  home = await demoHome({ fixtures: false });
});
after(() => rmSync(home, { recursive: true, force: true }));

/** Starts `plaudo-yt mcp` as a client would, sends each line, and collects one response per request. */
async function session(lines: unknown[], expect: number, args: string[] = ["--home", home]) {
  const env = { ...process.env };
  delete env.PLAUDO_HOME;
  const child = spawn(process.execPath, [CLI, "mcp", ...args], { stdio: ["pipe", "pipe", "pipe"], env });
  let out = "";
  let err = "";
  child.stderr.on("data", (d) => {
    err += d;
  });
  const responses = await new Promise<unknown[]>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out; stdout ${out}; stderr ${err}`)), 20_000);
    child.stdout.on("data", (d) => {
      out += d;
      const got = out.split("\n").filter(Boolean);
      if (got.length >= expect) {
        clearTimeout(timer);
        resolve(got.map((l) => JSON.parse(l)));
      }
    });
    for (const l of lines) child.stdin.write(`${typeof l === "string" ? l : JSON.stringify(l)}\n`);
  });
  const code = await new Promise<number | null>((resolve) => {
    child.on("exit", (c) => resolve(c));
    child.stdin.end();
  });
  return { responses, code, out, err };
}

describe("plaudo-yt mcp over real stdio", () => {
  test("initialize, tools/list and a tool call; stdout holds protocol messages only; exits 0 when stdin closes", async () => {
    const r = await session(
      [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {} } },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "yt_list_channels", arguments: {} } },
        "garbage",
      ],
      4,
    );
    assert.equal(r.code, 0, r.err);
    // biome-ignore lint/suspicious/noExplicitAny: raw JSON-RPC responses
    const [init, list, call, bad] = r.responses as any[];
    assert.equal(init.result.protocolVersion, "2025-11-25");
    assert.equal(init.result.serverInfo.name, "plaudo-yt");
    assert.equal(list.result.tools.length, 12);
    assert.equal(call.result.isError, false);
    assert.equal(JSON.parse(call.result.content[0].text).channels[0].alias, "demo");
    assert.equal(bad.error.code, -32700);
    for (const line of r.out.trim().split("\n")) assert.equal(JSON.parse(line).jsonrpc, "2.0");
    assert.ok(!r.out.includes(home), "no local path in the protocol output");
  });

  test("a stateless 2026-07-28 client can discover and call without initialize", async () => {
    const meta = {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {},
    };
    const r = await session(
      [
        { jsonrpc: "2.0", id: "d", method: "server/discover", params: { _meta: meta } },
        { jsonrpc: "2.0", id: "c", method: "tools/call", params: { name: "yt_capture_status", _meta: meta } },
      ],
      2,
    );
    // biome-ignore lint/suspicious/noExplicitAny: raw JSON-RPC responses
    const [discover, call] = r.responses as any[];
    assert.deepEqual(discover.result.supportedVersions, ["2026-07-28"]);
    assert.match(discover.result.instructions, /read-only/);
    assert.equal(call.result.resultType, "complete");
    assert.equal(call.result.isError, false);
  });

  test("a home without a database still serves, and each tool says what to do", async () => {
    const empty = mkdtempSync(join(tmpdir(), "plaudo-yt-mcp-nodb-"));
    try {
      const r = await session(
        [
          { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {} } },
          { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "yt_list_channels" } },
        ],
        2,
        ["--home", empty],
      );
      // biome-ignore lint/suspicious/noExplicitAny: raw JSON-RPC responses
      const call = (r.responses as any[])[1];
      assert.equal(call.result.isError, true);
      assert.match(call.result.content[0].text, /plaudo-yt init/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe("--print-config", () => {
  async function print(args: string[], env: NodeJS.ProcessEnv = {}) {
    let stdout = "";
    let stderr = "";
    const code = await runCli(["mcp", "--print-config", ...args], {
      env,
      stdout: { write: (s: string) => (stdout += s) },
      stderr: { write: (s: string) => (stderr += s) },
    });
    return { code, stdout, stderr };
  }

  test("generic, Claude Desktop, Cursor and VS Code get an mcpServers block on stdout, the hint on stderr", async () => {
    for (const client of ["", "generic", "claude-desktop", "cursor", "vscode"]) {
      const r = await print(client ? [client] : [], { PLAUDO_HOME: home });
      assert.equal(r.code, 0, r.stderr);
      const config = JSON.parse(r.stdout);
      const server = config.mcpServers["plaudo-yt"];
      assert.ok(server.command.length > 0);
      assert.ok(server.args.includes("mcp"));
      assert.deepEqual(server.args.slice(-2), ["--home", home], "PLAUDO_HOME is not passed to clients, --home is");
      assert.equal(server.type, client === "vscode" ? "stdio" : undefined);
      assert.ok(r.stderr.length > 0);
    }
  });

  test("Claude Code gets a claude mcp add command", async () => {
    const r = await print(["claude-code", "--home", home]);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /^claude mcp add --scope user plaudo-yt -- \S+/);
    assert.match(r.stdout.trim(), / mcp --home \S+$/);
  });

  test("an unknown client is a usage error", async () => {
    const r = await print(["emacs"]);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /unknown client: emacs/);
  });
});

describe("the command a client runs", () => {
  const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-launch-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const pkg = join(dir, "lib", "node_modules", "plaudo-yt", "dist", "cli");
  mkdirSync(pkg, { recursive: true });
  const entry = join(pkg, "index.js");
  writeFileSync(entry, "");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const posix = process.platform !== "win32";
  if (posix) symlinkSync(entry, join(bin, "plaudo-yt"));
  const real = realpathSync(entry);

  test("plaudo-yt when the one on the PATH is this install", { skip: !posix }, () => {
    const l = mcpLaunch({ entry, execPath: "/node", env: { PATH: `/nowhere:${bin}` }, platform: "linux" });
    assert.deepEqual(l, { command: "plaudo-yt", args: ["mcp"], form: "global" });
  });

  test("the Node binary and the entry when it is not on the PATH, with --home and --db when they differ", () => {
    const l = mcpLaunch({
      entry,
      execPath: "/node",
      env: { PATH: "/nowhere" },
      home: "/data/yt",
      db: "/data/x.sqlite",
    });
    assert.deepEqual(l, {
      command: "/node",
      args: [real, "mcp", "--home", resolve("/data/yt"), "--db", resolve("/data/x.sqlite")],
      form: "path",
    });
  });

  test("npx -y plaudo-yt mcp when it runs from the npx cache", () => {
    const cache = join(dir, "_npx", "abc", "node_modules", "plaudo-yt", "dist", "cli");
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, "index.js"), "");
    const l = mcpLaunch({ entry: join(cache, "index.js"), execPath: "/node", env: {} });
    assert.deepEqual(l, { command: "npx", args: ["-y", "plaudo-yt", "mcp"], form: "npx" });
  });

  test("null for anything that is not the CLI, and a quoted Claude Code command", () => {
    assert.equal(mcpLaunch({ entry: "/usr/lib/other/app.js", execPath: "/node", env: {} }), null);
    assert.equal(mcpLaunch({ entry: undefined, execPath: "/node", env: {} }), null);
    const quoted = claudeCodeCommand({ command: "/my node/node", args: ["/a b/index.js", "mcp"], form: "path" });
    assert.equal(quoted, "claude mcp add --scope user plaudo-yt -- '/my node/node' '/a b/index.js' mcp");
    assert.equal(printConfig("generic", FALLBACK_LAUNCH).snippet.includes('"npx"'), true);
  });

  test("--home and --db are passed on only when they are not the defaults", () => {
    const def = resolveHome(undefined, {});
    assert.deepEqual(launchFolders({ home: def, dbPath: join(def, "db.sqlite"), env: {} }), { home: null, db: null });
    assert.deepEqual(launchFolders({ home: "/x", dbPath: join("/x", "db.sqlite"), env: { PLAUDO_HOME: "/x" } }), {
      home: "/x",
      db: null,
    });
    assert.deepEqual(launchFolders({ home: def, dbPath: "/y.sqlite", env: {} }), { home: null, db: "/y.sqlite" });
  });
});
