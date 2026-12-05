import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { checkTheme, contrast, formatRows, TOKENS_FILE } from "../../scripts/check-theme-contrast.ts";

describe("Vellum theme contrast", () => {
  test("every checked pair, chart slot and heat step passes in light and dark", () => {
    const rows = checkTheme();
    assert.ok(rows.length > 150, `only ${rows.length} checks ran`);
    for (const mode of ["light", "dark"]) assert.ok(rows.some((r) => r.mode === mode));
    const failed = rows.filter((r) => !r.pass);
    assert.equal(failed.length, 0, `\n${formatRows(failed)}`);
  });

  test("a weakened token is caught", () => {
    const css = readFileSync(TOKENS_FILE, "utf8").replace(
      /--muted-foreground: oklch\([^)]*\);/,
      "--muted-foreground: oklch(0.8 0 0);",
    );
    const failed = checkTheme(css).filter((r) => !r.pass && r.mode === "light");
    assert.ok(failed.some((r) => r.subject.startsWith("muted-foreground on card")));
  });

  test("contrast matches the WCAG reference values", () => {
    assert.equal(Math.round(contrast([0, 0, 0], [1, 1, 1]) * 10) / 10, 21);
    assert.equal(Math.round(contrast([1, 1, 1], [1, 1, 1]) * 10) / 10, 1);
  });
});
