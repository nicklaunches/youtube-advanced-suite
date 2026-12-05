import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { NonceStore } from "../../src/server/security.ts";
import { startServer } from "../../src/server/server.ts";
import { ensureToken, readToken, tokenMatches } from "../../src/server/token.ts";
import type { Db } from "../../src/storage/db.ts";
import { app, browserHeaders, demoDb, FakeCapture, get, ORIGIN, PORT, TOKEN } from "./setup.ts";

let db: Db;
before(async () => {
  db = await demoDb();
});

const noCors = (res: Response) => {
  for (const k of res.headers.keys()) assert.ok(!k.toLowerCase().startsWith("access-control-"), `unexpected ${k}`);
};

describe("host and origin checks", () => {
  test("only 127.0.0.1:<port> and localhost:<port> are accepted as Host", async () => {
    const a = app(db);
    for (const host of [`127.0.0.1:${PORT}`, `localhost:${PORT}`, `LOCALHOST:${PORT}`])
      assert.equal((await get(a, "/api/health", { Host: host })).status, 200, host);
    for (const host of [
      "evil.example",
      `evil.example:${PORT}`,
      "127.0.0.1",
      `127.0.0.1:${PORT + 1}`,
      `[::1]:${PORT}`,
      `0.0.0.0:${PORT}`,
      `localhost.evil.example:${PORT}`,
    ]) {
      const res = await get(a, "/api/health", { Host: host });
      assert.equal(res.status, 403, host);
      noCors(res);
    }
  });

  test("the wrong Host is refused on static files too", async () => {
    assert.equal((await get(app(db), "/", { Host: "rebind.example" })).status, 403);
  });

  test("a foreign Origin is refused on every method", async () => {
    const a = app(db);
    for (const origin of ["http://evil.example", "null", `http://localhost:${PORT + 1}`, `https://127.0.0.1:${PORT}`]) {
      assert.equal((await get(a, "/api/channels", { Origin: origin })).status, 403, origin);
      const post = await a.request("/api/captures", {
        method: "POST",
        headers: { ...browserHeaders({ Origin: origin }), Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ channel: "demo" }),
      });
      assert.equal(post.status, 403, origin);
    }
    assert.equal((await get(a, "/api/channels", { Origin: ORIGIN })).status, 200);
  });

  test("an Origin must match the Host it came with", async () => {
    const res = await get(app(db), "/api/channels", { Host: `localhost:${PORT}`, Origin: ORIGIN });
    assert.equal(res.status, 403);
  });

  test("cross-site and same-site fetches of the API are refused", async () => {
    const a = app(db);
    assert.equal((await get(a, "/api/channels", { "Sec-Fetch-Site": "cross-site" })).status, 403);
    assert.equal((await get(a, "/api/channels", { "Sec-Fetch-Site": "same-site" })).status, 403);
    assert.equal((await get(a, "/api/channels", { "Sec-Fetch-Site": "same-origin" })).status, 200);
    assert.equal((await get(a, "/api/channels", { "Sec-Fetch-Site": "none" })).status, 200);
  });

  test("OPTIONS is always refused and no response carries CORS headers", async () => {
    const a = app(db);
    const pre = await a.request("/api/captures", {
      method: "OPTIONS",
      headers: {
        Host: `127.0.0.1:${PORT}`,
        Origin: "http://evil.example",
        "Access-Control-Request-Method": "POST",
      },
    });
    assert.equal(pre.status, 403);
    noCors(pre);
    const same = await a.request("/api/channels", { method: "OPTIONS", headers: { Host: `127.0.0.1:${PORT}` } });
    assert.equal(same.status, 403);
    for (const path of ["/", "/api/health", "/api/channels", "/video", "/missing", "/api/nope"])
      noCors(await get(a, path));
  });

  test("state-changing requests need a JSON content type", async () => {
    const res = await app(db).request("/api/captures", {
      method: "POST",
      headers: { Host: `127.0.0.1:${PORT}`, Authorization: `Bearer ${TOKEN}`, "Content-Type": "text/plain" },
      body: JSON.stringify({ channel: "demo" }),
    });
    assert.equal(res.status, 403);
    const form = await app(db).request("/api/captures", {
      method: "POST",
      headers: {
        Host: `127.0.0.1:${PORT}`,
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "channel=demo",
    });
    assert.equal(form.status, 403);
  });

  test("security headers on API, pages and refusals", async () => {
    const a = app(db);
    for (const res of [await get(a, "/api/health"), await get(a, "/"), await get(a, "/", { Host: "x.example" })]) {
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.equal(res.headers.get("referrer-policy"), "no-referrer");
      assert.equal(res.headers.get("x-frame-options"), "DENY");
      assert.equal(res.headers.get("cross-origin-resource-policy"), "same-origin");
      assert.match(res.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
    }
    assert.equal((await get(a, "/api/health")).headers.get("cache-control"), "no-store");
    assert.equal(
      (await get(a, "/api/health")).headers.get("content-security-policy"),
      "default-src 'none'; frame-ancestors 'none'",
    );
  });
});

describe("capture endpoint", () => {
  const post = (a: ReturnType<typeof app>, headers: Record<string, string>, body: unknown = { channel: "demo" }) =>
    a.request("/api/captures", {
      method: "POST",
      headers: { Host: `127.0.0.1:${PORT}`, "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  test("missing or wrong token is refused with 401", async () => {
    const capture = new FakeCapture();
    const a = app(db, { capture });
    const attempts: Record<string, string>[] = [
      {},
      { Authorization: "Bearer wrong" },
      { Authorization: `Bearer ${TOKEN}x` },
      { Authorization: `Basic ${TOKEN}` },
      { Authorization: TOKEN },
      { "X-Capture-Nonce": "made-up" },
    ];
    for (const h of attempts) {
      const res = await post(a, h);
      assert.equal(res.status, 401, JSON.stringify(h));
      assert.match(res.headers.get("www-authenticate") ?? "", /^Bearer/);
    }
    assert.equal(capture.started.length, 0);
  });

  test("the right token starts a capture through the hook", async () => {
    const capture = new FakeCapture();
    const a = app(db, { capture });
    const res = await post(a, { Authorization: `Bearer ${TOKEN}` }, { channel: "demo", preset: "quick" });
    assert.equal(res.status, 202);
    assert.deepEqual(await res.json(), { runId: 4242 });
    assert.deepEqual(capture.started, [{ channel: "demo", preset: "quick" }]);
    const status = (await (await get(a, "/api/captures/4242")).json()) as { live: { state: string } };
    assert.equal(status.live.state, "running");
  });

  test("with the stub hook the endpoint says capture is not available", async () => {
    const res = await post(app(db), { Authorization: `Bearer ${TOKEN}` });
    assert.equal(res.status, 503);
    assert.equal(((await res.json()) as { error: string }).error, "capture_unavailable");
  });

  test("bad bodies are refused after authentication", async () => {
    const a = app(db, { capture: new FakeCapture() });
    const auth = { Authorization: `Bearer ${TOKEN}` };
    assert.equal((await post(a, auth, { channel: "../x" })).status, 400);
    assert.equal((await post(a, auth, { channel: "nope" })).status, 404);
    assert.equal((await post(a, auth, { channel: "demo", videos: [1] })).status, 400);
    assert.equal((await post(a, auth, [])).status, 400);
  });

  test("the dashboard gets a one-time nonce only from a same-origin page", async () => {
    const capture = new FakeCapture();
    const nonces = new NonceStore();
    const a = app(db, { capture, nonces });
    const ask = (h: Record<string, string>) =>
      a.request("/api/capture/nonce", { method: "POST", headers: { Host: `127.0.0.1:${PORT}`, ...h }, body: "{}" });
    assert.equal((await ask({ "Content-Type": "application/json" })).status, 403, "no browser headers");
    assert.equal((await ask(browserHeaders({ "Sec-Fetch-Site": "cross-site" }))).status, 403);
    assert.equal((await ask(browserHeaders({ "Sec-Fetch-Site": "none" }))).status, 403);
    assert.equal((await ask(browserHeaders({ Origin: "http://evil.example" }))).status, 403);
    assert.equal(
      (await a.request("/api/capture/nonce", { method: "GET", headers: browserHeaders() })).status,
      404,
      "GET is not served",
    );
    const res = await ask(browserHeaders());
    assert.equal(res.status, 200);
    const { nonce } = (await res.json()) as { nonce: string };
    assert.ok(nonce.length >= 32);
    const start = (n: string, h = browserHeaders()) =>
      a.request("/api/captures", {
        method: "POST",
        headers: { ...h, "X-Capture-Nonce": n },
        body: JSON.stringify({ channel: "demo" }),
      });
    assert.equal((await start(nonce, { "Content-Type": "application/json", Host: `127.0.0.1:${PORT}` })).status, 401);
    const second = ((await (await ask(browserHeaders())).json()) as { nonce: string }).nonce;
    assert.equal((await start(second)).status, 202);
    assert.equal((await start(second)).status, 401, "a nonce works once");
    assert.equal(capture.started.length, 1);
  });

  test("no nonce without a capture engine, or with the button turned off", async () => {
    const ask = (a: ReturnType<typeof app>) =>
      a.request("/api/capture/nonce", { method: "POST", headers: browserHeaders(), body: "{}" });
    assert.equal((await ask(app(db))).status, 503);
    assert.equal((await ask(app(db, { capture: new FakeCapture(), dashboardCapture: false }))).status, 503);
  });

  test("nonces expire and are capped", () => {
    let now = 1000;
    const store = new NonceStore({ ttlMs: 100, max: 2, now: () => now });
    const a = store.issue().nonce;
    now += 101;
    assert.equal(store.consume(a), false);
    const b = store.issue().nonce;
    store.issue();
    store.issue();
    assert.equal(store.consume(b), false, "the oldest is dropped past the cap");
  });
});

describe("token file", () => {
  const home = mkdtempSync(join(tmpdir(), "plaudo-yt-token-"));
  after(() => rmSync(home, { recursive: true, force: true }));

  test("created once, 32 random bytes, owner-only", () => {
    const t = ensureToken(home);
    assert.match(t, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(ensureToken(home), t);
    assert.equal(readToken(home), t);
    if (process.platform !== "win32") assert.equal(statSync(join(home, "token")).mode & 0o777, 0o600);
    assert.ok(tokenMatches(t, t));
    assert.ok(!tokenMatches(t, t.slice(1)));
    assert.ok(!tokenMatches(t, ""));
  });
});

describe("listening socket", () => {
  test("binds to the loopback address only, and falls back when the port is taken", async () => {
    const first = await startServer({ db, token: TOKEN, staticDir: null, port: 0 });
    try {
      assert.equal(first.address, "127.0.0.1");
      const res = await fetch(`${first.url}api/health`);
      assert.equal(res.status, 200);
      const second = await startServer({ db, token: TOKEN, staticDir: null, port: first.port });
      try {
        assert.equal(second.fellBack, true);
        assert.notEqual(second.port, first.port);
        assert.equal(second.address, "127.0.0.1");
      } finally {
        await second.close();
      }
      await assert.rejects(startServer({ db, token: TOKEN, staticDir: null, port: first.port, strictPort: true }));
    } finally {
      await first.close();
    }
  });
});
