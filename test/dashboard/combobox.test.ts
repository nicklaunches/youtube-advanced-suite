import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  filterOptions,
  highlightParts,
  initialActiveIndex,
  nextActiveIndex,
  scrollTopFor,
} from "../../dashboard/lib/combobox.ts";

const options = [
  { value: "a", label: "Views" },
  { value: "b", label: "Watch time" },
  { value: "c", label: "Unique viewers" },
  { value: "d", label: "Average view duration" },
];

describe("dashboard combobox filter", () => {
  test("a blank query keeps every option in order, as a copy", () => {
    assert.deepEqual(filterOptions(options, ""), options);
    assert.deepEqual(filterOptions(options, "   "), options);
    assert.notEqual(filterOptions(options, ""), options);
  });

  test("matches a substring of the label, case-insensitive, in the original order", () => {
    assert.deepEqual(
      filterOptions(options, "VIEW").map((o) => o.value),
      ["a", "c", "d"],
    );
    assert.deepEqual(
      filterOptions(options, " time ").map((o) => o.value),
      ["b"],
    );
    assert.deepEqual(filterOptions(options, "subscribers"), []);
  });

  test("looks at the label only, not the value", () => {
    assert.deepEqual(filterOptions(options, "d"), [{ value: "d", label: "Average view duration" }]);
  });
});

describe("dashboard combobox highlight", () => {
  test("no query or no match gives the whole label unmarked", () => {
    assert.deepEqual(highlightParts("Watch time", ""), [{ text: "Watch time", match: false }]);
    assert.deepEqual(highlightParts("Watch time", "  "), [{ text: "Watch time", match: false }]);
    assert.deepEqual(highlightParts("Watch time", "likes"), [{ text: "Watch time", match: false }]);
  });

  test("marks the first match at the start, middle and end, in the label's own case", () => {
    assert.deepEqual(highlightParts("Views", "vi"), [
      { text: "Vi", match: true },
      { text: "ews", match: false },
    ]);
    assert.deepEqual(highlightParts("Unique viewers", "VIEW"), [
      { text: "Unique ", match: false },
      { text: "view", match: true },
      { text: "ers", match: false },
    ]);
    assert.deepEqual(highlightParts("Watch time", "time"), [
      { text: "Watch ", match: false },
      { text: "time", match: true },
    ]);
    assert.deepEqual(highlightParts("Average view duration view", "view"), [
      { text: "Average ", match: false },
      { text: "view", match: true },
      { text: " duration view", match: false },
    ]);
  });

  test("a query equal to the label marks all of it", () => {
    assert.deepEqual(highlightParts("CTR", " ctr "), [{ text: "CTR", match: true }]);
  });

  test("joined parts always give the label back", () => {
    for (const q of ["", "a", "ra", "duration", "x", "AVERAGE VIEW DURATION"])
      assert.equal(
        highlightParts("Average view duration", q)
          .map((p) => p.text)
          .join(""),
        "Average view duration",
        q,
      );
  });

  test("a label whose lower case changes length is left unmarked", () => {
    assert.deepEqual(highlightParts("İstanbul views", "views"), [{ text: "İstanbul views", match: false }]);
  });
});

describe("dashboard combobox navigation", () => {
  test("arrows move one row and stop at the ends", () => {
    assert.equal(nextActiveIndex(0, "ArrowDown", 4), 1);
    assert.equal(nextActiveIndex(3, "ArrowDown", 4), 3);
    assert.equal(nextActiveIndex(2, "ArrowUp", 4), 1);
    assert.equal(nextActiveIndex(0, "ArrowUp", 4), 0);
  });

  test("Home and End jump to the first and last row", () => {
    assert.equal(nextActiveIndex(2, "Home", 4), 0);
    assert.equal(nextActiveIndex(0, "End", 4), 3);
  });

  test("an index left over from a longer list comes back inside", () => {
    assert.equal(nextActiveIndex(9, "ArrowDown", 4), 3);
    assert.equal(nextActiveIndex(9, "ArrowUp", 4), 3);
    assert.equal(nextActiveIndex(-1, "ArrowDown", 4), 0);
    assert.equal(nextActiveIndex(-1, "ArrowUp", 4), 0);
  });

  test("an empty list has no active row", () => {
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) assert.equal(nextActiveIndex(0, key, 0), -1, key);
  });

  test("other keys are not navigation", () => {
    for (const key of ["Enter", "Escape", "a", "Tab", "PageDown"]) assert.equal(nextActiveIndex(1, key, 4), null, key);
  });

  test("opening starts on the current value, or the first row", () => {
    assert.equal(initialActiveIndex(options, "c"), 2);
    assert.equal(initialActiveIndex(options, "z"), 0);
    assert.equal(initialActiveIndex(options, null), 0);
    assert.equal(initialActiveIndex([], "a"), -1);
  });
});

describe("dashboard combobox scrolling", () => {
  test("a row already in view keeps the scroll position", () => {
    assert.equal(scrollTopFor(40, 36, 0, 240), 0);
    assert.equal(scrollTopFor(204, 36, 0, 240), 0);
  });

  test("a row above the view scrolls up to its top edge", () => {
    assert.equal(scrollTopFor(36, 36, 100, 240), 36);
  });

  test("a row below the view scrolls down to its bottom edge", () => {
    assert.equal(scrollTopFor(300, 36, 0, 240), 96);
    assert.equal(scrollTopFor(220, 36, 0, 240), 16);
  });
});
