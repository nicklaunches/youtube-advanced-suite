import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { STATIC_FIXTURE } from "./setup.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-serve-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const cli = fileURLToPath(new URL("../../src/cli/index.ts", import.meta.url));

test("serve creates an owner-only data folder, prints its loopback URL, serves the dashboard and stops cleanly", {
  skip: process.platform === "win32" ? "no SIGINT delivery to child processes on Windows" : false,
}, async () => {
  const child = spawn(
    process.execPath,
    [
      cli,
      "serve",
      "--home",
      join(dir, "home"),
      "--db",
      join(dir, "db.sqlite"),
      "--port",
      "0",
      "--no-open",
      "--dashboard",
      STATIC_FIXTURE,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let out = "";
  child.stderr.on("data", (d) => {
    out += d;
  });
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no URL printed: ${out}`)), 15_000);
    child.stdout.on("data", (d) => {
      out += d;
      const m = /dashboard: (http:\/\/127\.0\.0\.1:\d+\/)/.exec(out);
      if (m) {
        clearTimeout(timer);
        resolve(m[1] as string);
      }
    });
  });
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /overview page/);
  const health = (await (await fetch(`${url}api/health`)).json()) as { setup: { dashboard: boolean } };
  assert.equal(health.setup.dashboard, true, "a fresh data folder can be set up from the page");
  assert.deepEqual(await (await fetch(`${url}api/channels`)).json(), { channels: [] });
  assert.equal(statSync(join(dir, "home")).mode & 0o777, 0o700, "the data folder is owner-only");
  const code = await new Promise<number | null>((resolve) => {
    child.on("exit", (c) => resolve(c));
    child.kill("SIGINT");
  });
  assert.equal(code, 0, out);
  assert.match(out, /stopped/);
});
