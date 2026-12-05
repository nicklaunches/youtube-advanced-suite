import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Attached, AttachOptions } from "../core/browser/attach.ts";
import type { Db } from "../storage/db.ts";
import { openDatabase } from "../storage/migrate.ts";
import {
  CliError,
  type CommandContext,
  DB_FILE,
  ExitCode,
  makeOutput,
  resolveHome,
  type Writer,
  wrapDbErrors,
} from "./context.ts";
import { type Command, commandHelp, GLOBAL_OPTIONS, loadCommands, mainHelp } from "./registry.ts";
import { toolVersion } from "./version.ts";

export { toolVersion } from "./version.ts";

export interface RunOptions {
  env?: NodeJS.ProcessEnv;
  stdout?: Writer;
  stderr?: Writer;
  stdin?: NodeJS.ReadableStream;
  commands?: Map<string, Command>;
  /** The fetch plain HTTP captures send with (tests). */
  fetch?: typeof fetch;
  /** Opens the Studio tab for `login` (tests). */
  attach?: (options: AttachOptions) => Promise<Attached>;
  /** The wait captures pace their requests and retries with (tests). */
  sleep?: (ms: number) => Promise<void>;
}

/** Runs the CLI with the given arguments (without `node` and the script path) and returns the exit code. */
export async function runCli(argv: string[], options: RunOptions = {}): Promise<number> {
  const stdout: Writer = options.stdout ?? process.stdout;
  const stderr: Writer = options.stderr ?? process.stderr;
  const version = toolVersion();
  const first = argv.findIndex((a) => !a.startsWith("-"));
  const name = first >= 0 ? argv[first] : undefined;
  const commands = options.commands ?? (await loadCommands(undefined, name));
  if (argv.includes("--version")) {
    stdout.write(`${version}\n`);
    return ExitCode.ok;
  }
  if (!name) {
    (argv.length && !argv.some((a) => a === "--help" || a === "-h") ? stderr : stdout).write(
      `${mainHelp(commands, version)}\n`,
    );
    return argv.length && !argv.some((a) => a === "--help" || a === "-h") ? ExitCode.usage : ExitCode.ok;
  }
  const command = commands.get(name as string);
  if (!command) {
    stderr.write(`unknown command: ${name}\nRun \`plaudo-yt --help\` for the list.\n`);
    return ExitCode.usage;
  }
  const rest = [...argv.slice(0, first), ...argv.slice(first + 1)];
  const specs = { ...GLOBAL_OPTIONS, ...(command.options ?? {}) };
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: rest,
      options: Object.fromEntries(
        Object.entries(specs).map(([k, o]) => [
          k,
          { type: o.type, ...(o.short ? { short: o.short } : {}), ...(o.multiple ? { multiple: true } : {}) },
        ]),
      ),
      allowPositionals: true,
      strict: command.strict !== false,
    });
  } catch (e) {
    stderr.write(`${e instanceof Error ? e.message : String(e)}\n\n${commandHelp(command)}\n`);
    return ExitCode.usage;
  }
  const v = parsed.values as Record<string, string | boolean | string[] | undefined>;
  if (v.help) {
    stdout.write(`${commandHelp(command)}\n`);
    return ExitCode.ok;
  }
  const env = options.env ?? process.env;
  const home = resolveHome(v.home as string | undefined, env);
  const global = {
    home,
    dbPath: (v.db as string | undefined) ?? join(home, DB_FILE),
    profile: (v.profile as string | undefined) ?? "main",
    json: v.json === true,
    verbose: v.verbose === true,
  };
  const out = makeOutput(global, stdout, stderr);
  const opened: Db[] = [];
  const ctx: CommandContext = {
    ...global,
    args: parsed.positionals,
    options: Object.fromEntries(Object.entries(v).filter(([k]) => !(k in GLOBAL_OPTIONS))),
    out,
    env,
    stdin: options.stdin ?? process.stdin,
    stdout,
    profileSet: v.profile !== undefined,
    dbSet: v.db !== undefined,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.attach ? { attach: options.attach } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
    openDb: (o) =>
      wrapDbErrors(() => {
        const db = openDatabase(global.dbPath, o);
        opened.push(db);
        return db;
      }),
  };
  try {
    return (await command.run(ctx)) ?? ExitCode.ok;
  } catch (e) {
    if (e instanceof CliError) {
      out.error(e.message);
      out.json({ ok: false, error: e.message, code: e.code });
      return e.code;
    }
    out.error(
      global.verbose && e instanceof Error
        ? (e.stack ?? e.message)
        : `error: ${e instanceof Error ? e.message : String(e)}`,
    );
    return ExitCode.failedTasks;
  } finally {
    for (const db of opened) db.close();
  }
}
