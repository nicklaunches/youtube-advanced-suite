import { readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type CommandContext, ExitCode } from "./context.ts";

export interface OptionSpec {
  type: "string" | "boolean";
  short?: string;
  multiple?: boolean;
  description: string;
  /** Shown in help as the value placeholder, e.g. `<id>`. */
  value?: string;
}

export interface Command {
  name: string;
  summary: string;
  /** Usage line after `plaudo-yt`, e.g. `db <path|migrate|stats>`. */
  usage: string;
  description?: string;
  options?: Record<string, OptionSpec>;
  /** Commands not built yet. Listed in help as such. */
  stub?: boolean;
  /** Reject options the command does not declare. Default true. */
  strict?: boolean;
  /** Returns the exit code; nothing means 0. */
  run(ctx: CommandContext): number | undefined | Promise<number | undefined>;
}

export function defineCommand(command: Command): Command {
  return command;
}

/** A placeholder for a command another part of the project will provide: prints "not implemented" and exits 1. */
export function defineStub(
  name: string,
  summary: string,
  usage: string,
  options: Record<string, OptionSpec> = {},
): Command {
  return {
    name,
    summary,
    usage,
    options,
    stub: true,
    strict: false,
    run(ctx) {
      ctx.out.error(`${name}: not implemented yet`);
      ctx.out.json({ ok: false, error: "not_implemented", command: name });
      return ExitCode.failedTasks;
    },
  };
}

export const GLOBAL_OPTIONS: Record<string, OptionSpec> = {
  home: {
    type: "string",
    value: "<dir>",
    description: "Data directory (default: PLAUDO_HOME or the platform's app data folder)",
  },
  db: { type: "string", value: "<file>", description: "Database file (default: <home>/db.sqlite)" },
  profile: { type: "string", value: "<name>", description: "Chrome profile name (default: main)" },
  json: { type: "boolean", description: "Machine-readable output" },
  verbose: { type: "boolean", short: "v", description: "More detail on stderr" },
  help: { type: "boolean", short: "h", description: "Show help" },
};

export function commandsDir(): string {
  return fileURLToPath(new URL("./commands/", import.meta.url));
}

/**
 * Every command module in the commands folder, by name. Each file default-exports one `defineCommand(...)`, so adding
 * a command means adding a file; nothing else lists them. With `only`, just the file of that name is loaded when it
 * holds that command, so a run never loads the modules of the commands it does not run.
 */
export async function loadCommands(dir: string = commandsDir(), only?: string): Promise<Map<string, Command>> {
  const files = readdirSync(dir)
    .filter((f) => /\.(js|ts)$/.test(f) && !f.endsWith(".d.ts") && !f.endsWith(".test.ts"))
    .sort();
  if (only) {
    const own = files.filter((f) => f.replace(/\.(js|ts)$/, "") === only);
    if (own.length === 1) {
      const one = await loadFiles(dir, own);
      if (one.has(only)) return one;
    }
  }
  return loadFiles(dir, files);
}

async function loadFiles(dir: string, files: string[]): Promise<Map<string, Command>> {
  const out = new Map<string, Command>();
  for (const f of files) {
    const mod = (await import(pathToFileURL(`${dir}/${f}`).href)) as { default?: Command };
    const c = mod.default;
    if (!c?.name || typeof c.run !== "function") throw new Error(`${f} does not default-export a command`);
    if (out.has(c.name)) throw new Error(`command ${c.name} defined twice`);
    out.set(c.name, c);
  }
  return out;
}

function optionLines(options: Record<string, OptionSpec>): string[] {
  const rows = Object.entries(options).map(([name, o]) => [
    `${o.short ? `-${o.short}, ` : "    "}--${name}${o.value ? ` ${o.value}` : ""}`,
    o.description,
  ]);
  const width = Math.max(0, ...rows.map((r) => (r[0] as string).length));
  return rows.map(([a, b]) => `  ${(a as string).padEnd(width)}  ${b}`);
}

export function commandHelp(c: Command): string {
  const lines = [`Usage: plaudo-yt ${c.usage}`, "", c.summary];
  if (c.description) lines.push("", c.description);
  if (c.stub) lines.push("", "Not implemented yet.");
  if (c.options && Object.keys(c.options).length) lines.push("", "Options:", ...optionLines(c.options));
  lines.push("", "Global options:", ...optionLines(GLOBAL_OPTIONS));
  return lines.join("\n");
}

export function mainHelp(commands: Map<string, Command>, version: string): string {
  const list = [...commands.values()];
  const width = Math.max(...list.map((c) => c.name.length));
  return [
    `plaudo-yt ${version}: analytics for your own YouTube channel, kept on your machine`,
    "",
    "Usage: plaudo-yt <command> [options]",
    "",
    "Commands:",
    ...list.map((c) => `  ${c.name.padEnd(width)}  ${c.summary}${c.stub ? " (not implemented yet)" : ""}`),
    "",
    "Global options:",
    ...optionLines(GLOBAL_OPTIONS),
    "",
    "Run `plaudo-yt <command> --help` for a command's options.",
  ].join("\n");
}
