import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, describe, test } from "node:test";
import { ExitCode } from "../../src/cli/context.ts";
import { runCli } from "../../src/cli/main.ts";
import type { Attached, AttachOptions } from "../../src/core/browser/attach.ts";
import { ChromeNotFoundError } from "../../src/core/browser/chrome.ts";
import { sessionPaths } from "../../src/core/session/store.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import { getChannel } from "../../src/storage/queries.ts";
import { FAKE_CHANNEL_ID } from "../../src/testing/fake-studio.ts";
import { FakePage, fakeAttach, pageRequest, SIGN_IN, STUDIO, switcherAnswer } from "../support/fake-browser.ts";
import { testCookies } from "./support.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-login-cli-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const home = join(dir, "home");

const noFetch = (async () => {
  throw new Error("no network in tests");
}) as typeof fetch;

async function run(attach: (o: AttachOptions) => Promise<Attached>, ...argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, {
    env: { PLAUDO_HOME: home, PLAUDO_CHROME: join(dir, "no-such-chrome") },
    stdout: { write: (s: string) => (stdout += s) },
    stderr: { write: (s: string) => (stderr += s) },
    fetch: noFetch,
    attach,
    sleep: async () => {},
  });
  return { code, stdout, stderr };
}

const signedIn = () => {
  const p = new FakePage({ afterGoto: () => `${STUDIO}/channel/${FAKE_CHANNEL_ID}` });
  p.cookieJar = testCookies();
  return p;
};

describe("login through the shared sign-in procedure", () => {
  test("prints what it always printed, saves the session, records the channel, closes the window", async () => {
    assert.equal((await run(fakeAttach(signedIn).attach, "init", "--yes")).code, 0);
    const b = fakeAttach(signedIn);
    const r = await run(b.attach, "login", "--profile", "work", "--alias", "demo", "--no-capture");
    assert.equal(r.code, ExitCode.ok, r.stderr);
    assert.match(r.stderr, /^Opening YouTube Studio\. Sign in in the Chrome window; this waits until Studio shows/);
    const file = sessionPaths(home, "work").file;
    assert.equal(
      r.stdout,
      [
        `signed in: Demo [${FAKE_CHANNEL_ID}]`,
        `session saved to ${file}; remove it with: plaudo-yt logout --profile work`,
        "profile work; next: plaudo-yt capture --preset full",
        "",
      ].join("\n"),
    );
    assert.ok(existsSync(file));
    assert.equal(b.calls.length, 1);
    assert.equal(b.calls[0]?.profile, "work");
    assert.equal(b.calls[0]?.cdpUrl, null);
    assert.deepEqual(b.releases, [{ keepOpen: false }]);
    const db = openDatabase(join(home, "db.sqlite"), { readOnly: true });
    try {
      const ch = getChannel(db, "demo");
      assert.equal(ch?.id, FAKE_CHANNEL_ID);
      assert.equal(ch?.profile, "work");
      assert.equal(ch?.title, "Demo");
    } finally {
      db.close();
    }
  });

  test("--json, --keep-open, --no-session and --cdp keep their meaning", async () => {
    const b = fakeAttach(signedIn);
    const r = await run(
      b.attach,
      "login",
      "--profile",
      "other",
      "--json",
      "--keep-open",
      "--no-session",
      "--cdp",
      "http://127.0.0.1:9",
    );
    assert.equal(r.code, ExitCode.ok, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout.slice(0, r.stdout.indexOf("\n}\n") + 2)), {
      ok: true,
      signedIn: true,
      channelId: FAKE_CHANNEL_ID,
      title: "Demo",
      profile: "other",
      session: { saved: false, error: null },
      avatar: "failed",
      capture: null,
    });
    assert.equal(b.calls[0]?.cdpUrl, "http://127.0.0.1:9");
    assert.deepEqual(b.releases, [{ keepOpen: true }]);
    assert.equal(existsSync(sessionPaths(home, "other").file), false);
  });

  test("no sign-in before the timeout: exit 3 and the same message; Chrome errors: exit 4", async () => {
    const b = fakeAttach(() => new FakePage({ afterGoto: () => SIGN_IN }));
    const r = await run(b.attach, "login", "--profile", "late", "--timeout", "0.0001", "--json");
    assert.equal(r.code, ExitCode.signedOut);
    assert.match(r.stderr, /timed out waiting for the sign-in/);
    assert.deepEqual(JSON.parse(r.stdout.slice(0, r.stdout.indexOf("\n}\n") + 2)), {
      ok: false,
      signedIn: false,
      cancelled: false,
    });
    assert.equal(b.releases.length, 1);

    const chrome = await run(async () => {
      throw new ChromeNotFoundError("Google Chrome was not found");
    }, "login");
    assert.equal(chrome.code, ExitCode.chrome);
    assert.match(chrome.stderr, /Google Chrome was not found/);
  });

  test("--channel: the tool's tab opens the stored channel's page and the session is saved for it", async () => {
    const other = "UCFakeChannel90000000000";
    const gotos: string[] = [];
    const page = () => {
      const p: FakePage = new FakePage({
        afterGoto: (url) => {
          gotos.push(url);
          const asked = url === `${STUDIO}/channel/${FAKE_CHANNEL_ID}`;
          p.identity = { ...p.identity, channelId: asked ? FAKE_CHANNEL_ID : other };
          return asked ? url : `${STUDIO}/channel/${other}`;
        },
      });
      p.cookieJar = testCookies();
      return p;
    };
    const b = fakeAttach(page);
    const r = await run(b.attach, "login", "--channel", "demo", "--json", "--no-capture");
    assert.equal(r.code, ExitCode.ok, r.stderr);
    const out = JSON.parse(r.stdout.slice(0, r.stdout.indexOf("\n}\n") + 2));
    assert.equal(out.channelId, FAKE_CHANNEL_ID);
    assert.equal(out.requestedChannel, FAKE_CHANNEL_ID);
    assert.equal(out.sameChannel, true);
    assert.equal(out.profile, "other", "the profile stored with the channel by the previous login, not main");
    assert.equal(b.calls[0]?.profile, "other");
    assert.ok(gotos.includes(`${STUDIO}/channel/${FAKE_CHANNEL_ID}`));

    const none = fakeAttach(page);
    const unknown = await run(none.attach, "login", "--channel", "nobody");
    assert.equal(unknown.code, ExitCode.usage);
    assert.match(unknown.stderr, /unknown channel: nobody/);
    assert.equal(none.calls.length, 0);
  });
});

