import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Db } from "./db.ts";
import { NodeSqliteDb } from "./sqlite-node.ts";

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATION_FILE = /^(\d{4})_([\w-]+)\.sql$/;

export function migrationsDir(): string {
  return fileURLToPath(new URL("./migrations/", import.meta.url));
}

/** Reads `NNNN_name.sql` files in version order. Versions must start at 1 and have no gaps. */
export function loadMigrations(dir: string = migrationsDir()): Migration[] {
  const list = readdirSync(dir)
    .map((f) => MIGRATION_FILE.exec(f))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ version: Number(m[1]), name: m[2] as string, sql: readFileSync(`${dir}/${m[0]}`, "utf8") }))
    .sort((a, b) => a.version - b.version);
  list.forEach((m, i) => {
    if (m.version !== i + 1) throw new Error(`migration ${m.version} out of sequence (expected ${i + 1})`);
  });
  return list;
}

export const SCHEMA_VERSION: number = loadMigrations().length;

export class SchemaTooNewError extends Error {
  override name = "SchemaTooNewError";
}

export interface MigrateResult {
  from: number;
  to: number;
  applied: string[];
  backup: string | null;
}

/**
 * Applies pending migrations, each in its own transaction, and records the version in `PRAGMA user_version`.
 * Forward only. A non-empty database is first copied to `<path>.bak-<old version>`.
 */
export function migrate(db: Db, migrations: Migration[] = loadMigrations()): MigrateResult {
  const from = db.pragma<number>("user_version") ?? 0;
  const latest = migrations.length;
  if (from > latest)
    throw new SchemaTooNewError(
      `database schema ${from} is newer than this tool understands (${latest}); upgrade plaudo-yt`,
    );
  const pending = migrations.filter((m) => m.version > from);
  let backup: string | null = null;
  if (pending.length && from > 0 && db.path !== ":memory:") {
    backup = `${db.path}.bak-${from}`;
    if (!existsSync(backup)) db.exec(`VACUUM INTO '${backup.replaceAll("'", "''")}'`);
  }
  for (const m of pending) {
    db.transaction(() => {
      db.exec(m.sql);
      db.exec(`PRAGMA user_version = ${m.version}`);
    });
  }
  return {
    from,
    to: Math.max(from, latest),
    applied: pending.map((m) => `${String(m.version).padStart(4, "0")}_${m.name}`),
    backup,
  };
}

export interface OpenOptions {
  /** Apply pending migrations on open. Default true. */
  migrate?: boolean;
  readOnly?: boolean;
}

/** Opens (and creates) a database file: WAL mode, foreign keys on, pending migrations applied. */
export function openDatabase(path: string, options: OpenOptions = {}): Db {
  if (path !== ":memory:" && !options.readOnly) mkdirSync(dirname(path), { recursive: true });
  const db = new NodeSqliteDb(path, { readOnly: options.readOnly ?? false });
  try {
    db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    if (path !== ":memory:" && !options.readOnly) db.exec("PRAGMA journal_mode = WAL;");
    if (options.migrate ?? !options.readOnly) migrate(db);
    else {
      const v = db.pragma<number>("user_version") ?? 0;
      if (v > SCHEMA_VERSION)
        throw new SchemaTooNewError(`database schema ${v} is newer than this tool understands (${SCHEMA_VERSION})`);
    }
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}
