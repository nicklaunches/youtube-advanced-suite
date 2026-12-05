import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, describe, test } from "node:test";
import { runCli } from "../../src/cli/main.ts";
import { createApp } from "../../src/server/app.ts";
import type { LoginStatus } from "../../src/server/login-hook.ts";
import { NonceStore } from "../../src/server/security.ts";
import { createLoginService } from "../../src/service/login-service.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import { FAKE_CHANNEL_ID } from "../../src/testing/fake-studio.ts";
import { FakeCapture } from "../server/setup.ts";
import {
  FakePage,
  fakeAttach,
  pageRequest,
  STUDIO,
  SWITCHER_SECRET,
  steppedClock,
  switcherAnswer,
} from "../support/fake-browser.ts";
import { FIXTURES_DIR } from "../support/helpers.ts";
import { dbText, testCookies } from "./support.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-switcher-guard-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const home = join(dir, "home");
const PORT = 47_321;
const TOKEN = "test-token-not-secret-0123456789abcdefghijk";
const OTHER = "UCFakeChannel90000000000";

const noFetch = (async () => {
  throw new Error("no network in tests");
}) as typeof fetch;

const fixture = JSON.parse(readFileSync(join(FIXTURES_DIR, "switcher/account-switcher.json"), "utf8")) as {
  response: unknown;
};

/**
 * Signed in on FAKE_CHANNEL_ID; the switcher answers with made-up account details, tokens and sign-in URLs. With
 * `fromFixture` the answer is the scrubbed fixture, else a built one listing FAKE_CHANNEL_ID and OTHER. A navigation
 * to a channel's page switches to it only when `canOpen` allows it.
 */
function secretPage(o: { fromFixture?: boolean; canOpen?: () => boolean } = {}) {
  const p: FakePage = new FakePage({
    afterGoto: (url) => {
      const asked = /\/channel\/(UC[\w-]{22})$/.exec(url)?.[1];
      if (asked && (o.canOpen?.() ?? true)) p.identity = { ...p.identity, channelId: asked };
      return `${STUDIO}/channel/${p.identity.channelId}`;
    },
    record: () => pageRequest({ channel: p.identity.channelId as string }),
    get: () => ({
      status: 200,
      text: o.fromFixture
        ? `)]}'\n${JSON.stringify(fixture.response)}`
        : switcherAnswer([
            { id: FAKE_CHANNEL_ID, title: "Demo", selected: true },
            { id: OTHER, title: "Second" },
          ]),
    }),
  });
  p.cookieJar = testCookies();
  return p;
}

const files = (d: string): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]));

describe("nothing of the account switcher's answer leaves the parser", () => {
  test("CLI login in a terminal, the sign-in routes with a choice, the database and the data folder", async () => {
    const outputs: string[] = [];
    const cli = async (argv: string[], page: () => FakePage, input = "") => {
      let stdout = "";
      let stderr = "";
      const stdin = Object.assign(new PassThrough(), { isTTY: true });
      stdin.write(input);
      const code = await runCli(argv, {
        env: { PLAUDO_HOME: home, PLAUDO_CHROME: join(dir, "no-such-chrome") },
        stdout: { write: (s: string) => (stdout += s) },
        stderr: { write: (s: string) => (stderr += s) },
        stdin,
        fetch: noFetch,
        attach: fakeAttach(page).attach,
        sleep: async () => {},
      });
      outputs.push(stdout, stderr);
      return code;
    };
    assert.equal(await cli(["init", "--yes"], () => secretPage()), 0);
    assert.equal(
      await cli(["login", "--profile", "work", "--alias", "demo", "--verbose"], () => secretPage(), "2\n"),
      0,
    );
    assert.equal(
      await cli(
        ["login", "--profile", "fixture", "--json", "--verbose"],
        () => secretPage({ fromFixture: true }),
        "3\n",
      ),
      0,
    );

    const db = openDatabase(join(home, "db.sqlite"));
    const clock = steppedClock();
    let canOpen = true;
    const browser = fakeAttach(() => secretPage({ canOpen: () => canOpen }));
    const login = createLoginService({
      db,
      home,
      attach: browser.attach,
      sleep: clock.sleep,
      now: clock.now,
      fetch: noFetch,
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
    const send = async (path: string, body: unknown) => {
      const res = await app.request(path, {
        method: "POST",
        headers: { ...host, "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify(body),
      });
      const text = await res.text();
      outputs.push(text, JSON.stringify([...res.headers]));
      return JSON.parse(text) as Record<string, unknown>;
    };
    const status = async (id: string) => {
      const text = await (await app.request(`/api/logins/${id}`, { headers: host })).text();
      outputs.push(text);
      return JSON.parse(text) as LoginStatus;
    };
    const until = async (id: string, state: string) => {
      for (let i = 0; i < 200; i++) {
        if ((await status(id)).state === state) return;
        await new Promise((r) => setImmediate(r));
      }
      assert.fail(`never reached ${state}`);
    };

    const added = (await send("/api/logins", { new: true })).loginId as string;
    await until(added, "choose_channel");
    await send(`/api/logins/${added}/choose`, { channelId: FAKE_CHANNEL_ID });
    await login.idle();
    assert.equal((await status(added)).state, "done");

    canOpen = false;
    const named = (await send("/api/logins", { channel: OTHER })).loginId as string;
    await until(named, "choose_channel");
    await send(`/api/logins/${named}/choose`, { channelId: OTHER });
    await until(named, "choose_channel");
    canOpen = true;
    await send(`/api/logins/${named}/choose`, { channelId: OTHER });
    await login.idle();
    assert.equal((await status(named)).sameChannel, true);
    for (const path of ["/api/health", "/api/channels", `/api/channels/${OTHER}/capture`])
      outputs.push(await (await app.request(path, { headers: host })).text());
    db.close();

    const folder = files(home)
      .filter((f) => !f.endsWith(".sqlite") && !f.includes("-wal") && !f.includes("-shm"))
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    const all = `${outputs.join("\n")}\n${dbText(join(home, "db.sqlite"))}\n${folder}`;
    assert.ok(all.includes("Second"), "the channel names did reach the output");
    for (const marker of [SWITCHER_SECRET, "accounts.example", "avatar.example", "obfuscatedGaiaId", "signinUrl"])
      assert.ok(!all.includes(marker), `a part of the switcher's answer reached the output or a file: ${marker}`);
  });
});
