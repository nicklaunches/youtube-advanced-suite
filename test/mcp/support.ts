import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyticsServer, readOnlyDatabase } from "../../src/mcp/server.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import { captureDemo, demoStudio, ingestFixtures, loadFixtures } from "../../src/testing/demo.ts";
import { FIXTURES_DIR } from "../support/helpers.ts";

export const NOW = new Date("2026-12-01T12:00:00.000Z");

/** A temporary data folder holding a demo database: the generated demo channel plus the fixture channel. */
export async function demoHome(options: { fixtures?: boolean } = {}): Promise<string> {
  const home = mkdtempSync(join(tmpdir(), "plaudo-yt-mcp-"));
  const db = openDatabase(join(home, "db.sqlite"));
  await captureDemo(db, demoStudio({ videoCount: 8, days: 60, endDay: "2026-11-30" }), { thumbnails: false });
  if (options.fixtures !== false) ingestFixtures(db, loadFixtures(FIXTURES_DIR));
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  return home;
}

export interface ToolAnswer {
  isError: boolean;
  text: string;
  // biome-ignore lint/suspicious/noExplicitAny: answers are checked field by field in the tests
  json: any;
}

/** An in-process client of the analytics server over the database in `home`, already initialized. */
export function client(home: string) {
  const database = readOnlyDatabase(join(home, "db.sqlite"));
  const logs: string[] = [];
  const server = createAnalyticsServer({
    db: () => database.get(),
    version: "0.0.0-test",
    now: () => NOW,
    log: (t) => logs.push(t),
  });
  let id = 0;
  // biome-ignore lint/suspicious/noExplicitAny: raw JSON-RPC responses
  const request = (method: string, params?: Record<string, unknown>): any =>
    server.handle({ jsonrpc: "2.0", id: ++id, method, ...(params ? { params } : {}) });
  request("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  return {
    server,
    logs,
    request,
    close: () => database.close(),
    call(name: string, args: Record<string, unknown> = {}): ToolAnswer {
      const r = request("tools/call", { name, arguments: args });
      if (r.error) throw new Error(`protocol error ${r.error.code}: ${r.error.message}`);
      const text = r.result.content[0].text as string;
      let json: unknown = null;
      if (!r.result.isError) json = JSON.parse(text);
      return { isError: r.result.isError, text, json };
    },
  };
}
