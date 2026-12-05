import { existsSync } from "node:fs";
import type { Db } from "../storage/db.ts";
import { openDatabase, SCHEMA_VERSION, SchemaTooNewError } from "../storage/migrate.ts";
import { createMcpServer, type McpServer, ToolError } from "./protocol.ts";
import { analyticsTools } from "./tools.ts";

export const SERVER_NAME = "plaudo-yt";

export const INSTRUCTIONS =
  "These tools read the user's own YouTube Studio analytics that plaudo-yt captured into a database on this computer: channels, videos, daily numbers, retention, traffic sources, audience and comments. They are read-only and cannot start a capture, sign in or reach YouTube, so the numbers are only as new as the last capture: check the freshness field (or yt_capture_status) and say how old the data is when it matters. Start with yt_list_channels; units are in each answer (watch time in hours, durations in seconds, rates in percent).";

export interface ReadOnlyDatabase {
  /** The open database, opened on first use; throws a ToolError the model can read when it cannot be opened. */
  get(): Db;
  close(): void;
}

/**
 * The database the MCP tools read, opened read-only on the first tool call (and `PRAGMA query_only` on top), never
 * migrated or created. Messages name no path: the user can find it with `plaudo-yt doctor`.
 */
export function readOnlyDatabase(path: string, log: (text: string) => void = () => {}): ReadOnlyDatabase {
  let db: Db | null = null;
  return {
    get() {
      if (db) return db;
      if (path !== ":memory:" && !existsSync(path))
        throw new ToolError(
          "No plaudo-yt database exists yet. The user has to run `plaudo-yt init`, `plaudo-yt login` and `plaudo-yt capture` in a terminal first.",
        );
      let opened: Db | null = null;
      try {
        opened = openDatabase(path, { readOnly: true, migrate: false });
        opened.exec("PRAGMA query_only = ON");
        const version = opened.pragma<number>("user_version") ?? 0;
        if (version < SCHEMA_VERSION)
          throw new ToolError(
            `The database uses an older layout (version ${version}, this plaudo-yt reads ${SCHEMA_VERSION}). The user can run \`plaudo-yt db migrate\` in a terminal.`,
          );
      } catch (e) {
        opened?.close();
        if (e instanceof ToolError) throw e;
        if (e instanceof SchemaTooNewError)
          throw new ToolError("The database was written by a newer plaudo-yt. The user should update plaudo-yt.");
        log(`cannot open the database: ${e instanceof Error ? e.message : String(e)}`);
        throw new ToolError("The database could not be opened. The user can run `plaudo-yt doctor` in a terminal.");
      }
      db = opened;
      return db;
    },
    close() {
      db?.close();
      db = null;
    },
  };
}

export interface AnalyticsServerOptions {
  db: () => Db;
  version: string;
  now?: () => Date;
  log?: (text: string) => void;
}

/** The plaudo-yt MCP server: the read-only analytics tools behind the protocol core. */
export function createAnalyticsServer(options: AnalyticsServerOptions): McpServer {
  return createMcpServer({
    info: { name: SERVER_NAME, title: "plaudo-yt YouTube analytics", version: options.version },
    instructions: INSTRUCTIONS,
    tools: analyticsTools({ db: options.db, ...(options.now ? { now: options.now } : {}) }),
    ...(options.log ? { log: options.log } : {}),
  });
}
