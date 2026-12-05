import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { runCli } from "../../src/cli/main.ts";
import { sessionPaths } from "../../src/core/session/store.ts";
import { createApp } from "../../src/server/app.ts";
import { NonceStore } from "../../src/server/security.ts";
import { createLoginService } from "../../src/service/login-service.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import { FAKE_CHANNEL_ID } from "../../src/testing/fake-studio.ts";
import { FakeCapture } from "../server/setup.ts";
import { FakePage, fakeAttach, pageRequest, SIGN_IN, STUDIO, steppedClock } from "../support/fake-browser.ts";
import { dbText, SECRET, testCookies } from "./support.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-login-guard-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const home = join(dir, "home");
const PORT = 47_319;
const TOKEN = "test-token-not-secret-0123456789abcdefghijk";

const outputs: string[] = [];
const leakyFetch = (async (_u: string | URL | Request, init?: RequestInit) => {
  const h = new Headers(init?.headers);
  throw new Error(`socket closed ${h.get("cookie")} ${h.get("authorization")}`);
}) as typeof fetch;

/** A page that holds the made-up cookies and records a Studio request with a computed header and a cookie header. */
function secretPage(signedIn: boolean) {
  const page = new FakePage({
    afterGoto: () => (signedIn ? `${STUDIO}/channel/${FAKE_CHANNEL_ID}` : SIGN_IN),
    fetch: () => ({ status: 500, text: `upstream error ${SECRET.sapisid}` }),
  });
  page.cookieJar = testCookies();
  return page;
}

async function cli(argv: string[], attach: ReturnType<typeof fakeAttach>["attach"]) {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, {
    env: { PLAUDO_HOME: home, PLAUDO_CHROME: join(dir, "no-such-chrome") },
    stdout: { write: (s: string) => (stdout += s) },
    stderr: { write: (s: string) => (stderr += s) },
    fetch: leakyFetch,
    attach,
    sleep: async () => {},
  });
  outputs.push(stdout, stderr);
  return { code, stdout, stderr };
}

/** The made-up cookie values, the recorded request's own headers and every cookie value of the session file. */
function secrets(): string[] {
  const recorded = pageRequest().headers;
  const file = JSON.parse(readFileSync(sessionPaths(home, "work").file, "utf8")) as { cookies: { value: string }[] };
  return [
    ...new Set([
      "testsecret",
      ...Object.values(SECRET),
      recorded.authorization as string,
      recorded.cookie as string,
      ...file.cookies.map((c) => c.value).filter((v) => v.length >= 8),
    ]),
  ];
}

describe("no secret leaves the session file through login or the sign-in routes", () => {
  test("CLI login and POST /api/logins: no cookie or header value in output, answers, logs or the database", async () => {
    assert.equal((await cli(["init", "--yes"], fakeAttach(() => secretPage(true)).attach)).code, 0);
    const first = await cli(
      ["login", "--profile", "work", "--alias", "demo", "--verbose"],
      fakeAttach(() => secretPage(true)).attach,
    );
    assert.equal(first.code, 0, first.stderr);
    await cli(["login", "--profile", "work", "--json"], fakeAttach(() => secretPage(true)).attach);
    await cli(["login", "--channel", "demo", "--json", "--verbose"], fakeAttach(() => secretPage(true)).attach);

    const db = openDatabase(join(home, "db.sqlite"));
    const clock = steppedClock();
    let signedIn = false;
    const browser = fakeAttach(() => secretPage(signedIn));
    const login = createLoginService({
      db,
      home,
      attach: browser.attach,
      sleep: clock.sleep,
      now: clock.now,
      fetch: leakyFetch,
      onState: (s) => outputs.push(JSON.stringify(s)),
    });
    const app = createApp({
      db,
      port: () => PORT,
      token: TOKEN,
      staticDir: null,
      capture: new FakeCapture(),
      login,
      nonces: new NonceStore(),
    });
    const host = { Host: `127.0.0.1:${PORT}` };
    const record = async (res: Response) => {
      const text = await res.text();
      outputs.push(text, JSON.stringify([...res.headers]));
      return text;
    };
    const start = async (body: unknown = { channel: "demo" }) =>
      JSON.parse(
        await record(
          await app.request("/api/logins", {
            method: "POST",
            headers: { ...host, "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
            body: JSON.stringify(body),
          }),
        ),
      ) as { loginId: string };

    const { loginId } = await start();
    for (let i = 0; i < 20 && !clock.sleeping(); i++) await new Promise((r) => setImmediate(r));
    await record(await app.request(`/api/logins/${loginId}`, { headers: host }));
    await record(
      await app.request(`/api/logins/${loginId}/cancel`, {
        method: "POST",
        headers: { ...host, "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
        body: "{}",
      }),
    );
    await login.idle();
    await record(await app.request(`/api/logins/${loginId}`, { headers: host }));

    signedIn = true;
    const second = await start();
    await login.idle();
    const done = JSON.parse(await record(await app.request(`/api/logins/${second.loginId}`, { headers: host }))) as {
      state: string;
    };
    assert.equal(done.state, "done");
    const added = await start({ new: true });
    await login.idle();
    const addedDone = JSON.parse(
      await record(await app.request(`/api/logins/${added.loginId}`, { headers: host })),
    ) as { state: string };
    assert.equal(addedDone.state, "done");
    for (const path of ["/api/health", "/api/channels", "/api/channels/demo/capture"])
      await record(await app.request(path, { headers: host }));
    db.close();

    const all = `${outputs.join("\n")}\n${dbText(join(home, "db.sqlite"))}`;
    const list = secrets();
    assert.ok(list.length > 8, "the session file holds the made-up cookies");
    for (const s of list)
      assert.ok(!all.includes(s), `a secret reached the output or the database: ${s.slice(0, 12)}...`);
    assert.ok(!all.includes("SAPISIDHASH"), "a computed header reached the output");
  });
});
