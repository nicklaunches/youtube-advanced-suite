import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { toCsv, toCsvTable } from "../../dashboard/lib/csv.ts";

describe("dashboard CSV", () => {
  test("plain cells are joined with commas and rows with CRLF", () => {
    assert.equal(
      toCsv(
        ["Day", "Views"],
        [
          ["2026-11-01", 12],
          ["2026-11-02", 0],
        ],
      ),
      "Day,Views\r\n2026-11-01,12\r\n2026-11-02,0",
    );
  });

  test("null and undefined are empty cells", () => {
    assert.equal(toCsv(["a", "b", "c"], [[null, undefined, 0]]), "a,b,c\r\n,,0");
  });

  test("commas, quotes and line breaks are quoted, quotes doubled", () => {
    assert.equal(toCsv(["t"], [["a, b"]]), 't\r\n"a, b"');
    assert.equal(toCsv(["t"], [['say "hi"']]), 't\r\n"say ""hi"""');
    assert.equal(toCsv(["t"], [["two\nlines"]]), 't\r\n"two\nlines"');
    assert.equal(toCsv(["t"], [["cr\rhere"]]), 't\r\n"cr\rhere"');
  });

  test("text that a spreadsheet would run as a formula is prefixed with a quote", () => {
    for (const s of ["=1+1", "+1", "-1", "@SUM(A1)", "\tx"]) assert.equal(toCsv(["t"], [[s]]), `t\r\n'${s}`);
    assert.equal(toCsv(["t"], [["\rx"]]), 't\r\n"\'\rx"');
    assert.equal(toCsv(["t"], [["=a,b"]]), 't\r\n"\'=a,b"');
  });

  test("negative numbers stay numbers", () => {
    assert.equal(toCsv(["n"], [[-5]]), "n\r\n-5");
    assert.equal(toCsv(["n"], [[-0.25]]), "n\r\n-0.25");
  });

  test("header cells are escaped like the body", () => {
    assert.equal(toCsv(["Views, total", "=x"], []), '"Views, total",\'=x');
  });

  test("array rows take the columns as header labels", () => {
    assert.deepEqual(toCsvTable([["Mon", 1]], ["Day", "Level"]), { header: ["Day", "Level"], body: [["Mon", 1]] });
  });

  test("object rows follow the columns, plain keys or key and label", () => {
    const rows = [
      { day: "Mon", level: 1, extra: "x" },
      { day: "Tue", level: null, extra: "y" },
    ];
    assert.deepEqual(toCsvTable(rows, ["day", { key: "level", label: "Level" }]), {
      header: ["day", "Level"],
      body: [
        ["Mon", 1],
        ["Tue", null],
      ],
    });
  });

  test("object rows without columns use the first row's keys", () => {
    assert.deepEqual(toCsvTable([{ a: 1, b: 2 }]), { header: ["a", "b"], body: [[1, 2]] });
  });

  test("no rows give an empty body, with the header when columns are given", () => {
    assert.deepEqual(toCsvTable([], ["Day"]), { header: ["Day"], body: [] });
    assert.deepEqual(toCsvTable([]), { header: [], body: [] });
  });
});
