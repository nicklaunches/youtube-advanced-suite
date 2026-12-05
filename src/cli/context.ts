import { homedir } from "node:os";
import { join } from "node:path";
import type { Attached, AttachOptions } from "../core/browser/attach.ts";
import type { Db } from "../storage/db.ts";
import type { OpenOptions } from "../storage/migrate.ts";

export const ExitCode = {
  ok: 0,
  failedTasks: 1,
  usage: 2,
  signedOut: 3,
  chrome: 4,
  database: 5,
} as const;
export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode];

/** Thrown by a command to stop with a message and an exit code. */
export class CliError extends Error {
  override name = "CliError";
  readonly code: ExitCode;
  constructor(message: string, code: ExitCode = ExitCode.usage) {
    super(message);
    this.code = code;
  }
}

/** The data directory: `--home`, else `PLAUDO_HOME`, else the platform's application data folder. */
export function resolveHome(
  flag?: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  if (flag) return flag;
  if (env.PLAUDO_HOME) return env.PLAUDO_HOME;
  const home = homedir();
  if (platform === "darwin") return join(home, "Library", "Application Support", "plaudo-youtube");
  if (platform === "win32") return join(env.APPDATA ?? join(home, "AppData", "Roaming"), "plaudo-youtube");
  return join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "plaudo-youtube");
}

export const DB_FILE = "db.sqlite";

export interface GlobalOptions {
  home: string;
  /** `--db` or `<home>/db.sqlite`. */
  dbPath: string;
  profile: string;
  json: boolean;
  verbose: boolean;
}

export interface Output {
  /** A line for people. Suppressed with `--json`. */
  line(text?: string): void;
  /** The machine-readable result. Printed only with `--json`. */
  json(value: unknown): void;
  /** Diagnostics on stderr, shown with `--verbose`. */
  debug(text: string): void;
  error(text: string): void;
}

/** Anything with a string `write`, such as process.stdout or a collector in tests. */
export interface Writer {
  write(text: string): unknown;
}

export function makeOutput(
  global: Pick<GlobalOptions, "json" | "verbose">,
  stdout: Writer = process.stdout,
  stderr: Writer = process.stderr,
): Output {
  return {
    line: (text = "") => {
      if (!global.json) stdout.write(`${text}\n`);
    },
    json: (value) => {
      if (global.json) stdout.write(`${JSON.stringify(value, null, 2)}\n`);
    },
    debug: (text) => {
      if (global.verbose) stderr.write(`${text}\n`);
    },
    error: (text) => stderr.write(`${text}\n`),
  };
}

export interface CommandContext extends GlobalOptions {
  /** Positional arguments after the command name. */
  args: string[];
  /** Command options, parsed from the command's own option specs. */
  options: Record<string, string | boolean | string[] | undefined>;
  out: Output;
  /** The environment the CLI was started with (tests pass their own). */
  env: NodeJS.ProcessEnv;
  /** Standard input, for `mcp` (tests pass a stream). */
  stdin: NodeJS.ReadableStream;
  /** Standard output itself, for protocol messages that must not go through `out`. */
  stdout: Writer;
  /** True when `--profile` was given, so a command may otherwise use the channel's own profile. */
  profileSet?: boolean;
  /** True when `--db` was given. */
  dbSet?: boolean;
  /** The fetch plain HTTP captures send with; tests pass a fake. */
  fetch?: typeof fetch;
  /** Opens the Studio tab for `login`; tests pass a fake browser. */
  attach?: (options: AttachOptions) => Promise<Attached>;
  /** The wait captures pace their requests and retries with; tests pass one that returns at once. */
  sleep?: (ms: number) => Promise<void>;
  /** Opens the database at `dbPath`, applying pending migrations unless told otherwise. Closed after the command. */
  openDb(options?: OpenOptions): Db;
}

export function wrapDbErrors<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof CliError) throw e;
    throw new CliError(`database error: ${e instanceof Error ? e.message : String(e)}`, ExitCode.database);
  }
}
