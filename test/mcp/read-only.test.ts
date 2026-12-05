import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { readOnlyDatabase } from "../../src/mcp/server.ts";
import { client, demoHome } from "./support.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const ENTRIES = [
  ...readdirSync(join(ROOT, "src/mcp")).map((f) => join(ROOT, "src/mcp", f)),
  join(ROOT, "src/cli/commands/mcp.ts"),
];

/** Value imports and re-exports of a module; `import type` and `export type` are left out, they vanish at runtime. */
function imports(text: string): string[] {
  const out: string[] = [];
  const re = /^\s*(?:import|export)\s+(type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/gm;
  for (const m of text.matchAll(re)) if (!m[1]) out.push(m[2] as string);
  for (const m of text.matchAll(/\bimport\(\s*["'`]?([^"'`)]*)/g)) out.push(`dynamic:${m[1]}`);
  return out;
}

const rel = (f: string) => relative(ROOT, f).replaceAll("\\", "/");

/** Every source file the MCP command loads at runtime, and every bare or `node:` module it names. */
function closure() {
  const files = new Set<string>();
  const modules = new Set<string>();
  const todo = [...ENTRIES];
  while (todo.length) {
    const f = todo.pop() as string;
    if (files.has(f)) continue;
    files.add(f);
    for (const spec of imports(readFileSync(f, "utf8"))) {
      if (spec.startsWith("dynamic:")) modules.add(`${spec} in ${rel(f)}`);
      else if (spec.startsWith(".")) todo.push(resolve(dirname(f), spec));
      else modules.add(spec);
    }
  }
  return { files: [...files].map(rel).sort(), modules: [...modules].sort() };
}

const FORBIDDEN_FILES = [
  /^src\/service\//,
  /^src\/core\/browser\//,
  /^src\/core\/session\//,
  /^src\/core\/capture\//,
  /^src\/core\/query\//,
  /^src\/core\/comments\//,
  /^src\/core\/(connect|avatar|thumbnail|image-download)\.ts$/,
  /^src\/server\/(app|server|index|token|security|static|capture-hook|login-hook|capture-info)\.ts$/,
  /^src\/storage\/(ingest|runs)\.ts$/,
  /^src\/testing\//,
];
const ALLOWED_MODULES = new Set([
  "node:crypto",
  "node:fs",
  "node:module",
  "node:os",
  "node:path",
  "node:readline",
  "node:sqlite",
  "node:url",
  "node:util",
]);
const NETWORK = /\bfetch\s*\(|\bWebSocket\b|\bXMLHttpRequest\b|\bnet\.connect|\bcreateServer\b|\blisten\s*\(/;
const SECRETS =
  /session\.json|sessionPaths|profilePaths|ensureToken|install-token|TOKEN_FILE|chrome-profile|userDataDir/i;

describe("the MCP server is read-only by construction", () => {
  const { files, modules } = closure();

  test("its import closure holds no capture, sign-in, browser, session, network or server module", () => {
    assert.ok(files.includes("src/mcp/tools.ts") && files.includes("src/storage/queries.ts"), files.join("\n"));
    for (const f of files) for (const re of FORBIDDEN_FILES) assert.doesNotMatch(f, re, `${f} is loaded by mcp`);
    const dynamic = modules.filter((m) => m.startsWith("dynamic:"));
    assert.deepEqual(
      dynamic.map((m) => m.replace(/^dynamic:\S* in /, "")),
      ["src/cli/registry.ts"],
      "the only dynamic import is the registry's own command loader, which the mcp command never calls",
    );
    for (const m of modules.filter((x) => !x.startsWith("dynamic:")))
      assert.ok(ALLOWED_MODULES.has(m), `mcp loads ${m}: no network, child process or third-party module`);
  });

  test("no file it loads names a network call, the session file, the install token or the Chrome profile", () => {
    for (const f of files) {
      const text = readFileSync(join(ROOT, f), "utf8");
      assert.doesNotMatch(text, NETWORK, f);
      if (f !== "src/cli/context.ts") assert.doesNotMatch(text, SECRETS, f);
    }
  });

  test("the MCP code itself writes no SQL and no file", () => {
    for (const f of files.filter((x) => x.startsWith("src/mcp/") || x === "src/cli/commands/mcp.ts")) {
      const text = readFileSync(join(ROOT, f), "utf8");
      assert.doesNotMatch(text, /\b(INSERT|UPDATE|DELETE|REPLACE|DROP|CREATE|ALTER|ATTACH|VACUUM)\s/, f);
      assert.doesNotMatch(
        text,
        /\b(writeFile|appendFile|mkdir|rm|rmSync|unlink|rename|copyFile|createWriteStream)\w*\(/,
        f,
      );
      assert.doesNotMatch(text, /openDatabase\((?![^)]*readOnly: true)/, f);
    }
  });
});

describe("the database it opens refuses writes", () => {
  let home: string;
  before(async () => {
    home = await demoHome({ fixtures: false });
  });
  after(() => rmSync(home, { recursive: true, force: true }));

  test("an INSERT through the handle the tools read fails, and the file is unchanged after every tool", () => {
    const path = join(home, "db.sqlite");
    const bytes = readFileSync(path);
    const database = readOnlyDatabase(path);
    const db = database.get();
    for (const sql of [
      "INSERT INTO channels (id) VALUES ('UCnew')",
      "DELETE FROM comments",
      "CREATE TABLE x (a)",
      "PRAGMA query_only = OFF; DELETE FROM videos",
    ])
      assert.throws(() => db.exec(sql), /readonly|read-only|attempt to write/i, sql);
    database.close();

    const c = client(home);
    const tools = c.request("tools/list").result.tools as { name: string }[];
    for (const t of tools) for (const args of [{}, { channel: "demo" }, { video: "FakeVid0001" }]) c.call(t.name, args);
    c.close();
    assert.ok(readFileSync(path).equals(bytes), "the database file changed");
  });

  test("a missing database is never created", () => {
    const missing = join(home, "nested", "db.sqlite");
    const database = readOnlyDatabase(missing);
    assert.throws(() => database.get(), /No plaudo-yt database exists yet/);
    assert.equal(existsSync(dirname(missing)), false);
  });
});
