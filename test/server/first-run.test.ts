import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { readConfig, writeConfig } from "../../src/core/browser/profile.ts";
import { termsNotice, termsState } from "../../src/core/browser/terms.ts";
import { NonceStore } from "../../src/server/security.ts";
import { unavailableSetup } from "../../src/server/setup-hook.ts";
import { createSetupService } from "../../src/service/setup-service.ts";
import { getMeta } from "../../src/storage/runs.ts";
import { memDb } from "../support/helpers.ts";
import { app, browserHeaders, FakeCapture, get, PORT, TOKEN } from "./setup.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-first-run-"));
after(() => rmSync(dir, { recursive: true, force: true }));

let homes = 0;
function empty() {
  const home = join(dir, `home-${++homes}`);
  const db = memDb();
  const nonces = new NonceStore();
  const setup = createSetupService({ db, home, toolVersion: "test", now: () => Date.parse("2026-12-01T12:00:00Z") });
  const a = app(db, { capture: new FakeCapture(), setup, nonces });
  return { home, db, a, setup, nonces };
}

type App = ReturnType<typeof app>;
const bearer = { Authorization: `Bearer ${TOKEN}` };
const accept = (a: App, body: unknown, headers: Record<string, string> = bearer) =>
  a.request("/api/setup/terms", {
    method: "POST",
    headers: { Host: `127.0.0.1:${PORT}`, "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

async function nonceFor(a: App): Promise<string> {
  const res = await a.request("/api/capture/nonce", { method: "POST", headers: browserHeaders(), body: "{}" });
  assert.equal(res.status, 200);
  return ((await res.json()) as { nonce: string }).nonce;
}

describe("first run from the dashboard: the notice", () => {
  test("an empty data folder: no channel, the notice missing, its text and hash with the token", async () => {
    const f = empty();
    assert.deepEqual(await (await get(f.a, "/api/channels")).json(), { channels: [] });
    const health = (await (await get(f.a, "/api/health")).json()) as { setup: { dashboard: boolean } };
    assert.equal(health.setup.dashboard, true);
    const res = await get(f.a, "/api/setup", bearer);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const body = (await res.json()) as { terms: string; notice: { text: string; sha256: string } };
    assert.equal(body.terms, "missing");
    assert.equal(body.notice.sha256, termsNotice().sha256);
    assert.match(body.notice.text, /Terms of Service/);
  });

  test("guards: 401 without a credential, a nonce once from a same-origin page, 503 when off or without a hook", async () => {
    const f = empty();
    const refused: Record<string, string>[] = [{}, { Authorization: "Bearer wrong" }, { "X-Capture-Nonce": "made-up" }];
    for (const h of refused) {
      const res = await get(f.a, "/api/setup", h);
      assert.equal(res.status, 401, JSON.stringify(h));
      assert.equal((await accept(f.a, { sha256: termsNotice().sha256 }, h)).status, 401, JSON.stringify(h));
    }
    const nonce = await nonceFor(f.a);
    const page = { ...browserHeaders({ "X-Capture-Nonce": nonce }) };
    delete (page as Record<string, string>).Origin;
    delete (page as Record<string, string>)["Content-Type"];
    assert.equal((await get(f.a, "/api/setup", page)).status, 200, "a same-origin GET carries no Origin");
    assert.equal((await get(f.a, "/api/setup", page)).status, 401, "a nonce works once");
    const crossSite = await get(f.a, "/api/setup", {
      ...browserHeaders({ "X-Capture-Nonce": await nonceFor(f.a), "Sec-Fetch-Site": "cross-site" }),
    });
    assert.equal(crossSite.status, 403);
    assert.equal(termsState(f.home), "missing");

    const db = memDb();
    const cases: [string, App][] = [
      ["--no-capture-button", app(db, { capture: new FakeCapture(), setup: f.setup, dashboardCapture: false })],
      ["no setup hook", app(db, { capture: new FakeCapture() })],
      ["no capture hook", app(db, { setup: f.setup })],
      ["the unavailable hook", app(db, { capture: new FakeCapture(), setup: unavailableSetup })],
    ];
    for (const [name, a] of cases) {
      const g = await get(a, "/api/setup", bearer);
      assert.equal(g.status, 503, name);
      assert.equal(((await g.json()) as { error: string }).error, "setup_unavailable");
      assert.equal((await accept(a, { sha256: termsNotice().sha256 })).status, 503, name);
      const health = (await (await get(a, "/api/health")).json()) as { setup: { dashboard: boolean } };
      assert.equal(health.setup.dashboard, false, name);
    }
    assert.equal(termsState(f.home), "missing");
  });

  test("a wrong, malformed or padded hash is refused and nothing is written", async () => {
    const f = empty();
    const bad = async (body: unknown, status: number, field?: string) => {
      const res = await accept(f.a, body);
      assert.equal(res.status, status, JSON.stringify(body));
      const b = (await res.json()) as { error: string; field?: string };
      if (field) assert.equal(b.field, field);
      return b;
    };
    assert.equal((await bad({ sha256: "0".repeat(64) }, 409)).error, "notice_mismatch");
    await bad({}, 400, "sha256");
    await bad({ sha256: termsNotice().sha256.toUpperCase() }, 400, "sha256");
    await bad({ sha256: `${termsNotice().sha256} ` }, 400, "sha256");
    await bad({ sha256: termsNotice().sha256, at: "2020-01-01" }, 400, "at");
    await bad([], 400, "body");
    assert.deepEqual(readConfig(f.home), {});
    assert.equal(getMeta(f.db, "terms_sha256"), null);
  });

  test("the shipped hash accepts it with the same writes as init; accepting again keeps the first time", async () => {
    const f = empty();
    const res = await accept(f.a, { sha256: termsNotice().sha256 });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { terms: "accepted" });
    assert.equal(termsState(f.home), "accepted");
    const config = readConfig(f.home);
    assert.equal(config.termsAcceptedAt, "2026-12-01T12:00:00.000Z");
    assert.equal(config.toolVersion, "test");
    assert.equal(getMeta(f.db, "terms_sha256"), termsNotice().sha256);
    assert.equal(getMeta(f.db, "terms_accepted_at"), "2026-12-01T12:00:00.000Z");
    const again = await f.setup.acceptTerms(termsNotice().sha256);
    assert.equal(again.terms, "accepted");
    assert.equal(readConfig(f.home).termsAcceptedAt, "2026-12-01T12:00:00.000Z");
  });

  test("a notice accepted in an earlier text reads as changed until it is accepted again", async () => {
    const f = empty();
    writeConfig(f.home, {
      chromePath: "/opt/chrome",
      termsAcceptedAt: "2026-01-01T00:00:00.000Z",
      termsSha256: "0".repeat(64),
    });
    const body = (await (await get(f.a, "/api/setup", bearer)).json()) as { terms: string };
    assert.equal(body.terms, "changed");
    assert.equal((await accept(f.a, { sha256: termsNotice().sha256 })).status, 200);
    assert.equal(termsState(f.home), "accepted");
    assert.equal(readConfig(f.home).chromePath, "/opt/chrome", "other settings are kept");
  });
});
