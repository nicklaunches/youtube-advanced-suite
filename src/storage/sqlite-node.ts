import { createRequire } from "node:module";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { Db, RunResult, SqlParams, Statement } from "./db.ts";

type DatabaseSyncCtor = typeof DatabaseSync;
let ctor: DatabaseSyncCtor | undefined;

/**
 * Loads `node:sqlite` while dropping the one ExperimentalWarning it emits on load, so the CLI's output stays clean.
 * Every other warning passes through.
 */
function loadSqlite(): DatabaseSyncCtor {
  if (ctor) return ctor;
  const original = process.emitWarning;
  process.emitWarning = function (this: unknown, warning: string | Error, ...rest: unknown[]) {
    const message = typeof warning === "string" ? warning : warning?.message;
    const type = typeof rest[0] === "string" ? rest[0] : (rest[0] as { type?: string } | undefined)?.type;
    const name = typeof warning === "object" ? warning?.name : undefined;
    if (/sqlite/i.test(String(message)) && (type === "ExperimentalWarning" || name === "ExperimentalWarning")) return;
    return (original as (...a: unknown[]) => void).call(process, warning, ...rest);
  } as typeof process.emitWarning;
  try {
    ctor = (createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: DatabaseSyncCtor }).DatabaseSync;
  } finally {
    process.emitWarning = original;
  }
  return ctor;
}

class NodeStatement implements Statement {
  readonly #stmt: StatementSync;
  constructor(stmt: StatementSync) {
    this.#stmt = stmt;
  }
  #args(params?: SqlParams): unknown[] {
    if (params === undefined) return [];
    return Array.isArray(params) ? params : [params];
  }
  run(params?: SqlParams): RunResult {
    const r = (this.#stmt.run as (...a: unknown[]) => { changes: number | bigint; lastInsertRowid: number | bigint })(
      ...this.#args(params),
    );
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }
  get<T>(params?: SqlParams): T | undefined {
    return (this.#stmt.get as (...a: unknown[]) => unknown)(...this.#args(params)) as T | undefined;
  }
  all<T>(params?: SqlParams): T[] {
    return (this.#stmt.all as (...a: unknown[]) => unknown[])(...this.#args(params)) as T[];
  }
}

export class NodeSqliteDb implements Db {
  readonly path: string;
  readonly #db: DatabaseSync;
  readonly #cache = new Map<string, NodeStatement>();
  #depth = 0;

  constructor(path: string, options: { readOnly?: boolean } = {}) {
    const Ctor = loadSqlite();
    this.path = path;
    this.#db = new Ctor(path, { readOnly: options.readOnly ?? false });
  }

  exec(sql: string): void {
    this.#db.exec(sql);
  }

  prepare(sql: string): Statement {
    let s = this.#cache.get(sql);
    if (!s) {
      s = new NodeStatement(this.#db.prepare(sql));
      this.#cache.set(sql, s);
    }
    return s;
  }

  transaction<T>(fn: () => T): T {
    const name = `sp${this.#depth}`;
    this.#db.exec(this.#depth === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${name}`);
    this.#depth++;
    try {
      const out = fn();
      this.#depth--;
      this.#db.exec(this.#depth === 0 ? "COMMIT" : `RELEASE ${name}`);
      return out;
    } catch (e) {
      this.#depth--;
      this.#db.exec(this.#depth === 0 ? "ROLLBACK" : `ROLLBACK TO ${name}; RELEASE ${name}`);
      throw e;
    }
  }

  pragma<T>(name: string): T {
    const row = this.#db.prepare(`PRAGMA ${name}`).get() as Record<string, unknown> | undefined;
    return (row ? Object.values(row)[0] : undefined) as T;
  }

  close(): void {
    this.#cache.clear();
    this.#db.close();
  }
}
