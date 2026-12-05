import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { chipLayout, moreValue } from "../../dashboard/lib/chip-picker.ts";

const letters = (n: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + i));

describe("dashboard chip picker layout", () => {
  test("fewer than two options give no control", () => {
    assert.deepEqual(chipLayout([]), { chips: [], more: false });
    assert.deepEqual(chipLayout(["a"]), { chips: [], more: false });
    assert.deepEqual(chipLayout(["a"], ["a"], 0), { chips: [], more: false });
  });

  test("up to five options are all chips, in order, with no More", () => {
    assert.deepEqual(chipLayout(letters(2)), { chips: ["a", "b"], more: false });
    assert.deepEqual(chipLayout(letters(5)), { chips: letters(5), more: false });
    assert.deepEqual(chipLayout(letters(5), ["e"]), { chips: letters(5), more: false });
  });

  test("past five options the first four are chips and the rest are behind More", () => {
    assert.deepEqual(chipLayout(letters(6)), { chips: ["a", "b", "c", "d"], more: true });
    assert.deepEqual(chipLayout(letters(12)), { chips: ["a", "b", "c", "d"], more: true });
  });

  test("pinned values are the chips in the pinned order, skipping missing and repeated ones", () => {
    assert.deepEqual(chipLayout(letters(6), ["f", "a", "z", "a"]), { chips: ["f", "a"], more: true });
    assert.deepEqual(chipLayout(letters(6), []), { chips: [], more: true });
  });

  test("with showAllUpTo 0 only pinned values are chips, and More only when some option is not pinned", () => {
    const common = ["views", "watch", "impressions", "ctr"];
    assert.deepEqual(chipLayout(["views", "watch"], common, 0), { chips: ["views", "watch"], more: false });
    assert.deepEqual(chipLayout(["ctr", "views", "subs"], common, 0), { chips: ["views", "ctr"], more: true });
    assert.deepEqual(chipLayout(["subs", "likes"], common, 0), { chips: [], more: true });
    assert.deepEqual(chipLayout([...common, "subs"], common, 0), { chips: common, more: true });
  });
});

describe("dashboard chip picker More value", () => {
  const values = letters(6);
  const layout = chipLayout(values);

  test("is the current value when it is an option behind More", () => {
    assert.equal(moreValue(layout, values, "f"), "f");
  });

  test("is null for a chip, an unknown value, no value or no More chip", () => {
    assert.equal(moreValue(layout, values, "a"), null);
    assert.equal(moreValue(layout, values, "z"), null);
    assert.equal(moreValue(layout, values, null), null);
    assert.equal(moreValue(layout, values, undefined), null);
    assert.equal(moreValue(chipLayout(letters(3)), letters(3), "c"), null);
  });
});
