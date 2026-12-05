import { join } from "node:path";
import { CLIENTS, type Client, fallbackLaunch, mcpLaunch, printConfig } from "../../mcp/launch.ts";
import { createAnalyticsServer, readOnlyDatabase } from "../../mcp/server.ts";
import { serveStdio } from "../../mcp/stdio.ts";
import { CliError, type CommandContext, DB_FILE, ExitCode, resolveHome } from "../context.ts";
import { defineCommand } from "../registry.ts";
import { toolVersion } from "../version.ts";

/** The `--home` and `--db` a client must pass to open the same database this process would. */
export function launchFolders(ctx: Pick<CommandContext, "home" | "dbPath" | "env">) {
  const { PLAUDO_HOME: _, ...rest } = ctx.env;
  const home = ctx.home !== resolveHome(undefined, rest) ? ctx.home : null;
  const db = ctx.dbPath !== join(ctx.home, DB_FILE) ? ctx.dbPath : null;
  return { home, db };
}

export default defineCommand({
  name: "mcp",
  summary: "Let an AI assistant read the captured data: a read-only MCP server over stdio",
  usage: "mcp [--print-config [generic|claude-code|claude-desktop|cursor|vscode]]",
  description:
    "Your MCP client (Claude Code, Claude Desktop, Cursor, VS Code and others) starts this command itself and talks to it over standard input and output; you do not run it by hand. Its tools only read the local database: they never capture, sign in, reach YouTube or write anything, and it opens no network port. What a tool returns is sent by your client to its model provider. --print-config prints the snippet that registers it with a client, using the command this install can be started with. See docs/mcp.md.",
  options: {
    "print-config": { type: "boolean", description: "Print a client configuration snippet instead of serving" },
  },
  async run(ctx) {
    const folders = launchFolders(ctx);
    if (ctx.options["print-config"] === true) {
      const client = (ctx.args[0] ?? "generic") as Client;
      if (!CLIENTS.includes(client))
        throw new CliError(`unknown client: ${client} (one of ${CLIENTS.join(", ")})`, ExitCode.usage);
      const launch =
        mcpLaunch({ entry: process.argv[1], execPath: process.execPath, env: ctx.env, ...folders }) ??
        fallbackLaunch(folders);
      const { snippet, hint } = printConfig(client, launch);
      ctx.stdout.write(`${snippet}\n`);
      ctx.out.error(hint);
      return ExitCode.ok;
    }
    if (ctx.args.length) throw new CliError(`mcp takes no arguments without --print-config`, ExitCode.usage);
    const log = (text: string) => ctx.out.error(`plaudo-yt mcp: ${text}`);
    const database = readOnlyDatabase(ctx.dbPath, log);
    const server = createAnalyticsServer({ db: () => database.get(), version: toolVersion(), log });
    ctx.out.debug("plaudo-yt mcp: serving on stdio, read-only");
    try {
      await serveStdio(server, { input: ctx.stdin, output: ctx.stdout });
    } finally {
      database.close();
    }
    return ExitCode.ok;
  },
});
