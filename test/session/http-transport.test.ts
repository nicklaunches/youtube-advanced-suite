import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { SignedOutError } from "../../src/core/browser/transport.ts";
import { JOIN_PATH } from "../../src/core/query/transport.ts";
import { HttpTransport } from "../../src/core/session/http-transport.ts";
import { SavedSession } from "../../src/core/session/store.ts";
import { FAKE_CHANNEL_ID } from "../../src/testing/fake-studio.ts";
import { SECRET, testChannel, writeTestSession } from "./support.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-http-"));

interface Got {
  host: string;
  path: string;
  headers: IncomingMessage["headers"];
  body: string;
}
interface Reply {
  status: number;
  body?: string;
  setCookie?: string[];
}

let server: Server;
let base = "";
const got: Got[] = [];
let script: { studio: Reply[]; accounts: Reply[] } = { studio: [], accounts: [] };

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      const [, host, ...rest] = (req.url ?? "/").split("/");
      got.push({ host: host ?? "", path: `/${rest.join("/")}`, headers: req.headers, body });
      const queue = host === "accounts" ? script.accounts : script.studio;
      const r = queue.shift() ?? { status: 200, body: '{"ok":true}' };
      if (r.setCookie) res.setHeader("set-cookie", r.setCookie);
      res.writeHead(r.status, { "content-type": "application/json" });
      res.end(r.body ?? "{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  rmSync(dir, { recursive: true, force: true });
});

/** Sends what the transport addresses to Google's hosts to the local server instead. */
const localFetch = ((input: string | URL | Request, init?: RequestInit) =>
  fetch(
    String(input)
      .replace("https://studio.youtube.com", `${base}/studio`)
      .replace("https://accounts.google.com", `${base}/accounts`),
    init,
  )) as typeof fetch;

function fresh(name: string, channel = testChannel()) {
  got.length = 0;
  script = { studio: [], accounts: [] };
  return writeTestSession(join(dir, name), "main", { channel });
}

