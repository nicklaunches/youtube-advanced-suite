import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { CREATOR_CHANNELS_PATH } from "../../src/core/avatar.ts";
import { runCapture } from "../../src/core/capture/engine.ts";
import { COMMENTS_PATH } from "../../src/core/comments/request.ts";
import { BROWSE_PATH, JOIN_PATH } from "../../src/core/query/transport.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { memDb } from "../support/helpers.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKIP = new Set(["node_modules", "out", ".next", "dist"]);

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

/** Studio's comment write actions, by the names its web client uses. None may appear in the code. */
const WRITE_ACTIONS =
  /perform_comment_action|create_comment|update_comment|delete_comment|comment_reply|moderate_comment|setCommentModeration|performCommentAction/i;

describe("comments are read-only", () => {
  test("the only comment endpoint the code names is get_comments", () => {
    const files = [...sources(join(ROOT, "src")), ...sources(join(ROOT, "dashboard"))];
    assert.ok(files.length > 50);
    const seen = new Set<string>();
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/youtubei\/v1\/comment[A-Za-z_/]*/g)) seen.add(m[0]);
      assert.doesNotMatch(text, WRITE_ACTIONS, relative(ROOT, f));
    }
    assert.deepEqual([...seen], [COMMENTS_PATH.slice(1)]);
  });

  test("a full capture requests no path beyond the analytics reads and get_comments", async () => {
    const studio = new FakeStudio({ videoCount: 4, days: 40 });
    const transport = FakeTransport.fromStudio(studio);
    const r = await runCapture({
      db: memDb(),
      transport,
      channelId: studio.channelId,
      toolVersion: "test",
      delayMs: 0,
      jitterMs: 0,
      sleep: async () => {},
      now: () => new Date("2026-11-30T12:00:00Z"),
      request: { preset: "full", maxBackfillDays: 90 },
    });
    assert.equal(r.status, "done");
    const paths = new Set(transport.calls.map((c) => c.path));
    assert.ok(paths.has(COMMENTS_PATH));
    for (const p of paths) assert.ok([JOIN_PATH, BROWSE_PATH, CREATOR_CHANNELS_PATH, COMMENTS_PATH].includes(p), p);
  });
});
