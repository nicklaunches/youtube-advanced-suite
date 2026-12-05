import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { claudeCodeCommand, launchOf, mcpServersJson, NPX_LAUNCH } from "../../dashboard/lib/mcp.ts";
import * as server from "../../src/mcp/launch.ts";

describe("the Connect your AI snippets", () => {
  test("the server's launch command when health has one, else npx", () => {
    assert.deepEqual(launchOf(null), { launch: NPX_LAUNCH, known: false });
    assert.deepEqual(launchOf({ mcp: null }), { launch: NPX_LAUNCH, known: false });
    assert.deepEqual(launchOf({}), { launch: NPX_LAUNCH, known: false });
    const mcp = { command: "plaudo-yt", args: ["mcp"] };
    assert.deepEqual(launchOf({ mcp }), { launch: mcp, known: true });
  });

  test("the same text as `plaudo-yt mcp --print-config`", () => {
    for (const launch of [
      NPX_LAUNCH,
      { command: "plaudo-yt", args: ["mcp", "--home", "/data/my yt"] },
      { command: "/opt/node/bin/node", args: ["/opt/lib/plaudo-yt/dist/cli/index.js", "mcp"] },
    ]) {
      const full = { ...launch, form: "path" as const };
      assert.equal(claudeCodeCommand(launch), server.printConfig("claude-code", full).snippet);
      assert.equal(mcpServersJson(launch), server.printConfig("generic", full).snippet);
    }
  });
});
