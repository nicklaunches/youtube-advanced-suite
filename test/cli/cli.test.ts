import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { ExitCode, resolveHome } from "../../src/cli/context.ts";
import { runCli } from "../../src/cli/main.ts";
import { defineCommand, loadCommands } from "../../src/cli/registry.ts";
import { openDatabase, SCHEMA_VERSION } from "../../src/storage/migrate.ts";
import { captureDemo } from "../../src/testing/demo.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-cli-"));
after(() => rmSync(dir, { recursive: true, force: true }));

async function run(...argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, {
    env: { PLAUDO_HOME: join(dir, "home") },
    stdout: { write: (s: string) => (stdout += s) },
    stderr: { write: (s: string) => (stderr += s) },
  });
  return { code, stdout, stderr };
}

describe("registry", () => {
  test("every file in commands/ is a command", async () => {
    const names = [...(await loadCommands()).keys()];
    assert.deepEqual(names, [
      "capture",
      "db",
      "doctor",
      "export",
      "init",
      "login",
      "logout",
      "mcp",
      "reparse",
      "serve",
    ]);
  });

  test("a run loads only the command it names, and all of them for help or an unknown name", async () => {
    assert.deepEqual([...(await loadCommands(undefined, "mcp")).keys()], ["mcp"]);
    assert.equal((await loadCommands(undefined, "no-such-command")).size, 10);
  });

  test("a command passed in directly runs with parsed options", async () => {
    const commands = new Map([
      [
        "hello",
        defineCommand({
          name: "hello",
          summary: "Say hello",
          usage: "hello [--name <n>]",
          options: { name: { type: "string", description: "Who" } },
          run: (ctx) => {
            ctx.out.line(`hello ${ctx.options.name ?? "world"} ${ctx.args.join(",")}`);
            return 0;
          },
        }),
      ],
    ]);
    let out = "";
    const code = await runCli(["hello", "--name", "you", "a", "b"], {
      commands,
      stdout: { write: (s: string) => (out += s) },
      env: {},
    });
    assert.equal(code, 0);
    assert.equal(out, "hello you a,b\n");
  });
});

describe("plaudo-yt", () => {
  test("--help lists commands and marks only the stubs", async () => {
    const r = await run("--help");
    assert.equal(r.code, ExitCode.ok);
    assert.match(r.stdout, /db\s+Database helpers/);
    const stubs = [...(await loadCommands()).values()].filter((c) => c.stub).map((c) => c.name);
    for (const line of r.stdout.split("\n").filter((l) => l.includes("(not implemented yet)")))
      assert.ok(
        stubs.some((name) => line.trim().startsWith(name)),
        line,
      );
  });

  test("a command's --help shows its usage", async () => {
    const r = await run("reparse", "--help");
    assert.equal(r.code, 0);
    assert.match(r.stdout, /Usage: plaudo-yt reparse/);
    assert.match(r.stdout, /--run <id>/);
  });

  test("usage errors exit 2", async () => {
    assert.equal((await run("nope")).code, ExitCode.usage);
    assert.equal((await run("db", "--bogus")).code, ExitCode.usage);
    assert.equal((await run("db")).code, ExitCode.usage);
    assert.equal((await run("reparse")).code, ExitCode.usage);
    assert.equal((await run("--json")).code, ExitCode.usage);
  });

  test("stubs say so and exit 1", async () => {
    for (const c of [...(await loadCommands()).values()].filter((x) => x.stub)) {
      const r = await run(c.name);
      assert.equal(r.code, 1);
      assert.match(r.stderr, new RegExp(`${c.name}: not implemented yet`));
    }
  });

  test("db path follows PLAUDO_HOME, --home and --db", async () => {
    assert.equal((await run("db", "path")).stdout.trim(), join(dir, "home", "db.sqlite"));
    assert.equal((await run("db", "path", "--home", "/x")).stdout.trim(), join("/x", "db.sqlite"));
    assert.equal((await run("db", "path", "--db", "/y/z.sqlite")).stdout.trim(), "/y/z.sqlite");
    assert.equal(
      resolveHome(undefined, {}, "darwin").endsWith(join("Library", "Application Support", "plaudo-youtube")),
      true,
    );
    assert.equal(resolveHome(undefined, { XDG_DATA_HOME: "/data" }, "linux"), join("/data", "plaudo-youtube"));
  });

  test("db stats without a database exits 5", async () => {
    const r = await run("db", "stats", "--db", join(dir, "missing.sqlite"));
    assert.equal(r.code, ExitCode.database);
  });

  test("db migrate creates the database, then has nothing to do", async () => {
    const db = join(dir, "m.sqlite");
    const a = await run("db", "migrate", "--db", db);
    assert.equal(a.code, 0);
    assert.match(a.stdout, new RegExp(`from schema 0 to ${SCHEMA_VERSION}`));
    const b = await run("db", "migrate", "--db", db, "--json");
    assert.deepEqual(JSON.parse(b.stdout).applied, []);
  });

  describe("with captured data", () => {
    const db = join(dir, "demo.sqlite");
    before(async () => {
      const d = openDatabase(db);
      await captureDemo(d, new FakeStudio({ videoCount: 3, days: 10 }), { tabs: ["overview"] });
      d.close();
    });

    test("db stats prints counts, and JSON with --json", async () => {
      const r = await run("db", "stats", "--db", db);
      assert.equal(r.code, 0, r.stderr);
      assert.match(r.stdout, /videos\s+3/);
      assert.match(r.stdout, /retention_points\s+300/);
      const j = JSON.parse((await run("db", "stats", "--db", db, "--json")).stdout);
      assert.equal(j.rows.videos, 3);
      assert.equal(j.schemaVersion, SCHEMA_VERSION);
    });

    test("reparse --all rebuilds without errors", async () => {
      const r = await run("reparse", "--all", "--db", db, "--json");
      assert.equal(r.code, 0, r.stderr);
      const j = JSON.parse(r.stdout);
      assert.ok(j.payloads > 0);
      assert.deepEqual(j.errors, []);
      assert.equal((await run("reparse", "--run", "1", "--db", db)).code, 0);
      assert.equal((await run("reparse", "--run", "x", "--db", db)).code, ExitCode.usage);
    });
  });
});