describe("login in a terminal, for an account with several channels", () => {
  const OTHER = "UCFakeChannel90000000000";

  /** Signed in on the first channel; the switcher lists two; a navigation to a channel's page switches to it. */
  const accountPage = () => {
    const p: FakePage = new FakePage({
      afterGoto: (url) => {
        const asked = /\/channel\/(UC[\w-]{22})$/.exec(url)?.[1];
        if (asked) p.identity = { ...p.identity, channelId: asked };
        return `${STUDIO}/channel/${p.identity.channelId}`;
      },
      record: () => pageRequest({ channel: p.identity.channelId as string }),
      get: () => ({
        status: 200,
        text: switcherAnswer([
          { id: FAKE_CHANNEL_ID, title: "Demo", handle: "@demo", selected: true },
          { id: OTHER, title: "Second" },
        ]),
      }),
    });
    p.cookieJar = testCookies();
    return p;
  };

  async function runWith(
    stdin: NodeJS.ReadableStream,
    attach: (o: AttachOptions) => Promise<Attached>,
    ...argv: string[]
  ) {
    let stdout = "";
    let stderr = "";
    const code = await runCli(argv, {
      env: { PLAUDO_HOME: home, PLAUDO_CHROME: join(dir, "no-such-chrome") },
      stdout: { write: (s: string) => (stdout += s) },
      stderr: { write: (s: string) => (stderr += s) },
      stdin,
      fetch: noFetch,
      attach,
      sleep: async () => {},
    });
    return { code, stdout, stderr };
  }

  const tty = (input: string, end = false) => {
    const s = Object.assign(new PassThrough(), { isTTY: true });
    s.write(input);
    if (end) s.end();
    return s;
  };

  test("lists the channels with numbers and signs in the one typed", async () => {
    const pages: FakePage[] = [];
    const b = fakeAttach(() => {
      const p = accountPage();
      pages.push(p);
      return p;
    });
    const r = await runWith(tty("x\n2\n"), b.attach, "login", "--profile", "multi", "--no-capture");
    assert.equal(r.code, ExitCode.ok, r.stderr);
    assert.match(
      r.stderr,
      /This Google account manages 2 channels:\n {2}1\. Demo \(@demo\) \[UC[\w-]{22}\], shown in Studio now\n {2}2\. Second \[UC[\w-]{22}\]\n/,
    );
    assert.match(r.stderr, /Type a number from 1 to 2, or press Enter\./);
    assert.match(r.stdout, new RegExp(`^signed in: .* \\[${OTHER}\\]`));
    assert.ok(pages[0]?.gets.length === 1);
    const db = openDatabase(join(home, "db.sqlite"), { readOnly: true });
    try {
      assert.equal(getChannel(db, OTHER)?.profile, "multi");
    } finally {
      db.close();
    }
  });

  test("Enter keeps the channel Studio shows; the end of the input stops the sign-in", async () => {
    const keep = await runWith(
      tty("\n"),
      fakeAttach(accountPage).attach,
      "login",
      "--profile",
      "multi",
      "--no-capture",
    );
    assert.equal(keep.code, ExitCode.ok, keep.stderr);
    assert.match(keep.stdout, new RegExp(`^signed in: Demo \\[${FAKE_CHANNEL_ID}\\]`));

    const b = fakeAttach(accountPage);
    const ended = await runWith(tty("", true), b.attach, "login", "--profile", "multi");
    assert.equal(ended.code, ExitCode.signedOut);
    assert.match(ended.stderr, /stopped before Studio showed a signed-in channel/);
    assert.equal(b.releases.length, 1);
  });

  test("not a terminal, or --channel given: no list is read and nothing is asked", async () => {
    const pages: FakePage[] = [];
    const make = () => {
      const p = accountPage();
      pages.push(p);
      return p;
    };
    const piped = await runWith(
      new PassThrough(),
      fakeAttach(make).attach,
      "login",
      "--profile",
      "multi",
      "--no-capture",
    );
    assert.equal(piped.code, ExitCode.ok, piped.stderr);
    assert.match(piped.stdout, new RegExp(`^signed in: Demo \\[${FAKE_CHANNEL_ID}\\]`));
    const named = await runWith(tty(""), fakeAttach(make).attach, "login", "--channel", "demo", "--no-capture");
    assert.equal(named.code, ExitCode.ok, named.stderr);
    assert.deepEqual(
      pages.map((p) => p.gets.length),
      [0, 0],
    );
    assert.doesNotMatch(`${piped.stderr}${named.stderr}`, /manages 2 channels/);
  });
});
