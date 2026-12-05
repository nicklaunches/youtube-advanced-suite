import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { describe, test } from "node:test";
import {
  createMcpServer,
  INVALID_PARAMS,
  INVALID_REQUEST,
  LEGACY_VERSIONS,
  METHOD_NOT_FOUND,
  MODERN_VERSIONS,
  PARSE_ERROR,
  ToolError,
  UNSUPPORTED_PROTOCOL_VERSION,
} from "../../src/mcp/protocol.ts";
import type { JsonSchema } from "../../src/mcp/schema.ts";
import { validate } from "../../src/mcp/schema.ts";
import { INSTRUCTIONS } from "../../src/mcp/server.ts";
import { MAX_LINE_BYTES, serveStdio } from "../../src/mcp/stdio.ts";
import { analyticsTools } from "../../src/mcp/tools.ts";

const LONG_DASH = String.fromCharCode(0x2014);
const META = "io.modelcontextprotocol/protocolVersion";
const CAPS = "io.modelcontextprotocol/clientCapabilities";
const modernMeta = (version: string = MODERN_VERSIONS[0]) => ({ _meta: { [META]: version, [CAPS]: {} } });

function fakeServer() {
  const logs: string[] = [];
  const server = createMcpServer({
    info: { name: "test-server", version: "1.2.3" },
    instructions: "Test instructions.",
    log: (t) => logs.push(t),
    tools: [
      {
        name: "echo",
        title: "Echo",
        description: "Returns its argument.",
        inputSchema: {
          type: "object",
          properties: { word: { type: "string", minLength: 1, maxLength: 10 }, n: { type: "integer", minimum: 1 } },
          required: ["word"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
        run: (args) => ({ word: args.word }),
      },
      {
        name: "refuse",
        title: "Refuse",
        description: "Always a tool error.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true },
        run: () => {
          throw new ToolError("Nothing here. Call echo instead.");
        },
      },
      {
        name: "crash",
        title: "Crash",
        description: "Throws an unexpected error.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true },
        run: () => {
          throw new Error("SQLITE_CORRUPT at /some/private/path/db.sqlite");
        },
      },
    ],
  });
  let id = 0;
  // biome-ignore lint/suspicious/noExplicitAny: raw JSON-RPC responses
  const req = (method: string, params?: unknown): any =>
    server.handle({ jsonrpc: "2.0", id: ++id, method, ...(params !== undefined ? { params } : {}) });
  return { server, req, logs };
}

describe("legacy lifecycle", () => {
  test("initialize echoes a supported version and answers with capabilities, info and instructions", () => {
    for (const v of LEGACY_VERSIONS) {
      const { req, server } = fakeServer();
      const r = req("initialize", { protocolVersion: v, capabilities: {}, clientInfo: { name: "c", version: "1" } });
      assert.equal(r.result.protocolVersion, v);
      assert.deepEqual(r.result.capabilities, { tools: { listChanged: false } });
      assert.deepEqual(r.result.serverInfo, { name: "test-server", version: "1.2.3" });
      assert.equal(r.result.instructions, "Test instructions.");
      assert.equal(server.negotiatedVersion, v);
    }
  });

  test("an unknown version gets the newest legacy version back, so the client can decide", () => {
    const { req } = fakeServer();
    for (const v of ["1999-01-01", "2030-01-01", MODERN_VERSIONS[0]])
      assert.equal(
        req("initialize", { protocolVersion: v, capabilities: {} }).result.protocolVersion,
        LEGACY_VERSIONS[0],
      );
  });

  test("initialize without a version is invalid params", () => {
    const { req } = fakeServer();
    assert.equal(req("initialize", { capabilities: {} }).error.code, INVALID_PARAMS);
    assert.equal(req("initialize").error.code, INVALID_PARAMS);
  });

  test("tools are refused before initialize, ping is not", () => {
    const { req } = fakeServer();
    const list = req("tools/list");
    assert.equal(list.error.code, INVALID_REQUEST);
    assert.match(list.error.message, /initialize/);
    assert.equal(req("tools/call", { name: "echo", arguments: { word: "a" } }).error.code, INVALID_REQUEST);
    assert.deepEqual(req("ping").result, {});
  });

  test("notifications get no answer, initialized included", () => {
    const { server } = fakeServer();
    assert.equal(server.handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
    assert.equal(server.handle({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } }), null);
    assert.equal(server.handle({ jsonrpc: "2.0", method: "anything/else" }), null);
  });

  test("tools/list and tools/call after initialize", () => {
    const { req } = fakeServer();
    req("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
    const list = req("tools/list");
    assert.deepEqual(
      list.result.tools.map((t: { name: string }) => t.name),
      ["echo", "refuse", "crash"],
    );
    assert.equal(list.result.resultType, undefined, "legacy results carry no resultType");
    const r = req("tools/call", { name: "echo", arguments: { word: "hello" } });
    assert.deepEqual(r.result, { content: [{ type: "text", text: '{"word":"hello"}' }], isError: false });
  });
});

describe("errors", () => {
  test("unknown methods are method-not-found, also after initialize", () => {
    const { req } = fakeServer();
    assert.equal(req("resources/list").error.code, METHOD_NOT_FOUND);
    req("initialize", { protocolVersion: "2025-11-25", capabilities: {} });
    for (const m of ["resources/list", "prompts/list", "completion/complete", "sampling/createMessage", "nope"])
      assert.equal(req(m).error.code, METHOD_NOT_FOUND, m);
  });

  test("malformed lines and messages", () => {
    const { server } = fakeServer();
    const parse = (line: string) => JSON.parse(server.handleLine(line) as string);
    assert.equal(parse("{not json").error.code, PARSE_ERROR);
    assert.equal(parse("{not json").id, null);
    assert.equal(parse("[]").error.code, INVALID_REQUEST);
    assert.equal(parse('[{"jsonrpc":"2.0","id":1,"method":"ping"}]').error.code, INVALID_REQUEST);
    assert.equal(parse('"ping"').error.code, INVALID_REQUEST);
    assert.equal(parse('{"id":1,"method":"ping"}').error.code, INVALID_REQUEST);
    assert.equal(parse('{"jsonrpc":"1.0","id":1,"method":"ping"}').error.code, INVALID_REQUEST);
    assert.equal(parse('{"jsonrpc":"2.0","id":1}').error.code, INVALID_REQUEST);
    assert.equal(parse('{"jsonrpc":"2.0","id":{"a":1},"method":"ping"}').error.code, INVALID_REQUEST);
    assert.equal(parse('{"jsonrpc":"2.0","id":1.5,"method":"ping"}').error.code, INVALID_REQUEST);
    assert.equal(parse('{"jsonrpc":"2.0","id":7,"method":"ping","params":[1]}').error.code, INVALID_PARAMS);
    assert.equal(parse('{"jsonrpc":"2.0","id":7,"method":"ping","params":[1]}').id, 7);
    assert.equal(server.handleLine('{"jsonrpc":"2.0","id":3,"result":{}}'), null, "a stray response is ignored");
  });

  test("bad tool calls: unknown tool and non-object arguments are protocol errors", () => {
    const { req } = fakeServer();
    req("initialize", { protocolVersion: "2025-11-25", capabilities: {} });
    assert.equal(req("tools/call", { name: "nope" }).error.code, INVALID_PARAMS);
    assert.match(req("tools/call", { name: "nope" }).error.message, /Unknown tool: nope/);
    assert.equal(req("tools/call", {}).error.code, INVALID_PARAMS);
    assert.equal(req("tools/call", { name: 5 }).error.code, INVALID_PARAMS);
    assert.equal(req("tools/call", { name: "echo", arguments: [1] }).error.code, INVALID_PARAMS);
    assert.equal(req("tools/call", { name: "echo", arguments: "x" }).error.code, INVALID_PARAMS);
  });

  test("arguments that break the schema are a tool error the model can read", () => {
    const { req } = fakeServer();
    req("initialize", { protocolVersion: "2025-11-25", capabilities: {} });
    const cases: [unknown, RegExp][] = [
      [{}, /arguments.word is required/],
      [{ word: 5 }, /arguments.word must be a string/],
      [{ word: "" }, /at least 1 character/],
      [{ word: "x".repeat(11) }, /at most 10 characters/],
      [{ word: "a", n: 0 }, /at least 1/],
      [{ word: "a", n: 1.5 }, /must be a whole number/],
      [{ word: "a", extra: true }, /extra is not an argument of this tool \(known: word, n\)/],
    ];
    for (const [args, message] of cases) {
      const r = req("tools/call", { name: "echo", arguments: args });
      assert.equal(r.result.isError, true, JSON.stringify(args));
      assert.match(r.result.content[0].text, message);
    }
  });

  test("a ToolError is an isError result; an unexpected error is logged and answered without its details", () => {
    const { req, logs } = fakeServer();
    req("initialize", { protocolVersion: "2025-11-25", capabilities: {} });
    const refused = req("tools/call", { name: "refuse" });
    assert.deepEqual(refused.result, {
      content: [{ type: "text", text: "Nothing here. Call echo instead." }],
      isError: true,
    });
    const crashed = req("tools/call", { name: "crash", arguments: {} });
    assert.equal(crashed.result.isError, true);
    assert.doesNotMatch(crashed.result.content[0].text, /SQLITE|private|path/);
    assert.match(logs.join("\n"), /SQLITE_CORRUPT/);
  });
});

describe("modern (stateless) requests", () => {
  test("server/discover reports versions, capabilities, instructions and server info", () => {
    const { req } = fakeServer();
    const r = req("server/discover", modernMeta());
    assert.equal(r.result.resultType, "complete");
    assert.deepEqual(r.result.supportedVersions, [...MODERN_VERSIONS]);
    assert.deepEqual(r.result.capabilities, { tools: { listChanged: false } });
    assert.equal(r.result.instructions, "Test instructions.");
    assert.equal(typeof r.result.ttlMs, "number");
    assert.equal(r.result.cacheScope, "private");
    assert.deepEqual(r.result._meta["io.modelcontextprotocol/serverInfo"], { name: "test-server", version: "1.2.3" });
  });

  test("no handshake needed: tools/list and tools/call carry the version", () => {
    const { req, server } = fakeServer();
    const list = req("tools/list", modernMeta());
    assert.equal(list.result.resultType, "complete");
    assert.equal(list.result.tools.length, 3);
    assert.equal(list.result.cacheScope, "private");
    const r = req("tools/call", { name: "echo", arguments: { word: "hi" }, ...modernMeta() });
    assert.equal(r.result.resultType, "complete");
    assert.equal(r.result.isError, false);
    assert.equal(server.negotiatedVersion, null);
  });

  test("an unsupported version is error -32022 with the supported list", () => {
    const { req } = fakeServer();
    const r = req("tools/list", modernMeta("2099-01-01"));
    assert.equal(r.error.code, UNSUPPORTED_PROTOCOL_VERSION);
    assert.equal(r.error.data.requested, "2099-01-01");
    assert.ok(r.error.data.supported.includes(MODERN_VERSIONS[0]));
  });

  test("missing client capabilities or a non-string version is invalid params; discover needs the version", () => {
    const { req } = fakeServer();
    assert.equal(req("tools/list", { _meta: { [META]: MODERN_VERSIONS[0] } }).error.code, INVALID_PARAMS);
    assert.equal(req("tools/list", { _meta: { [META]: 5, [CAPS]: {} } }).error.code, INVALID_PARAMS);
    assert.equal(req("server/discover").error.code, INVALID_PARAMS);
    assert.equal(req("ping", modernMeta()).error.code, METHOD_NOT_FOUND, "ping is gone in the modern protocol");
  });
});

describe("stdio transport", () => {
  test("one response line per request, nothing for notifications, ends when the input ends", async () => {
    const { server } = fakeServer();
    const input = new PassThrough();
    let out = "";
    const done = serveStdio(server, { input, output: { write: (s: string) => (out += s) } });
    input.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}\r\n');
    input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n\n   \n');
    input.write(
      '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"echo","arguments":{"word":"a\\nb"}}}\n',
    );
    input.write(`{"x":"${"a".repeat(MAX_LINE_BYTES)}"}\n`);
    input.end();
    await done;
    const lines = out.trimEnd().split("\n");
    assert.equal(lines.length, 3);
    for (const l of lines) JSON.parse(l);
    assert.equal(JSON.parse(lines[1] as string).result.content[0].text, '{"word":"a\\nb"}');
    assert.match(lines[2] as string, /too large/);
  });
});

describe("the plaudo-yt tool list", () => {
  const tools = analyticsTools({
    db: () => {
      throw new Error("not opened in this test");
    },
  });
  const TYPES = new Set(["string", "integer", "number", "boolean", "array", "object"]);
  const KEYWORDS = new Set([
    "type",
    "description",
    "enum",
    "minimum",
    "maximum",
    "minLength",
    "maxLength",
    "pattern",
    "format",
    "items",
    "minItems",
    "maxItems",
    "uniqueItems",
    "properties",
    "required",
    "additionalProperties",
  ]);

  function checkSchema(s: JsonSchema, where: string) {
    for (const k of Object.keys(s)) assert.ok(KEYWORDS.has(k), `${where}: unexpected keyword ${k}`);
    assert.ok(s.type && TYPES.has(s.type), `${where}: type`);
    if (s.pattern) new RegExp(s.pattern, "u");
    if (s.enum) assert.ok(s.enum.length > 0 && s.enum.every((e) => validate({ type: s.type }, e, where) === null));
    if (s.minimum !== undefined && s.maximum !== undefined) assert.ok(s.minimum <= s.maximum, where);
    if (s.items) checkSchema(s.items, `${where}.items`);
  }

  test("names, titles, descriptions and annotations", () => {
    assert.equal(tools.length, 12);
    assert.equal(new Set(tools.map((t) => t.name)).size, tools.length);
    for (const t of tools) {
      assert.match(t.name, /^yt_[a-z]+(?:_[a-z]+)*$/);
      assert.ok(t.title.length > 3);
      assert.ok(t.description.length >= 120, `${t.name}: describe what it returns and when to call it`);
      assert.ok(!t.description.includes(LONG_DASH), "no long dashes");
      assert.deepEqual(t.annotations, {
        title: t.title,
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
    }
  });

  test("every input schema is a closed object of described, bounded properties", () => {
    for (const t of tools) {
      const s = t.inputSchema;
      assert.equal(s.type, "object");
      assert.equal(s.additionalProperties, false, t.name);
      for (const r of s.required ?? []) assert.ok(r in s.properties, `${t.name}: required ${r}`);
      for (const [name, p] of Object.entries(s.properties)) {
        checkSchema(p, `${t.name}.${name}`);
        assert.ok(p.description && p.description.length > 5, `${t.name}.${name}: description`);
        if (p.type === "string")
          assert.ok(p.maxLength !== undefined || p.pattern || p.enum, `${t.name}.${name}: bound`);
        if (p.type === "integer") assert.ok(p.maximum !== undefined, `${t.name}.${name}: maximum`);
        if (p.type === "array") assert.ok(p.maxItems !== undefined, `${t.name}.${name}: maxItems`);
      }
      assert.deepEqual(JSON.parse(JSON.stringify(s)), s, `${t.name}: schema is plain JSON`);
    }
  });

  test("the instructions say read-only, possibly stale, and how to check", () => {
    assert.match(INSTRUCTIONS, /read-only/);
    assert.match(INSTRUCTIONS, /cannot start a capture/);
    assert.match(INSTRUCTIONS, /yt_capture_status/);
    assert.ok(!INSTRUCTIONS.includes(LONG_DASH));
  });
});
