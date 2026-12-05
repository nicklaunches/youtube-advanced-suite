import type { Health } from "./api.ts";

/** How an MCP client starts `plaudo-yt mcp`. */
export interface McpLaunch {
  command: string;
  args: string[];
}

export const NPX_LAUNCH: McpLaunch = { command: "npx", args: ["-y", "plaudo-yt", "mcp"] };
export const GLOBAL_LAUNCH: McpLaunch = { command: "plaudo-yt", args: ["mcp"] };

/** The command the server reported for this install, else `npx -y plaudo-yt mcp`, which works anywhere Node runs. */
export function launchOf(health: Pick<Health, "mcp"> | null): { launch: McpLaunch; known: boolean } {
  const m = health?.mcp;
  return m && typeof m.command === "string" && Array.isArray(m.args)
    ? { launch: { command: m.command, args: m.args }, known: true }
    : { launch: NPX_LAUNCH, known: false };
}

const shellQuote = (s: string) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

export function claudeCodeCommand(launch: McpLaunch, name = "plaudo-yt"): string {
  return ["claude", "mcp", "add", "--scope", "user", name, "--", launch.command, ...launch.args]
    .map(shellQuote)
    .join(" ");
}

export function mcpServersJson(launch: McpLaunch, name = "plaudo-yt"): string {
  return JSON.stringify({ mcpServers: { [name]: { command: launch.command, args: launch.args } } }, null, 2);
}
