/**
 * Builds the Vellum shadcn registry from the dashboard's own sources, read at run time:
 *
 * - dashboard/registry.json, the registry index (`shadcn build` format, file paths relative to dashboard/);
 * - dashboard/registry/<name>.json, one item per file with the file contents inlined, ready to serve as
 *   https://<host>/r/<name>.json and install with `npx shadcn@latest add <url>`;
 * - the token table in dashboard/styles/vellum/README.md, between its `tokens:start` and `tokens:end` markers.
 *
 *   node scripts/build-registry.ts                      writes all three
 *   node scripts/build-registry.ts --base-url <url>     the URL the item files are served under (default below);
 *                                                       items name each other by <url>/<name>.json
 *   node scripts/build-registry.ts --out <dir>          writes only the item files, into <dir>
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DASHBOARD_DIR = fileURLToPath(new URL("../dashboard/", import.meta.url));
export const REGISTRY_NAME = "vellum";
export const HOMEPAGE = "https://example.com/vellum";
export const BASE_URL = "https://example.com/r";
export const ITEM_SCHEMA = "https://ui.shadcn.com/schema/registry-item.json";
export const REGISTRY_SCHEMA = "https://ui.shadcn.com/schema/registry.json";

const TOKENS = "styles/vellum/tokens.css";
const GLOBALS = "app/globals.css";
const README = "styles/vellum/README.md";
const UI_DIR = "components/ui";
const VELLUM_DIR = "components/vellum";
const FONT_LICENCE = "public/fonts/plus-jakarta-sans-OFL.txt";
const FONT_FILE = "plus-jakarta-sans-latin-wght-normal.woff2";
const FONT_CSS_NAME = "plus-jakarta-sans.css";
/** Not a source file: build-registry writes it from the @font-face rule and font stack in tokens.css. */
const FONT_CSS = `styles/vellum/${FONT_CSS_NAME}`;

/** ui files that are byte for byte stock shadcn/ui new-york (apart from the `cn` import): left to the stock registry. */
export const STOCK_UI = new Set(["breadcrumb", "checkbox", "collapsible", "empty", "label", "separator"]);

/** Names in the stock shadcn/ui registry that an item may depend on by bare name. */
export const SHADCN_ITEMS = new Set([
  "accordion",
  "alert",
  "alert-dialog",
  "aspect-ratio",
  "avatar",
  "badge",
  "breadcrumb",
  "button",
  "button-group",
  "calendar",
  "card",
  "carousel",
  "chart",
  "checkbox",
  "collapsible",
  "command",
  "context-menu",
  "dialog",
  "drawer",
  "dropdown-menu",
  "empty",
  "field",
  "form",
  "hover-card",
  "input",
  "input-group",
  "input-otp",
  "item",
  "kbd",
  "label",
  "menubar",
  "native-select",
  "navigation-menu",
  "pagination",
  "popover",
  "progress",
  "radio-group",
  "resizable",
  "scroll-area",
  "select",
  "separator",
  "sheet",
  "sidebar",
  "skeleton",
  "slider",
  "sonner",
  "spinner",
  "switch",
  "table",
  "tabs",
  "textarea",
  "toggle",
  "toggle-group",
  "tooltip",
  "utils",
]);

/** Colour mappings stock shadcn/ui already writes into `@theme inline`; the theme item leaves them alone. */
const STOCK_COLORS = new Set([
  "background",
  "foreground",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "border",
  "input",
  "ring",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
]);

/** npm packages the components import that the host app already has. */
const HOST_PACKAGES = new Set(["react", "react-dom", "next", "cn"]);

export type CssObject = { [key: string]: string | CssObject };

export interface RegistryFile {
  path: string;
  content?: string;
  type: string;
  target?: string;
}

export interface RegistryItem {
  $schema?: string;
  name: string;
  type: string;
  title?: string;
  description?: string;
  author?: string;
  dependencies?: string[];
  registryDependencies?: string[];
  files?: RegistryFile[];
  cssVars?: { theme?: Record<string, string>; light?: Record<string, string>; dark?: Record<string, string> };
  css?: CssObject;
  font?: {
    family: string;
    provider: "google";
    import: string;
    variable: string;
    weight?: string[];
    subsets?: string[];
    dependency?: string;
  };
  docs?: string;
  categories?: string[];
  extends?: string;
}

export interface BuildOptions {
  dashboardDir?: string;
  baseUrl?: string;
}

