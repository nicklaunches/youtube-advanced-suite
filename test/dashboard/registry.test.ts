import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  BASE_URL,
  buildRegistry,
  DASHBOARD_DIR,
  importsOf,
  type RegistryItem,
  readTokens,
  rewriteImports,
  SHADCN_ITEMS,
} from "../../scripts/build-registry.ts";

/** Copies of https://ui.shadcn.com/schema/registry-item.json and registry.json as served for shadcn 4.24.0. */
const SCHEMA_DIR = fileURLToPath(new URL("./shadcn-schema/", import.meta.url));
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const ITEM_SCHEMA_URL = "https://ui.shadcn.com/schema/registry-item.json";

type Schema = boolean | { [key: string]: unknown };

const loadSchema = (file: string): Schema => JSON.parse(readFileSync(join(SCHEMA_DIR, file), "utf8"));
const itemSchema = loadSchema("registry-item.schema.json");
const registrySchema = loadSchema("registry.schema.json");

const IGNORED = new Set(["$schema", "description", "default", "title"]);

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (Number.isInteger(value)) return "integer";
  return typeof value;
}

/**
 * Validates against the subset of JSON Schema draft 7 that the shadcn schemas use. An unknown keyword throws, so a
 * schema update that needs more of the spec fails loudly instead of passing.
 */
function validate(value: unknown, schema: Schema, root: Schema, path = "$"): string[] {
  if (schema === true) return [];
  if (schema === false) return [`${path}: not allowed`];
  const errors: string[] = [];
  for (const [key, rule] of Object.entries(schema)) {
    if (IGNORED.has(key) || key === "definitions" || key === "then" || key === "else") continue;
    switch (key) {
      case "$ref": {
        const ref = rule as string;
        const target =
          ref === ITEM_SCHEMA_URL
            ? itemSchema
            : ref
                .replace(/^#\//, "")
                .split("/")
                .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], root);
        if (target === undefined) throw new Error(`unresolved $ref ${ref}`);
        errors.push(...validate(value, target as Schema, ref === ITEM_SCHEMA_URL ? itemSchema : root, path));
        break;
      }
      case "type": {
        const actual = typeOf(value);
        const ok = rule === actual || (rule === "number" && actual === "integer");
        if (!ok) errors.push(`${path}: expected ${rule}, got ${actual}`);
        break;
      }
      case "enum":
        if (!(rule as unknown[]).includes(value)) errors.push(`${path}: ${JSON.stringify(value)} not in enum`);
        break;
      case "const":
        if (value !== rule) errors.push(`${path}: expected ${JSON.stringify(rule)}`);
        break;
      case "required":
        if (typeOf(value) === "object")
          for (const name of rule as string[])
            if (!(name in (value as object))) errors.push(`${path}: missing required ${name}`);
        break;
      case "properties":
        if (typeOf(value) === "object")
          for (const [name, sub] of Object.entries(rule as Record<string, Schema>))
            if (name in (value as object))
              errors.push(...validate((value as Record<string, unknown>)[name], sub, root, `${path}.${name}`));
        break;
      case "additionalProperties":
        if (typeOf(value) === "object") {
          const known = new Set(Object.keys((schema.properties as object | undefined) ?? {}));
          for (const [name, sub] of Object.entries(value as Record<string, unknown>))
            if (!known.has(name)) errors.push(...validate(sub, rule as Schema, root, `${path}.${name}`));
        }
        break;
      case "items":
        if (Array.isArray(value))
          for (const [i, v] of value.entries()) errors.push(...validate(v, rule as Schema, root, `${path}[${i}]`));
        break;
      case "allOf":
        for (const sub of rule as Schema[]) errors.push(...validate(value, sub, root, path));
        break;
      case "anyOf":
        if (!(rule as Schema[]).some((sub) => validate(value, sub, root, path).length === 0))
          errors.push(`${path}: matches none of anyOf`);
        break;
      case "oneOf": {
        const matches = (rule as Schema[]).filter((sub) => validate(value, sub, root, path).length === 0).length;
        if (matches !== 1) errors.push(`${path}: matches ${matches} of oneOf`);
        break;
      }
      case "not":
        if (validate(value, rule as Schema, root, path).length === 0) errors.push(`${path}: matches a not schema`);
        break;
      case "if": {
        const branch = validate(value, rule as Schema, root, path).length === 0 ? schema.then : schema.else;
        if (branch !== undefined) errors.push(...validate(value, branch as Schema, root, path));
        break;
      }
      default:
        throw new Error(`validator does not support the ${key} keyword (at ${path})`);
    }
  }
  return errors;
}

const built = buildRegistry();
const items = [...built.items.values()].map((text) => JSON.parse(text) as RegistryItem);
const names = new Set(items.map((i) => i.name));

