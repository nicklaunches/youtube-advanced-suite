import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { readConfig, writeConfig } from "../../src/core/browser/profile.ts";
import { NonceStore } from "../../src/server/security.ts";
import { createScheduler } from "../../src/service/scheduler.ts";
import { createSettingsService } from "../../src/service/settings-service.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { memDb } from "../support/helpers.ts";
import { app, browserHeaders, FakeCapture, get, PORT, TOKEN } from "./setup.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-settings-"));
after(() => rmSync(dir, { recursive: true, force: true }));

let homes = 0;
function rig(o: { dashboardCapture?: boolean; autoCapture?: boolean; settings?: boolean } = {}) {
  const home = join(dir, `home-${++homes}`);
  writeConfig(home, { termsAcceptedAt: "2026-12-01T12:00:00.000Z", termsSha256: "0".repeat(64) });
  const db = memDb();
  ensureChannel(db, { id: "UCFakeChannel00000000001", alias: "demo", profile: "main" });
  const capture = new FakeCapture() as FakeCapture & { activeRunId: number | null };
  capture.activeRunId = null;
  const scheduler = createScheduler({ db, home, capture, enabled: o.autoCapture ?? true, signedInAt: () => 1 });
  const nonces = new NonceStore();
  const a = app(db, {
    capture,
    nonces,
    ...(o.settings === false ? {} : { settings: createSettingsService({ home, scheduler }) }),
    ...(o.dashboardCapture !== undefined ? { dashboardCapture: o.dashboardCapture } : {}),
  });
  return { home, a };
}

type App = ReturnType<typeof app>;
const bearer = { Authorization: `Bearer ${TOKEN}` };
const put = (a: App, body: unknown, headers: Record<string, string> = bearer) =>
  a.request("/api/settings", {
    method: "PUT",
    headers: { Host: `127.0.0.1:${PORT}`, "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

async function nonceFor(a: App): Promise<string> {
  const res = await a.request("/api/capture/nonce", { method: "POST", headers: browserHeaders(), body: "{}" });
  assert.equal(res.status, 200);
  return ((await res.json()) as { nonce: string }).nonce;
}

describe("GET and PUT /api/settings", () => {
  test("reads the default, writes config.json and keeps its other keys", async () => {
    const r = rig();
    const res = await get(r.a, "/api/settings", bearer);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { autoCapture: { everyHours: 6, disabledByServer: false } });
    const changed = await put(r.a, { autoCapture: { everyHours: 24 } });
    assert.equal(changed.status, 200);
    assert.deepEqual(await changed.json(), { autoCapture: { everyHours: 24, disabledByServer: false } });
    assert.deepEqual(readConfig(r.home).autoCapture, { everyHours: 24 });
    assert.equal(readConfig(r.home).termsSha256, "0".repeat(64));
    const health = (await (await get(r.a, "/api/health")).json()) as Record<string, unknown>;
    assert.deepEqual(health.settings, { dashboard: true });
    assert.deepEqual(health.autoCapture, { everyHours: 24, disabledByServer: false });
  });

  test("guards: 401 without a credential, a nonce once from a same-origin page", async () => {
    const r = rig();
    const refused: Record<string, string>[] = [{}, { Authorization: "Bearer wrong" }, { "X-Capture-Nonce": "made-up" }];
    for (const headers of refused) {
      assert.equal((await get(r.a, "/api/settings", headers)).status, 401);
      assert.equal((await put(r.a, { autoCapture: { everyHours: 0 } }, headers)).status, 401);
    }
    assert.equal(readConfig(r.home).autoCapture, undefined);
    const nonce = await nonceFor(r.a);
    const page = browserHeaders({ "X-Capture-Nonce": nonce });
    assert.equal((await put(r.a, { autoCapture: { everyHours: 0 } }, page)).status, 200);
    assert.equal((await put(r.a, { autoCapture: { everyHours: 12 } }, page)).status, 401, "a nonce works once");
    assert.deepEqual(readConfig(r.home).autoCapture, { everyHours: 0 });
    const plain = await r.a.request("/api/settings", {
      method: "PUT",
      headers: { Host: `127.0.0.1:${PORT}`, "Content-Type": "text/plain", ...bearer },
      body: "{}",
    });
    assert.equal(plain.status, 403, "a body that is not JSON");
  });

  test("400 names the field for a value the tool does not offer or a key it does not know", async () => {
    const r = rig();
    for (const [body, field] of [
      [{ autoCapture: { everyHours: 3 } }, "autoCapture.everyHours"],
      [{ autoCapture: { everyHours: "6" } }, "autoCapture.everyHours"],
      [{ autoCapture: { everyHours: 6, at: "09:00" } }, "autoCapture.at"],
      [{ autoCapture: 6 }, "autoCapture"],
      [{ theme: "dark" }, "theme"],
    ] as const) {
      const res = await put(r.a, body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(((await res.json()) as { field: string }).field, field);
    }
    assert.equal(readConfig(r.home).autoCapture, undefined);
  });

  test("503 with --no-capture-button or without a settings hook; --no-auto-capture is reported", async () => {
    for (const r of [rig({ dashboardCapture: false }), rig({ settings: false })]) {
      assert.equal((await get(r.a, "/api/settings", bearer)).status, 503);
      const res = await put(r.a, { autoCapture: { everyHours: 0 } });
      assert.equal(res.status, 503);
      assert.equal(((await res.json()) as { error: string }).error, "settings_unavailable");
      assert.equal(readConfig(r.home).autoCapture, undefined);
    }
    const locked = (await (await get(rig({ dashboardCapture: false }).a, "/api/health")).json()) as Record<
      string,
      unknown
    >;
    assert.deepEqual(locked.settings, { dashboard: false });
    assert.deepEqual(locked.autoCapture, { everyHours: 6, disabledByServer: false }, "read-only, still shown");
    const off = rig({ autoCapture: false });
    assert.deepEqual(await (await get(off.a, "/api/settings", bearer)).json(), {
      autoCapture: { everyHours: 6, disabledByServer: true },
    });
  });

  test("the capture dialog's info carries the channel's automatic capture state", async () => {
    const r = rig();
    const info = (await (await get(r.a, "/api/channels/demo/capture")).json()) as { auto: Record<string, unknown> };
    assert.equal(info.auto.status, "paused", "the notice in this data folder is not the one shipped");
    assert.equal(info.auto.reason, "terms");
    await put(r.a, { autoCapture: { everyHours: 0 } });
    const off = (await (await get(r.a, "/api/channels/demo/capture")).json()) as { auto: Record<string, unknown> };
    assert.deepEqual(off.auto, { everyHours: 0, status: "off", reason: "setting", nextAt: null, failures: 0 });
  });

  test("POST /api/captures ignores a trigger in the body: only the scheduler stores schedule", async () => {
    const db = memDb();
    ensureChannel(db, { id: "UCFakeChannel00000000001", alias: "demo", profile: "main" });
    const capture = new FakeCapture();
    const a = app(db, { capture });
    const res = await a.request("/api/captures", {
      method: "POST",
      headers: { Host: `127.0.0.1:${PORT}`, "Content-Type": "application/json", ...bearer },
      body: JSON.stringify({ channel: "demo", preset: "quick", trigger: "schedule" }),
    });
    assert.equal(res.status, 202);
    assert.equal((capture.started[0] as Record<string, unknown>).trigger, undefined);
  });
});
