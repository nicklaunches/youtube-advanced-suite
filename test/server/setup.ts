import { fileURLToPath } from "node:url";
import type { Hono } from "hono";
import { createApp } from "../../src/server/app.ts";
import type { CaptureHook } from "../../src/server/capture-hook.ts";
import type { LoginHook } from "../../src/server/login-hook.ts";
import { NonceStore } from "../../src/server/security.ts";
import type { SettingsHook } from "../../src/server/settings-hook.ts";
import type { SetupHook } from "../../src/server/setup-hook.ts";
import type { Db } from "../../src/storage/db.ts";
import { captureDemo } from "../../src/testing/demo.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { memDb } from "../support/helpers.ts";

export const STATIC_FIXTURE = fileURLToPath(new URL("./static-fixture/", import.meta.url));
export const PORT = 4319;
export const ORIGIN = `http://127.0.0.1:${PORT}`;
export const TOKEN = "test-token-not-secret-0123456789abcdefghijk";

export const studio = new FakeStudio({ videoCount: 6, days: 30 });

/** A database with one demo capture, plus an earlier retention snapshot of FakeVid0001 to compare against. */
export async function demoDb(): Promise<Db> {
  const db = memDb();
  await captureDemo(db, studio);
  db.exec(`INSERT INTO retention_points (video_id, snapshot_date, idx, position, pct_watching, identified_by, run_id, captured_at)
    SELECT video_id, '2026-11-20', idx, position, pct_watching * 0.9, identified_by, run_id, '2026-11-20T12:00:00.000Z'
    FROM retention_points WHERE video_id = 'FakeVid0001'`);
  return db;
}

export function app(
  db: Db,
  options: {
    capture?: CaptureHook;
    login?: LoginHook;
    setup?: SetupHook;
    settings?: SettingsHook;
    nonces?: NonceStore;
    dashboardCapture?: boolean;
  } = {},
): Hono {
  return createApp({
    db,
    port: () => PORT,
    token: TOKEN,
    staticDir: STATIC_FIXTURE,
    nonces: options.nonces ?? new NonceStore(),
    ...(options.capture ? { capture: options.capture } : {}),
    ...(options.login ? { login: options.login } : {}),
    ...(options.setup ? { setup: options.setup } : {}),
    ...(options.settings ? { settings: options.settings } : {}),
    ...(options.dashboardCapture !== undefined ? { dashboardCapture: options.dashboardCapture } : {}),
  });
}

/** A request as a page of the dashboard would send it. */
export function browserHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    Host: `127.0.0.1:${PORT}`,
    Origin: ORIGIN,
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-Mode": "cors",
    "Content-Type": "application/json",
    ...extra,
  };
}

export function get(a: Hono, path: string, headers: Record<string, string> = {}) {
  return a.request(path, { headers: { Host: `127.0.0.1:${PORT}`, ...headers } });
}

export class FakeCapture implements CaptureHook {
  readonly available = true;
  started: unknown[] = [];
  async startCapture(options: unknown) {
    this.started.push(options);
    return { runId: 4242 };
  }
  async status(runId: number) {
    return runId === 4242 ? { runId, state: "running" as const, progress: { done: 1, total: 10 } } : null;
  }
}