describe("Vellum registry", () => {
  test("the generated files are up to date (run npm run build:registry)", () => {
    assert.equal(readFileSync(join(DASHBOARD_DIR, "registry.json"), "utf8"), built.registry);
    const onDisk = readdirSync(join(DASHBOARD_DIR, "registry")).sort();
    assert.deepEqual(onDisk, [...built.items.keys()].map((p) => p.slice("registry/".length)).sort());
    for (const [rel, text] of built.items) assert.equal(readFileSync(join(DASHBOARD_DIR, rel), "utf8"), text, rel);
    assert.ok(built.readme, "dashboard/styles/vellum/README.md is missing");
    assert.equal(readFileSync(join(DASHBOARD_DIR, "styles/vellum/README.md"), "utf8"), built.readme);
  });

  test("the build is deterministic", () => {
    const again = buildRegistry();
    assert.equal(again.registry, built.registry);
    assert.deepEqual([...again.items], [...built.items]);
  });

  test("every item validates against the shadcn item schema", () => {
    for (const item of items) assert.deepEqual(validate(item, itemSchema, itemSchema), [], item.name);
  });

  test("registry.json validates against the shadcn registry schema", () => {
    const registry = JSON.parse(built.registry);
    assert.deepEqual(validate(registry, registrySchema, registrySchema), []);
    assert.deepEqual(
      registry.items.map((i: RegistryItem) => i.name),
      items.map((i) => i.name),
    );
  });

  test("the validator rejects what the schema forbids", () => {
    const bad = [
      { name: "x", type: "registry:ui", font: { family: "A", provider: "google", import: "A", variable: "--a" } },
      { name: "x", type: "registry:font" },
      { name: "x", type: "registry:file", files: [{ path: "a.txt", type: "registry:file" }] },
      { name: "x", type: "registry:widget" },
      { name: "x", type: "registry:theme", cssVars: { light: { brand: 1 } } },
      { name: "x", type: "registry:ui", style: "new-york" },
    ];
    for (const item of bad) assert.notDeepEqual(validate(item, itemSchema, itemSchema), [], JSON.stringify(item));
  });

  test("every registry dependency is an item of this registry or a stock shadcn/ui name", () => {
    for (const item of items)
      for (const dep of item.registryDependencies ?? []) {
        const own = dep.startsWith(`${BASE_URL}/`) && names.has(dep.slice(BASE_URL.length + 1).replace(/\.json$/, ""));
        assert.ok(own || SHADCN_ITEMS.has(dep), `${item.name} depends on ${dep}`);
      }
  });

  test("the style depends on the theme, the font and every ui and component item", () => {
    const style = items.find((i) => i.type === "registry:style");
    assert.ok(style);
    const deps = new Set(style.registryDependencies);
    for (const item of items)
      if (["registry:theme", "registry:font", "registry:ui", "registry:component"].includes(item.type))
        assert.ok(deps.has(`${BASE_URL}/${item.name}.json`), item.name);
  });

  test("ui and component items list the packages and ui items they import", () => {
    for (const item of items.filter((i) => i.type === "registry:ui" || i.type === "registry:component")) {
      const content = item.files?.map((f) => f.content ?? "").join("\n") ?? "";
      for (const spec of importsOf(content)) {
        const ui = /^@\/components\/ui\/([\w-]+)$/.exec(spec)?.[1];
        if (ui) {
          const deps = item.registryDependencies ?? [];
          assert.ok(deps.includes(ui) || deps.includes(`${BASE_URL}/${ui}.json`), `${item.name} imports ${spec}`);
        } else if (!spec.startsWith("@/") && !spec.startsWith("react") && !spec.startsWith("next/")) {
          const pkg = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
          assert.ok(item.dependencies?.includes(pkg!), `${item.name} imports ${spec}`);
        }
      }
    }
  });

  test("no item imports cn directly, sets a style attribute or contains a long dash", () => {
    for (const [rel, text] of built.items) {
      const item = JSON.parse(text) as RegistryItem;
      const content = item.files?.map((f) => f.content ?? "").join("\n") ?? "";
      assert.doesNotMatch(content, /from ["']cn["']/, rel);
      assert.doesNotMatch(content, /\sstyle=[{"']/, rel);
      assert.doesNotMatch(text, /[\u2013\u2014]/, rel);
    }
    assert.doesNotMatch(built.registry, /[\u2013\u2014]/);
    assert.doesNotMatch(built.readme ?? "", /[\u2013\u2014]/);
  });

  test("the cn import is rewritten to the project's utils", () => {
    assert.equal(rewriteImports('import { cn } from "cn"\n'), 'import { cn } from "@/lib/utils"\n');
    assert.equal(rewriteImports("import { cn } from 'cn';"), 'import { cn } from "@/lib/utils";');
    assert.equal(rewriteImports('import x from "cnx"'), 'import x from "cnx"');
  });

  test("the theme carries every token of tokens.css in light and dark", () => {
    const tokens = readTokens(readFileSync(join(DASHBOARD_DIR, "styles/vellum/tokens.css"), "utf8"));
    const theme = items.find((i) => i.type === "registry:theme");
    assert.ok(theme?.cssVars?.light && theme.cssVars.dark && theme.cssVars.theme);
    assert.deepEqual(theme.cssVars.light, tokens.light);
    assert.deepEqual(theme.cssVars.dark, tokens.dark);
    const glows = Object.keys(tokens.light).filter((n) => n.startsWith("backdrop-glow"));
    assert.ok(glows.length >= 3, "the backdrop glow tokens are missing");
    for (const glow of glows) assert.ok(glow in theme.cssVars.dark, `${glow} has no dark value`);
    for (const name of ["radius-lg", "shadow-card", "shadow-panel", "color-brand", "color-inset"])
      assert.ok(name in theme.cssVars.theme, name);
  });

  test("the app shell ships the backdrop CSS for every glow it draws", () => {
    const shell = items.find((i) => i.name === "app-shell");
    const css = JSON.stringify(shell?.css ?? {});
    assert.match(css, /\.vellum-backdrop/);
    for (const m of css.matchAll(/var\(--(backdrop-glow[\w-]*)\)/g)) {
      const theme = items.find((i) => i.type === "registry:theme");
      assert.ok(m[1]! in (theme?.cssVars?.light ?? {}), `${m[1]} is not a theme token`);
    }
    assert.match(css, /@keyframes /);
  });

  test("the npm package does not ship the registry", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { files: string[] };
    for (const entry of pkg.files) assert.doesNotMatch(entry, /^dashboard|registry/, entry);
  });
});