describe("HttpTransport against a local server", () => {
  test("sends the headers Studio needs, Studio cookies only, and adds the context block", async () => {
    const s = fresh("headers", testChannel(FAKE_CHANNEL_ID, { pageId: "1234567890", authUser: "2" }));
    const t = new HttpTransport(s, FAKE_CHANNEL_ID, { fetch: localFetch, noRotate: true });
    const prep = await t.prepare();
    assert.deepEqual(prep, { channelId: FAKE_CHANNEL_ID, clientVersion: "1.20261201.00.00", uiLanguage: "en" });
    const r = await t.post(JOIN_PATH, { nodes: [1] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true });
    const g = got[0] as Got;
    assert.equal(g.host, "studio");
    assert.equal(g.path, `${JOIN_PATH}?alt=json`);
    assert.equal(g.headers["content-type"], "application/json");
    assert.equal(g.headers.origin, "https://studio.youtube.com");
    assert.equal(g.headers["x-origin"], "https://studio.youtube.com");
    assert.equal(g.headers["x-goog-authuser"], "2");
    assert.equal(g.headers["x-goog-pageid"], "1234567890");
    assert.equal(g.headers["user-agent"], "Mozilla/5.0 TestChrome");
    assert.match(
      String(g.headers.authorization),
      /^SAPISIDHASH \d+_[0-9a-f]{40} SAPISID1PHASH \d+_[0-9a-f]{40} SAPISID3PHASH \d+_[0-9a-f]{40}$/,
    );
    const cookie = String(g.headers.cookie);
    assert.ok(cookie.includes(`SAPISID=${SECRET.sapisid}`));
    assert.ok(!cookie.includes(SECRET.psid) && !cookie.includes(SECRET.accounts) && !cookie.includes(SECRET.other));
    const body = JSON.parse(g.body);
    assert.deepEqual(body.nodes, [1]);
    assert.deepEqual(body.context.client, {
      clientName: 62,
      clientVersion: "1.20261201.00.00",
      hl: "en",
      utcOffsetMinutes: 0 - new Date().getTimezoneOffset(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    assert.equal(body.context.user.delegationContext.externalChannelId, FAKE_CHANNEL_ID);
    await t.post(JOIN_PATH, { context: { own: true }, nodes: [] });
    assert.deepEqual(JSON.parse((got[1] as Got).body).context, { own: true }, "a body with a context is sent as is");
  });

  test("Set-Cookie from Studio is merged and saved to the session file", async () => {
    const s = fresh("merge");
    script.studio.push({
      status: 200,
      body: "{}",
      setCookie: ["YSC=server-set-ysc-1; Domain=.youtube.com; Path=/; Secure"],
    });
    const t = new HttpTransport(s, FAKE_CHANNEL_ID, { fetch: localFetch, noRotate: true });
    await t.post(JOIN_PATH, {});
    assert.equal(SavedSession.load(s.home, "main")?.jar.value("YSC"), "server-set-ysc-1");
  });

  test("401, then rotation sets a new cookie, then 200", async () => {
    const s = fresh("401-200");
    script.studio.push({ status: 401, body: "{}" }, { status: 200, body: '{"second":true}' });
    script.accounts.push({
      status: 200,
      body: "",
      setCookie: ["__Secure-1PSIDTS=rotated-by-server-1; Domain=.google.com; Path=/; Secure; HttpOnly"],
    });
    const t = new HttpTransport(s, FAKE_CHANNEL_ID, { fetch: localFetch });
    const r = await t.post(JOIN_PATH, {});
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { second: true });
    assert.deepEqual(
      got.map((g) => `${g.host}${g.path}`),
      [`studio${JOIN_PATH}?alt=json`, "accounts/RotateCookies", `studio${JOIN_PATH}?alt=json`],
    );
    assert.ok(!String(got[1]?.headers.cookie).includes(SECRET.ysc), "Studio cookies went to the sign-in host");
    assert.ok(SavedSession.load(s.home, "main")?.rotatedAt);
  });

  test("403 twice: rotated once, retried once, and the 403 goes back to the caller", async () => {
    const s = fresh("403-403");
    script.studio.push({ status: 403 }, { status: 403 }, { status: 403 });
    script.accounts.push({
      status: 200,
      setCookie: ["__Secure-1PSIDTS=rotated-by-server-2; Domain=.google.com; Path=/"],
    });
    const t = new HttpTransport(s, FAKE_CHANNEL_ID, { fetch: localFetch });
    assert.equal((await t.post(JOIN_PATH, {})).status, 403);
    assert.equal(got.filter((g) => g.host === "studio").length, 2);
    assert.equal((await t.post(JOIN_PATH, {})).status, 403, "after the rotation was used, a 403 goes back at once");
    assert.equal(got.filter((g) => g.host === "accounts").length, 1, "rotated at most once per transport");
    assert.equal(got.filter((g) => g.host === "studio").length, 3);
  });

  test("with rotation off a 401 goes back at once", async () => {
    const s = fresh("401-off");
    script.studio.push({ status: 401 });
    const t = new HttpTransport(s, FAKE_CHANNEL_ID, { fetch: localFetch, noRotate: true });
    assert.equal((await t.post(JOIN_PATH, {})).status, 401);
    assert.equal(got.length, 1);
  });

  test("no answer: rejects with a message that holds no secret", async () => {
    const s = fresh("network");
    const leaky = (async (_u: string | URL | Request, init?: RequestInit) => {
      throw new Error(
        `boom ${new Headers(init?.headers).get("cookie")} ${new Headers(init?.headers).get("authorization")}`,
      );
    }) as typeof fetch;
    const t = new HttpTransport(s, FAKE_CHANNEL_ID, { fetch: leaky, noRotate: true });
    await assert.rejects(t.post(JOIN_PATH, {}), (e: Error) => {
      assert.doesNotMatch(`${e.message} ${e.stack}`, /testsecret|SAPISIDHASH/);
      assert.match(e.message, /no answer from Studio/);
      return true;
    });
  });

  test("an unknown channel or a session without the sign-in cookie is signed out", async () => {
    const s = fresh("unknown");
    await assert.rejects(
      new HttpTransport(s, "UCFakeChannel90000000000", { noRotate: true }).prepare(),
      SignedOutError,
    );
    const bare = writeTestSession(join(dir, "nosign"), "main", { cookies: [] });
    await assert.rejects(new HttpTransport(bare, FAKE_CHANNEL_ID, { noRotate: true }).prepare(), SignedOutError);
  });

  test("an aborted signal rejects without sending", async () => {
    const s = fresh("abort");
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      new HttpTransport(s, FAKE_CHANNEL_ID, { fetch: localFetch }).post(JOIN_PATH, {}, { signal: ac.signal }),
    );
    assert.equal(got.length, 0);
  });
});
