import { type ObjectSchema, validate } from "./schema.ts";

/**
 * A Model Context Protocol server core over JSON-RPC 2.0 messages, without any I/O: `handle` takes one parsed message
 * and returns the response to send, or null for a notification. It serves both eras of the protocol:
 *
 * - modern (2026-07-28): every request names its version in `params._meta`, there is no handshake, and
 *   `server/discover` reports the versions, capabilities and instructions;
 * - legacy (2025-11-25 and earlier): `initialize` negotiates the version once for the process, then
 *   `notifications/initialized`, `ping`, `tools/list` and `tools/call`.
 *
 * Only the tools feature is offered. Tool calls are synchronous, so `notifications/cancelled` has nothing to stop.
 */

export const MODERN_VERSIONS = ["2026-07-28"] as const;
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const SUPPORTED_VERSIONS: readonly string[] = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;
export const UNSUPPORTED_PROTOCOL_VERSION = -32022;

const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const META_SERVER_INFO = "io.modelcontextprotocol/serverInfo";

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: ObjectSchema;
  annotations: ToolAnnotations;
  /** Returns the result as a JSON value; throws `ToolError` for an answer the model should read as an error. */
  run(args: Record<string, unknown>): unknown;
}

/** A failure the model can act on (an unknown id, a period without data): returned as an `isError` tool result. */
export class ToolError extends Error {
  override name = "ToolError";
}

export interface ServerInfo {
  name: string;
  title?: string;
  version: string;
}

export interface McpServerOptions {
  info: ServerInfo;
  instructions: string;
  tools: readonly ToolDefinition[];
  /** Diagnostics for stderr; never sent to the client. */
  log?: (text: string) => void;
}

type Id = string | number;
type JsonObject = Record<string, unknown>;

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: Id | null;
  result?: JsonObject;
  error?: { code: number; message: string; data?: unknown };
}

const isObject = (v: unknown): v is JsonObject => typeof v === "object" && v !== null && !Array.isArray(v);
const validId = (v: unknown): v is Id =>
  typeof v === "string" || (typeof v === "number" && Number.isInteger(v) && Number.isFinite(v));

const ok = (id: Id, result: JsonObject): JsonRpcResponse => ({ jsonrpc: "2.0", id, result });
export const rpcError = (id: Id | null, code: number, message: string, data?: unknown): JsonRpcResponse => ({
  jsonrpc: "2.0",
  id,
  error: { code, message, ...(data !== undefined ? { data } : {}) },
});

export interface McpServer {
  /** The response to one parsed JSON-RPC message, or null when none is due (notifications, stray responses). */
  handle(message: unknown): JsonRpcResponse | null;
  /** The response to one line of the stdio transport, serialized, or null. */
  handleLine(line: string): string | null;
  /** The legacy version agreed by `initialize`, or null before it. */
  readonly negotiatedVersion: string | null;
}

