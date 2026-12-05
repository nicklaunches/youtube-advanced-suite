import { existsSync, realpathSync } from "node:fs";
import { delimiter, join, resolve, sep } from "node:path";

/** How an MCP client starts `plaudo-yt mcp`: a command and its arguments. */
export interface McpLaunch {
  command: string;
  args: string[];
  /** `global` when `plaudo-yt` on the PATH is this install, `npx` when this runs from npx's cache, else `path`. */
  form: "global" | "npx" | "path";
}

export interface LaunchInput {
  /** The script Node is running (`process.argv[1]`). */
  entry: string | undefined;
  /** The Node binary (`process.execPath`). */
  execPath: string;
  env: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** The data folder when it is not the default one, so the client opens the same database. */
  home?: string | null;
  /** The database file when `--db` named one. */
  db?: string | null;
}

const real = (p: string): string | null => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

const CLI_ENTRY = /[\\/]cli[\\/]index\.(?:js|ts)$/;

/** True when an executable `plaudo-yt` on the PATH starts this very CLI entry. */
function onPath(entry: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  const dirs = (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    if (platform === "win32") {
      if (!existsSync(join(dir, "plaudo-yt.cmd"))) continue;
      if (real(join(dir, "node_modules", "plaudo-yt", "dist", "cli", "index.js")) === entry) return true;
    } else if (real(join(dir, "plaudo-yt")) === entry) return true;
  }
  return false;
}

/**
 * The command a client should run, or null when this process is not the plaudo-yt CLI (an embedding program). Never
 * reads anything but the PATH folders and the entry's own path.
 */
export function mcpLaunch(input: LaunchInput): McpLaunch | null {
  if (!input.entry || !CLI_ENTRY.test(input.entry)) return null;
  const entry = real(input.entry);
  if (!entry) return null;
  const platform = input.platform ?? process.platform;
  const extra = folderArgs(input);
  if (onPath(entry, input.env, platform)) return { command: "plaudo-yt", args: ["mcp", ...extra], form: "global" };
  if (entry.includes(`${sep}_npx${sep}`))
    return { command: "npx", args: ["-y", "plaudo-yt", "mcp", ...extra], form: "npx" };
  return { command: input.execPath, args: [entry, "mcp", ...extra], form: "path" };
}

const folderArgs = (f: { home?: string | null; db?: string | null }) => [
  ...(f.home ? ["--home", resolve(f.home)] : []),
  ...(f.db ? ["--db", resolve(f.db)] : []),
];

export const FALLBACK_LAUNCH: McpLaunch = { command: "npx", args: ["-y", "plaudo-yt", "mcp"], form: "npx" };

/** `npx -y plaudo-yt mcp`, for when this process cannot tell how it was started. */
export const fallbackLaunch = (folders: { home?: string | null; db?: string | null } = {}): McpLaunch => ({
  ...FALLBACK_LAUNCH,
  args: [...FALLBACK_LAUNCH.args, ...folderArgs(folders)],
});

export const CLIENTS = ["generic", "claude-code", "claude-desktop", "cursor", "vscode"] as const;
export type Client = (typeof CLIENTS)[number];

const shellQuote = (s: string) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

export function claudeCodeCommand(launch: McpLaunch, name = "plaudo-yt"): string {
  return ["claude", "mcp", "add", "--scope", "user", name, "--", launch.command, ...launch.args]
    .map(shellQuote)
    .join(" ");
}

export function mcpServersJson(launch: McpLaunch, options: { type?: boolean; name?: string } = {}): string {
  const server = { ...(options.type ? { type: "stdio" } : {}), command: launch.command, args: launch.args };
  return JSON.stringify({ mcpServers: { [options.name ?? "plaudo-yt"]: server } }, null, 2);
}

/**
 * What `plaudo-yt mcp --print-config [client]` prints: the snippet itself (stdout, nothing else, so it can be piped)
 * and a hint on where it goes (stderr).
 */
export function printConfig(client: Client, launch: McpLaunch): { snippet: string; hint: string } {
  switch (client) {
    case "claude-code":
      return {
        snippet: claudeCodeCommand(launch),
        hint: "Run this once in a terminal; Claude Code then starts the server itself.",
      };
    case "claude-desktop":
      return {
        snippet: mcpServersJson(launch),
        hint: "Merge into claude_desktop_config.json (Settings, Developer, Edit Config), then restart Claude Desktop.",
      };
    case "cursor":
      return {
        snippet: mcpServersJson(launch),
        hint: "Merge into ~/.cursor/mcp.json, or .cursor/mcp.json in a project.",
      };
    case "vscode":
      return { snippet: mcpServersJson(launch, { type: true }), hint: "Merge into .mcp.json at the workspace root." };
    default:
      return {
        snippet: mcpServersJson(launch),
        hint: "Merge this mcpServers entry into your MCP client's configuration file.",
      };
  }
}
