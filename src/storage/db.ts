/**
 * The only database surface the rest of the code uses. It matches the synchronous style shared by `node:sqlite` and
 * `better-sqlite3`, so either can sit behind it. Named parameters are passed as objects with bare keys
 * (`{ id: 1 }` for `:id` in the SQL).
 */
export type SqlValue = string | number | bigint | null | Uint8Array;
export type SqlParams = Record<string, SqlValue> | SqlValue[];

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface Statement {
  run(params?: SqlParams): RunResult;
  get<T = Record<string, unknown>>(params?: SqlParams): T | undefined;
  all<T = Record<string, unknown>>(params?: SqlParams): T[];
}

export interface Db {
  readonly path: string;
  exec(sql: string): void;
  prepare(sql: string): Statement;
  /** Runs `fn` in a transaction (a savepoint when already inside one) and commits, or rolls back on throw. */
  transaction<T>(fn: () => T): T;
  pragma<T = unknown>(name: string): T;
  close(): void;
}
