import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { formatCompactCount } from "../../dashboard/lib/format.ts";
import { githubCountText, githubLabel, REPO_URL } from "../../dashboard/lib/github.ts";

describe("the top bar's GitHub link", () => {
  test("counts read like GitHub's: whole below 1,000, then one decimal with k or m", () => {
    assert.equal(formatCompactCount(0), "0");
    assert.equal(formatCompactCount(7), "7");
    assert.equal(formatCompactCount(999), "999");
    assert.equal(formatCompactCount(1000), "1k");
    assert.equal(formatCompactCount(1234), "1.2k");
    assert.equal(formatCompactCount(1250), "1.3k");
    assert.equal(formatCompactCount(12_345), "12.3k");
    assert.equal(formatCompactCount(125_000), "125k");
    assert.equal(formatCompactCount(999_960), "1m");
    assert.equal(formatCompactCount(1_540_000), "1.5m");
  });

  test("with a count the link shows it and its name says it in full", () => {
    assert.equal(githubCountText(1234), "1.2k");
    assert.equal(githubLabel(1234), "Star plaudo-yt on GitHub, 1,234 stars");
    assert.equal(githubLabel(1), "Star plaudo-yt on GitHub, 1 star");
    assert.equal(githubLabel(0), "Star plaudo-yt on GitHub, 0 stars");
  });

  test("without a count it is the mark and the link alone, with no error text", () => {
    for (const stars of [null, undefined]) {
      assert.equal(githubCountText(stars), null);
      assert.equal(githubLabel(stars), "plaudo-yt on GitHub");
    }
    assert.equal(REPO_URL, "https://github.com/nicklaunches/youtube-advanced-suite");
  });
});
