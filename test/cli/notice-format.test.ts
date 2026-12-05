import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { formatNotice } from "../../src/cli/notice-format.ts";
import { termsNotice } from "../../src/core/browser/terms.ts";

const words = (s: string) => s.replace(/[#`]/g, "").split(/\s+/).filter(Boolean);

describe("the notice in a terminal", () => {
  const text = termsNotice().text;

  test("keeps every word, in order, and fits the window", () => {
    const plain = formatNotice(text, { width: 100, color: false, version: "0.0.0" });
    const body = plain.split("\n").slice(4).join("\n").replaceAll("─", "");
    assert.deepEqual(
      words(body).map((w) => w.toLowerCase()),
      words(text).map((w) => w.toLowerCase()),
    );
    for (const line of plain.split("\n")) assert.ok(line.length <= 90, line);
    for (const line of formatNotice(text, { width: 60, color: false, version: "0.0.0" }).split("\n"))
      assert.ok(line.length <= 60, line);
  });

  test("names the maker, and styles only when asked", () => {
    const plain = formatNotice(text, { width: 100, color: false, version: "1.2.3" });
    assert.match(plain, /plaudo-yt 1\.2\.3\n {2}nicklaunches\.com · @nicklaunches/);
    assert.ok(!plain.includes("\x1b["));
    assert.ok(formatNotice(text, { width: 100, color: true, version: "1.2.3" }).includes("\x1b[1m"));
  });
});