/** Every output file of the registry, as path (relative to the dashboard folder) to content. */
export interface BuildOutput {
  registry: string;
  items: Map<string, string>;
  readme: string | null;
}

type CssNode =
  | { kind: "decl"; prop: string; value: string }
  | { kind: "statement"; text: string }
  | { kind: "rule"; prelude: string; body: CssNode[] };

/** A small CSS reader for the token file: comments dropped, nesting kept, values with their whitespace collapsed. */
export function parseCss(source: string): CssNode[] {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
  let i = 0;
  const block = (): CssNode[] => {
    const out: CssNode[] = [];
    let buf = "";
    while (i < text.length) {
      const ch = text[i++];
      if (ch === "{") {
        out.push({ kind: "rule", prelude: squash(buf), body: block() });
        buf = "";
      } else if (ch === "}") {
        pushDecl(out, buf);
        return out;
      } else if (ch === ";") {
        pushDecl(out, buf);
        buf = "";
      } else {
        buf += ch;
      }
    }
    pushDecl(out, buf);
    return out;
  };
  return block();
}

function pushDecl(out: CssNode[], raw: string): void {
  const text = squash(raw);
  if (!text) return;
  if (text.startsWith("@")) {
    out.push({ kind: "statement", text });
    return;
  }
  const colon = text.indexOf(":");
  if (colon < 1) throw new Error(`unreadable CSS declaration: ${text}`);
  out.push({ kind: "decl", prop: text.slice(0, colon).trim(), value: squash(text.slice(colon + 1)) });
}

function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function findRule(nodes: CssNode[], prelude: string): Extract<CssNode, { kind: "rule" }> | undefined {
  return nodes.find((n): n is Extract<CssNode, { kind: "rule" }> => n.kind === "rule" && n.prelude === prelude);
}

function decls(nodes: CssNode[]): [string, string][] {
  return nodes.flatMap((n) => (n.kind === "decl" ? [[n.prop, n.value] as [string, string]] : []));
}

/** shadcn's `css` shape: selectors and at-rules as keys, declarations as string values. Repeated keys are merged. */
export function toCssObject(nodes: CssNode[]): CssObject {
  const out: CssObject = {};
  for (const n of nodes) {
    if (n.kind === "decl") out[n.prop] = n.value;
    else if (n.kind === "rule") {
      const prev = out[n.prelude];
      const next = toCssObject(n.body);
      out[n.prelude] = typeof prev === "object" ? { ...prev, ...next } : next;
    }
  }
  return out;
}

function cssVarMap(pairs: [string, string][]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [prop, value] of pairs) if (prop.startsWith("--")) out[prop.slice(2)] = value;
  return out;
}

export interface Tokens {
  light: Record<string, string>;
  dark: Record<string, string>;
  theme: Record<string, string>;
  fontSans: string;
  rootCss: CssObject;
  fontFace: Record<string, string>;
  components: CssObject;
}

export function readTokens(css: string): Tokens {
  const nodes = parseCss(css);
  const root = findRule(nodes, ":root");
  const dark = findRule(nodes, ".dark");
  const theme = findRule(nodes, "@theme inline");
  const face = findRule(nodes, "@font-face");
  if (!root || !dark || !theme || !face) throw new Error("tokens.css needs :root, .dark, @theme inline and @font-face");

  const themeVars: Record<string, string> = {};
  let fontSans = "";
  for (const [name, value] of Object.entries(cssVarMap(decls(theme.body)))) {
    if (name.startsWith("color-") && STOCK_COLORS.has(name.slice("color-".length))) continue;
    // The font item sets --font-sans (next/font in Next.js, Fontsource elsewhere); the theme follows it.
    if (name === "font-sans") {
      fontSans = value;
      continue;
    }
    themeVars[name] = name === "font-display" ? "var(--font-sans)" : value;
  }

  const rootCss: CssObject = {};
  for (const [selector, rule] of [
    [":root", root],
    [".dark", dark],
  ] as const) {
    const plain = decls(rule.body).filter(([prop]) => !prop.startsWith("--"));
    if (plain.length) rootCss[selector] = Object.fromEntries(plain);
  }

  const shell = nodes.filter(
    (n): n is Extract<CssNode, { kind: "rule" }> =>
      n.kind === "rule" && (n.prelude === "@layer components" || n.prelude.startsWith("@keyframes ")),
  );

  return {
    light: cssVarMap(decls(root.body)),
    dark: cssVarMap(decls(dark.body)),
    theme: themeVars,
    fontSans,
    rootCss,
    fontFace: Object.fromEntries(decls(face.body)),
    components: toCssObject(shell),
  };
}

