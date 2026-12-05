import { createInterface } from "node:readline";
import { type McpServer, PARSE_ERROR, rpcError } from "./protocol.ts";

/** Lines longer than this are answered with a parse error and not parsed. */
export const MAX_LINE_BYTES = 1_048_576;

export interface StdioOptions {
  input: NodeJS.ReadableStream;
  /** Receives protocol messages only, one per line. */
  output: { write(text: string): unknown };
}

/**
 * The stdio transport: newline-delimited JSON-RPC messages in, one response line out per request. Resolves when the
 * input ends, which is how a client shuts the server down.
 */
export function serveStdio(server: McpServer, options: StdioOptions): Promise<void> {
  const lines = createInterface({ input: options.input, crlfDelay: Number.POSITIVE_INFINITY, terminal: false });
  lines.on("line", (raw) => {
    const line = raw.trim();
    if (!line) return;
    const reply =
      Buffer.byteLength(line) > MAX_LINE_BYTES
        ? JSON.stringify(rpcError(null, PARSE_ERROR, "Message too large"))
        : server.handleLine(line);
    if (reply !== null) options.output.write(`${reply}\n`);
  });
  return new Promise((resolve) => lines.once("close", () => resolve()));
}