export function createMcpServer(options: McpServerOptions): McpServer {
  const tools = new Map(options.tools.map((t) => [t.name, t]));
  const log = options.log ?? (() => {});
  let negotiated: string | null = null;

  const capabilities = { tools: { listChanged: false } };

  const toolList = () =>
    options.tools.map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: t.annotations,
    }));

  const callTool = (id: Id, params: JsonObject): JsonRpcResponse => {
    if (typeof params.name !== "string") return rpcError(id, INVALID_PARAMS, "tools/call needs params.name");
    const tool = tools.get(params.name);
    if (!tool) return rpcError(id, INVALID_PARAMS, `Unknown tool: ${params.name}`);
    if (params.arguments !== undefined && !isObject(params.arguments))
      return rpcError(id, INVALID_PARAMS, "params.arguments must be an object");
    const args = (params.arguments ?? {}) as JsonObject;
    const problem = validate(tool.inputSchema, args);
    if (problem) return ok(id, toolResult(`Invalid arguments: ${problem}.`, true));
    try {
      return ok(id, toolResult(JSON.stringify(tool.run(args)), false));
    } catch (e) {
      if (e instanceof ToolError) return ok(id, toolResult(e.message, true));
      log(`tool ${tool.name} failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      return ok(
        id,
        toolResult("Reading the local database failed. Run `plaudo-yt doctor` in a terminal to check it.", true),
      );
    }
  };

  const modern = (id: Id, method: string, params: JsonObject, meta: JsonObject): JsonRpcResponse => {
    const version = meta[META_VERSION];
    if (typeof version !== "string") return rpcError(id, INVALID_PARAMS, `_meta["${META_VERSION}"] must be a string`);
    if (!(MODERN_VERSIONS as readonly string[]).includes(version))
      return rpcError(id, UNSUPPORTED_PROTOCOL_VERSION, "Unsupported protocol version", {
        supported: SUPPORTED_VERSIONS,
        requested: version,
      });
    if (!isObject(meta[META_CAPABILITIES]))
      return rpcError(id, INVALID_PARAMS, `_meta["${META_CAPABILITIES}"] must be an object`);
    const complete = (result: JsonObject): JsonRpcResponse =>
      ok(id, { resultType: "complete", ...result, _meta: { [META_SERVER_INFO]: options.info } });
    switch (method) {
      case "server/discover":
        return complete({
          supportedVersions: [...MODERN_VERSIONS],
          capabilities,
          instructions: options.instructions,
          ttlMs: 3_600_000,
          cacheScope: "private",
        });
      case "tools/list":
        return complete({ tools: toolList(), ttlMs: 3_600_000, cacheScope: "private" });
      case "tools/call": {
        const r = callTool(id, params);
        return r.result ? complete(r.result) : r;
      }
      default:
        return rpcError(id, METHOD_NOT_FOUND, `Method not found: ${method}`);
    }
  };

  const legacy = (id: Id, method: string, params: JsonObject): JsonRpcResponse => {
    if (method === "initialize") {
      const requested = params.protocolVersion;
      if (typeof requested !== "string") return rpcError(id, INVALID_PARAMS, "initialize needs params.protocolVersion");
      negotiated = (LEGACY_VERSIONS as readonly string[]).includes(requested) ? requested : LEGACY_VERSIONS[0];
      return ok(id, {
        protocolVersion: negotiated,
        capabilities,
        serverInfo: options.info,
        instructions: options.instructions,
      });
    }
    if (method === "ping") return ok(id, {});
    if (method === "server/discover")
      return rpcError(id, INVALID_PARAMS, `server/discover needs _meta["${META_VERSION}"]`);
    if (method !== "tools/list" && method !== "tools/call")
      return rpcError(id, METHOD_NOT_FOUND, `Method not found: ${method}`);
    if (!negotiated)
      return rpcError(
        id,
        INVALID_REQUEST,
        `Not initialized: send initialize first, or name the protocol version in _meta["${META_VERSION}"]`,
      );
    return method === "tools/list" ? ok(id, { tools: toolList() }) : callTool(id, params);
  };

  const handle = (message: unknown): JsonRpcResponse | null => {
    if (Array.isArray(message)) return rpcError(null, INVALID_REQUEST, "Batches are not supported");
    if (!isObject(message)) return rpcError(null, INVALID_REQUEST, "A message must be a JSON-RPC 2.0 object");
    const hasId = "id" in message;
    const id = hasId && validId(message.id) ? message.id : null;
    if (message.jsonrpc !== "2.0") return rpcError(id, INVALID_REQUEST, 'jsonrpc must be "2.0"');
    if (typeof message.method !== "string") {
      if (hasId && ("result" in message || "error" in message)) return null;
      return rpcError(id, INVALID_REQUEST, "A request needs a method");
    }
    const method = message.method;
    if (!hasId) {
      if (method === "notifications/initialized" && !negotiated) log("notifications/initialized before initialize");
      return null;
    }
    if (id === null) return rpcError(null, INVALID_REQUEST, "id must be a string or a whole number");
    if (message.params !== undefined && !isObject(message.params))
      return rpcError(id, INVALID_PARAMS, "params must be an object");
    const params = (message.params ?? {}) as JsonObject;
    const meta = params._meta;
    if (method !== "initialize" && isObject(meta) && META_VERSION in meta) return modern(id, method, params, meta);
    return legacy(id, method, params);
  };

  return {
    handle,
    handleLine(line: string): string | null {
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        return JSON.stringify(rpcError(null, PARSE_ERROR, "Parse error: each line must be one JSON-RPC message"));
      }
      let response: JsonRpcResponse | null;
      try {
        response = handle(message);
      } catch (e) {
        log(`internal error: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
        const id = isObject(message) && validId(message.id) ? message.id : null;
        response = rpcError(id, INTERNAL_ERROR, "Internal error");
      }
      return response ? JSON.stringify(response) : null;
    },
    get negotiatedVersion() {
      return negotiated;
    },
  };
}

function toolResult(text: string, isError: boolean): JsonObject {
  return { content: [{ type: "text", text }], isError };
}