/** The forced-colours rules of the dashboard's global CSS, which mark the active state of Vellum's controls. */
export function readForcedColors(css: string): CssObject | undefined {
  const rule = findRule(parseCss(css), "@media (forced-colors: active)");
  return rule ? { [rule.prelude]: toCssObject(rule.body) } : undefined;
}

/** Points the `cn` helper at the project's own utils, as stock shadcn/ui components do. */
export function rewriteImports(source: string): string {
  return source.replace(/from (["'])cn\1/g, 'from "@/lib/utils"');
}

export function importsOf(source: string): string[] {
  const out = new Set<string>();
  for (const m of source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s+["']([^"']+)["']/g)) out.add(m[1]!);
  for (const m of source.matchAll(/(?:^|\n)\s*import\s+["']([^"']+)["']/g)) out.add(m[1]!);
  return [...out];
}

function packageName(spec: string): string {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

function npmDependencies(source: string): string[] {
  const out = new Set<string>();
  for (const spec of importsOf(source)) {
    if (spec.startsWith(".") || spec.startsWith("@/")) continue;
    const name = packageName(spec);
    if (!HOST_PACKAGES.has(name)) out.add(name);
  }
  return [...out].sort();
}

function uiImports(source: string): string[] {
  const out = new Set<string>();
  for (const spec of importsOf(source)) {
    const m = /^@\/components\/ui\/([\w-]+)$/.exec(spec);
    if (m) out.add(m[1]!);
  }
  return [...out].sort();
}

function titleCase(name: string): string {
  const words = name.split("-");
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
}

/** The JSDoc summary of the first exported component, as one line. */
function leadDoc(source: string): string | undefined {
  const m = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*export function/.exec(source);
  if (!m) return undefined;
  return squash(
    m[1]!
      .split("\n")
      .map((l) => l.replace(/^\s*\*\s?/, ""))
      .join(" "),
  );
}

function listTsx(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => f.slice(0, -".tsx".length))
    .sort();
}

/** Serialises with two-space indentation and a trailing newline; key order is the order the objects were built in. */
export function stringify(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function stripContent(item: RegistryItem): RegistryItem {
  const { $schema: _schema, files, ...rest } = item;
  return files ? { ...rest, files: files.map(({ content: _content, ...f }) => f) } : rest;
}

const TOKEN_USES: [RegExp, string][] = [
  [/^radius$/, "Base corner radius; the radius scale derives from it."],
  [/^background$/, "Page backdrop behind the floating panel."],
  [/^foreground$/, "Body text."],
  [/^panel$/, "The floating panel that holds the app."],
  [/^card$/, "Cards, inputs and outline buttons."],
  [/^inset$/, "Wells inside cards: tracks, chips, table heads."],
  [/^popover$/, "Menus, popovers and dialogs' surfaces."],
  [/^primary$/, "Primary buttons, active tabs and pills."],
  [/^secondary$/, "Secondary buttons."],
  [/^muted$/, "Quiet fills and skeletons."],
  [/^muted-foreground$/, "Secondary text, labels, notes."],
  [/^accent$/, "Hover and selected rows."],
  [/^destructive$/, "Destructive actions and error text."],
  [/^border$/, "Hairlines and card borders."],
  [/^input$/, "Form control borders."],
  [/^ring$/, "Focus rings."],
  [/^brand$/, "The brand colour: brand buttons, accent card, icon tiles."],
  [/^(success|warning|danger|info)$/, "Solid status fill."],
  [/^(brand|success|warning|danger|info)-soft$/, "Soft status fill for badges and dot rings."],
  [/-soft-foreground$/, "Text on the matching soft fill."],
  [/-foreground$/, "Text on the matching surface or fill."],
  [/^chart-[1-8]$/, "Chart series slot, in fixed order."],
  [/^chart-grid$/, "Chart grid lines."],
  [/^chart-axis$/, "Chart axes and cursor."],
  [/^chart-fill-(from|to)$/, "Area fill gradient under a line."],
  [/^heat-[0-4]$/, "Heat grid step, from unknown to most."],
  [/^shadow-color(-strong)?$/, "Colour of the control, card and panel shadows."],
  [/^panel-ring$/, "The soft outer ring around the panel."],
  [/^backdrop-glow/, "A glow drifting on the backdrop; low alpha, replaceable."],
  [/^(up|down)$/, "Rising and falling figures."],
  [/^notice(-border)?$/, "Notice banners."],
];

function tokenUse(name: string): string {
  return TOKEN_USES.find(([re]) => re.test(name))?.[1] ?? "";
}

function cell(value: string | undefined): string {
  return value === undefined ? "same as light" : `\`${value.replace(/\|/g, "\\|")}\``;
}

/** A Markdown table padded the way Biome formats one, so `biome check` leaves the generated README alone. */
export function tokenTable(tokens: Tokens): string {
  const rows = [
    ["Token", "Light", "Dark", "Use"],
    ...Object.keys(tokens.light).map((name) => [
      `\`--${name}\``,
      cell(tokens.light[name]),
      cell(tokens.dark[name]),
      tokenUse(name),
    ]),
  ];
  const widths = rows[0]!.map((_, c) => Math.max(3, ...rows.map((r) => r[c]!.length)));
  const line = (cells: string[]) => `| ${cells.map((v, c) => v.padEnd(widths[c]!)).join(" | ")} |`;
  return [line(rows[0]!), line(widths.map((w) => "-".repeat(w))), ...rows.slice(1).map(line)].join("\n");
}

const TABLE_START = "<!-- tokens:start -->";
const TABLE_END = "<!-- tokens:end -->";

export function withTokenTable(readme: string, tokens: Tokens): string {
  const start = readme.indexOf(TABLE_START);
  const end = readme.indexOf(TABLE_END);
  if (start < 0 || end < start) return readme;
  return `${readme.slice(0, start + TABLE_START.length)}\n\n${tokenTable(tokens)}\n\n${readme.slice(end)}`;
}

export function buildRegistry(options: BuildOptions = {}): BuildOutput {
  const dir = options.dashboardDir ?? DASHBOARD_DIR;
  const base = (options.baseUrl ?? BASE_URL).replace(/\/+$/, "");
  const read = (rel: string) => readFileSync(join(dir, rel), "utf8");
  const url = (name: string) => `${base}/${name}.json`;

  const tokens = readTokens(read(TOKENS));
  const globals = existsSync(join(dir, GLOBALS)) ? readForcedColors(read(GLOBALS)) : undefined;

  const uiNames = listTsx(join(dir, UI_DIR)).filter((n) => !STOCK_UI.has(n));
  const uiSet = new Set(uiNames);
  const dependsOnUi = (source: string) => uiImports(source).map((n) => (uiSet.has(n) ? url(n) : n));
  const withDeps = (item: RegistryItem, deps: string[], registryDeps: string[]): RegistryItem => ({
    ...item,
    ...(deps.length ? { dependencies: deps } : {}),
    ...(registryDeps.length ? { registryDependencies: registryDeps } : {}),
  });

  const theme: RegistryItem = {
    name: "vellum-theme",
    type: "registry:theme",
    title: "Vellum theme",
    description:
      "Vellum's semantic colour tokens in light and dark (oklch), status and chart colours, heat scale, radius scale, shadows, and the display and mono font stacks.",
    cssVars: { theme: tokens.theme, light: tokens.light, dark: tokens.dark },
    ...(Object.keys(tokens.rootCss).length ? { css: tokens.rootCss } : {}),
  };

  const font: RegistryItem = {
    name: "font-plus-jakarta-sans",
    type: "registry:font",
    title: "Plus Jakarta Sans",
    description: "Plus Jakarta Sans as the sans and display face, from the variable Fontsource package.",
    font: {
      family: "'Plus Jakarta Sans Variable', sans-serif",
      provider: "google",
      import: "Plus_Jakarta_Sans",
      variable: "--font-sans",
      subsets: ["latin"],
      dependency: "@fontsource-variable/plus-jakarta-sans",
    },
  };

  const faceCss = [
    "@font-face {",
    ...Object.entries(tokens.fontFace).map(([prop, value]) => `  ${prop}: ${value};`),
    "}",
    "",
    ":root {",
    `  --font-sans: ${tokens.fontSans};`,
    "}",
    "",
  ].join("\n");
  const fontFiles: RegistryItem = {
    name: "plus-jakarta-sans-self-hosted",
    type: "registry:file",
    title: "Plus Jakarta Sans, self-hosted",
    description:
      "Instead of font-plus-jakarta-sans: an @font-face rule, the --font-sans stack and the licence for serving the font from your own origin.",
    files: [
      { path: FONT_LICENCE, content: read(FONT_LICENCE), type: "registry:file", target: `~/${FONT_LICENCE}` },
      { path: FONT_CSS, content: faceCss, type: "registry:file", target: `~/app/${FONT_CSS_NAME}` },
    ],
    css: { [`@import "./${FONT_CSS_NAME}"`]: {} },
    docs: [
      `Copy ${FONT_FILE} into public/fonts/ by hand: registry files carry text only.`,
      `${FONT_CSS_NAME} lands next to app/globals.css and is imported from it; if your global CSS lives elsewhere, move the file next to it and fix the @import.`,
    ].join(" "),
  };

  const ui: RegistryItem[] = uiNames.map((name) => {
    const rel = `${UI_DIR}/${name}.tsx`;
    const content = rewriteImports(read(rel));
    const csp = /\bCSP\b/.test(content);
    return withDeps(
      {
        name,
        type: "registry:ui",
        title: titleCase(name),
        description: `Vellum's ${name.replace(/-/g, " ")}: the shadcn/ui component restyled for Vellum${csp ? " and patched for a strict Content Security Policy" : ""}.`,
        files: [{ path: rel, content, type: "registry:ui" }],
      },
      npmDependencies(content),
      dependsOnUi(content),
    );
  });

  const components: RegistryItem[] = listTsx(join(dir, VELLUM_DIR)).map((name) => {
    const rel = `${VELLUM_DIR}/${name}.tsx`;
    const content = rewriteImports(read(rel));
    const item: RegistryItem = {
      name,
      type: "registry:component",
      title: titleCase(name),
      description: leadDoc(content) ?? `Vellum ${name.replace(/-/g, " ")}.`,
      files: [{ path: rel, content, type: "registry:component", target: `@components/vellum/${name}.tsx` }],
    };
    if (name === "app-shell") item.css = tokens.components;
    return withDeps(item, npmDependencies(content), dependsOnUi(content));
  });

  const style: RegistryItem = {
    name: REGISTRY_NAME,
    type: "registry:style",
    title: "Vellum",
    description:
      "A shadcn/ui theme and small component set for data dashboards: the theme, its font, the restyled ui components and the Vellum components.",
    registryDependencies: [theme, font, ...ui, ...components].map((i) => url(i.name)),
    ...(globals ? { css: globals } : {}),
  };

  const all = [style, theme, font, fontFiles, ...ui, ...components];
  const items = new Map<string, string>();
  for (const item of all) items.set(`registry/${item.name}.json`, stringify({ $schema: ITEM_SCHEMA, ...item }));

  const registry = stringify({
    $schema: REGISTRY_SCHEMA,
    name: REGISTRY_NAME,
    homepage: HOMEPAGE,
    items: all.map(stripContent),
  });

  const readme = existsSync(join(dir, README)) ? withTokenTable(read(README), tokens) : null;
  return { registry, items, readme };
}

function arg(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  if (i < 0) return undefined;
  const value = argv[i + 1];
  if (!value || value.startsWith("--")) throw new Error(`${flag} needs a value`);
  return value;
}

function main(argv: string[]): void {
  const baseUrl = arg(argv, "--base-url");
  const out = arg(argv, "--out");
  const built = buildRegistry({ baseUrl });

  if (out) {
    const target = resolve(out);
    mkdirSync(target, { recursive: true });
    for (const [rel, content] of built.items) writeFileSync(join(target, rel.slice("registry/".length)), content);
    console.log(`wrote ${built.items.size} items to ${target}`);
    return;
  }

  const itemsDir = join(DASHBOARD_DIR, "registry");
  rmSync(itemsDir, { recursive: true, force: true });
  mkdirSync(itemsDir, { recursive: true });
  for (const [rel, content] of built.items) writeFileSync(join(DASHBOARD_DIR, rel), content);
  writeFileSync(join(DASHBOARD_DIR, "registry.json"), built.registry);
  if (built.readme !== null) writeFileSync(join(DASHBOARD_DIR, README), built.readme);
  console.log(`wrote dashboard/registry.json and ${built.items.size} items in dashboard/registry/`);
}

if (import.meta.main) main(process.argv.slice(2));
