import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isFakeId } from "../src/testing/fake-ids.ts";
import { FIXTURES_DIR } from "./support/helpers.ts";

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));

const TOKEN = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{11}(?![A-Za-z0-9_-])/g;
/** Real ids are random: a digit, a dash or an underscore, or several capitals and lower-case letters. */
const idLike = (t: string) =>
  !/^[A-Z0-9_]+$/.test(t) &&
  !/^[a-z0-9_]+$/.test(t) &&
  !/^\d+$/.test(t) &&
  (/[0-9_-]/.test(t)
    ? /[A-Za-z]/.test(t)
    : (t.match(/[A-Z]/g)?.length ?? 0) >= 2 && (t.match(/[a-z]/g)?.length ?? 0) >= 2);
/** Schema keys such as `webPageType` pass the shape test; random ids almost never come out as clean camelCase. */
const camelCase = (t: string) => /^[a-z]+(?:[A-Z][a-z]+)+$/.test(t);

const FORBIDDEN: [string, RegExp][] = [
  ["channel id", /UC[A-Za-z0-9_-]{22}/g],
  ["playlist id", /\b(PL|UU|OL)[A-Za-z0-9_-]{16,}/g],
  ["Google image host", /(ytimg|ggpht|googleusercontent)\.com/g],
  ["watch link", /youtube\.com\/(watch|shorts|channel|@)/g],
  ["email address", /[\w.+-]+@[\w-]+\.[a-z]{2,}/gi],
  ["tracking key", /"(trackingParams|clickTrackingParams|responseContext|visitorData|loggingDirectives)"/g],
  ["local path", /\/(Users|home)\/[^"/]+\//g],
  ["comment payload", /"(commentRenderer|commentThreadRenderer|commentViewModel|commentEntityPayload)"/g],
];

for (const file of files(FIXTURES_DIR)) {
  const name = file.slice(FIXTURES_DIR.length);
  test(`fixture ${name} holds no real-looking ids or personal data`, () => {
    const text = readFileSync(file, "utf8");
    const suspicious = [...new Set(text.match(TOKEN) ?? [])].filter((t) => idLike(t) && !isFakeId(t) && !camelCase(t));
    assert.deepEqual(suspicious, [], "11-character tokens that look like video ids but are not on the fake list");
    for (const [what, re] of FORBIDDEN) {
      const hits = [...new Set(text.match(re) ?? [])].filter((h) => !(what === "channel id" && isFakeId(h)));
      assert.deepEqual(hits, [], `${what} found`);
    }
  });
}

test("the check catches a real-looking id", () => {
  const sample = JSON.stringify({ videoId: "aB3dE_6hI9k", channelId: "UCaB3dE_6hI9kL2mN4pQ6rS8" });
  const ids = (sample.match(TOKEN) ?? []).filter((t) => idLike(t) && !isFakeId(t));
  assert.deepEqual(ids, ["aB3dE_6hI9k"]);
  assert.ok(FORBIDDEN[0]?.[1].test(sample));
});
