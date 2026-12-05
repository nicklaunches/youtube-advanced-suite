/**
 * Checks the Vellum tokens in dashboard/styles/vellum/tokens.css, in light and dark:
 *
 * - WCAG 2 contrast of every foreground and surface pair the components use together (text 4.5:1, focus rings,
 *   control borders and data marks 3:1);
 * - the eight chart series: lightness band, chroma floor, separation of neighbouring slots for normal vision and under
 *   simulated protan and deutan vision (Machado, Oliveira and Fernandes 2009, OKLab distance x 100);
 * - the heat scale: one hue, monotone lightness, visible steps, the lightest step visible on the card.
 *
 *   node scripts/check-theme-contrast.ts        prints the tables, exits 1 on a failure
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const TOKENS_FILE = fileURLToPath(new URL("../dashboard/styles/vellum/tokens.css", import.meta.url));

export type Mode = "light" | "dark";
type Rgb = [number, number, number];
interface Rgba {
  rgb: Rgb;
  alpha: number;
}

export interface Row {
  mode: Mode;
  check: string;
  subject: string;
  value: number;
  min: number;
  pass: boolean;
}

const TEXT = 4.5;
const UI = 3.0;
const SURFACES = ["background", "panel", "card", "inset", "popover"];
const STATUS = ["brand", "success", "warning", "danger", "info"];

/** [foreground, background, minimum ratio, what the pair is] */
const PAIRS: [string, string, number, string][] = [
  ...SURFACES.map((s): [string, string, number, string] => ["foreground", s, TEXT, "body text"]),
  ...[...SURFACES, "muted", "secondary", "accent"].map((s): [string, string, number, string] => [
    "muted-foreground",
    s,
    TEXT,
    "secondary text",
  ]),
  ...["panel", "card", "inset", "popover"].map((s): [string, string, number, string] => [
    `${s}-foreground`,
    s,
    TEXT,
    "surface text",
  ]),
  ["primary-foreground", "primary", TEXT, "primary button, active pill"],
  ["secondary-foreground", "secondary", TEXT, "secondary button"],
  ["accent-foreground", "accent", TEXT, "hover and selected rows"],
  ["foreground", "muted", TEXT, "text on muted wells"],
  ["destructive-foreground", "destructive", TEXT, "destructive button"],
  ...["card", "panel", "popover"].map((s): [string, string, number, string] => ["destructive", s, TEXT, "error text"]),
  ...["card", "panel"].map((s): [string, string, number, string] => ["primary", s, TEXT, "link text"]),
  ...STATUS.map((s): [string, string, number, string] => [`${s}-foreground`, s, TEXT, "solid status fill"]),
  ...STATUS.map((s): [string, string, number, string] => [`${s}-soft-foreground`, `${s}-soft`, TEXT, "soft badge"]),
  ...["card", "inset"].map((s): [string, string, number, string] => ["brand-soft-foreground", s, TEXT, "brand text"]),
  ...["card", "panel", "inset"].flatMap((s): [string, string, number, string][] => [
    ["up", s, TEXT, "change up"],
    ["down", s, TEXT, "change down"],
  ]),
  ["notice-foreground", "notice", TEXT, "notice banner"],
  ...[0, 1, 2, 3, 4].map((i): [string, string, number, string] => [
    `heat-${i}-foreground`,
    `heat-${i}`,
    TEXT,
    "heat cell label",
  ]),
  ...SURFACES.map((s): [string, string, number, string] => ["ring", s, UI, "focus ring"]),
  ...["card", "panel", "popover"].map((s): [string, string, number, string] => ["input", s, UI, "control border"]),
  ...["card", "panel"].map((s): [string, string, number, string] => ["primary", s, UI, "active pill on its track"]),
  ["brand", "card", UI, "icon tile, accent card"],
  ["chart-1", "inset", UI, "meter fill on its track"],
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((i): [string, string, number, string] => [`chart-${i}`, "card", UI, "chart mark"]),
];

const BAND: Record<Mode, [number, number]> = { light: [0.43, 0.78], dark: [0.48, 0.72] };
const CHROMA_FLOOR = 0.1;
const CVD_MIN = 8;
const NORMAL_MIN = 15;
const HEAT_STEP_MIN = 0.06;
const HEAT_LIGHT_END_MIN = 2;

const MACHADO: Record<"protan" | "deutan", number[][]> = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
};

/** Custom properties of the first rule whose selector is exactly `selector`. */
export function readBlock(css: string, selector: string): Map<string, string> {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const at = clean.search(new RegExp(`(^|\\n)\\s*${selector.replace(".", "\\.")}\\s*\\{`));
  if (at < 0) throw new Error(`no ${selector} block in the token file`);
  const start = clean.indexOf("{", at) + 1;
  const body = clean.slice(start, clean.indexOf("}", start));
  const vars = new Map<string, string>();
  for (const m of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) vars.set(m[1] as string, (m[2] as string).trim());
  return vars;
}

export function readTokens(css = readFileSync(TOKENS_FILE, "utf8")): Record<Mode, Map<string, string>> {
  const light = readBlock(css, ":root");
  const dark = new Map([...light, ...readBlock(css, ".dark")]);
  return { light, dark };
}

const linToSrgb = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const srgbToLin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);

function oklchToLinear(l: number, c: number, h: number): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
}

function linearToOklab([r, g, b]: Rgb): Rgb {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** A token's colour as gamma-encoded sRGB (clipped to the gamut, as browsers draw it) with its alpha. */
export function resolve(tokens: Map<string, string>, name: string, seen: string[] = []): Rgba {
  const raw = tokens.get(name);
  if (raw === undefined) throw new Error(`token --${name} is not defined`);
  if (seen.includes(name)) throw new Error(`token --${name} refers to itself`);
  const ref = /^var\(--([\w-]+)\)$/.exec(raw);
  if (ref) return resolve(tokens, ref[1] as string, [...seen, name]);
  const m = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+)(%?))?\s*\)$/.exec(raw);
  if (!m) throw new Error(`token --${name}: cannot read ${raw}`);
  const l = Number(m[1]) / (m[2] ? 100 : 1);
  const alpha = m[5] === undefined ? 1 : Number(m[5]) / (m[6] ? 100 : 1);
  const lin = oklchToLinear(l, Number(m[3]), Number(m[4]));
  return { rgb: lin.map((x) => linToSrgb(Math.min(1, Math.max(0, x)))) as Rgb, alpha };
}

const over = (top: Rgba, bottom: Rgb): Rgb =>
  top.rgb.map((c, i) => c * top.alpha + (bottom[i] as number) * (1 - top.alpha)) as Rgb;

const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map(srgbToLin) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const oklab = (rgb: Rgb) => linearToOklab(rgb.map(srgbToLin) as Rgb);

function simulate(rgb: Rgb, kind: "protan" | "deutan"): Rgb {
  const lin = rgb.map(srgbToLin);
  return MACHADO[kind].map((row) =>
    Math.min(
      1,
      Math.max(
        0,
        row.reduce((sum, k, i) => sum + k * (lin[i] as number), 0),
      ),
    ),
  ) as Rgb;
}

const deltaE = (a: Rgb, b: Rgb) => 100 * Math.hypot(...a.map((v, i) => v - (b[i] as number)));

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export function checkTheme(css?: string): Row[] {
  const tokens = readTokens(css);
  const rows: Row[] = [];
  const push = (mode: Mode, check: string, subject: string, value: number, min: number) =>
    rows.push({ mode, check, subject, value: round(value), min, pass: value >= min });

  for (const mode of ["light", "dark"] as const) {
    const t = tokens[mode];
    const opaque = (name: string, under = "card") => over(resolve(t, name), resolve(t, under).rgb);

    for (const [fg, bg, min, what] of PAIRS) {
      const surface = opaque(bg);
      push(
        mode,
        min === TEXT ? "text 4.5" : "ui 3.0",
        `${fg} on ${bg} (${what})`,
        contrast(opaque(fg, bg), surface),
        min,
      );
    }

    const series = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => opaque(`chart-${i}`));
    const [lo, hi] = BAND[mode];
    series.forEach((rgb, i) => {
      const [l, a, b] = oklab(rgb);
      push(mode, "chart lightness", `chart-${i + 1} L ${round(l)} in ${lo} to ${hi}`, l >= lo && l <= hi ? 1 : 0, 1);
      push(mode, "chart chroma", `chart-${i + 1} chroma`, Math.hypot(a, b), CHROMA_FLOOR);
    });
    for (let i = 0; i + 1 < series.length; i++) {
      const a = series[i] as Rgb;
      const b = series[i + 1] as Rgb;
      const pair = `chart-${i + 1} and chart-${i + 2}`;
      push(mode, "chart normal vision", pair, deltaE(oklab(a), oklab(b)), NORMAL_MIN);
      const cvd = Math.min(
        ...(["protan", "deutan"] as const).map((k) =>
          deltaE(linearToOklab(simulate(a, k)), linearToOklab(simulate(b, k))),
        ),
      );
      push(mode, "chart colour-blind", pair, cvd, CVD_MIN);
    }

    const heat = [1, 2, 3, 4].map((i) => opaque(`heat-${i}`));
    const ls = heat.map((rgb) => oklab(rgb)[0]);
    for (let i = 0; i + 1 < ls.length; i++) {
      const step =
        mode === "light" ? (ls[i] as number) - (ls[i + 1] as number) : (ls[i + 1] as number) - (ls[i] as number);
      push(mode, "heat step", `heat-${i + 1} to heat-${i + 2} lightness step`, step, HEAT_STEP_MIN);
    }
    push(mode, "heat visible", "heat-1 against card", contrast(heat[0] as Rgb, opaque("card")), HEAT_LIGHT_END_MIN);
  }
  return rows;
}

export function formatRows(rows: Row[]): string {
  const head = ["", "mode", "check", "pair or subject", "value", "min"];
  const body = rows.map((r) => [r.pass ? "ok" : "FAIL", r.mode, r.check, r.subject, String(r.value), String(r.min)]);
  const widths = head.map((h, i) => Math.max(h.length, ...body.map((b) => (b[i] as string).length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i] as number)).join("  ");
  return [line(head), ...body.map(line)].join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const rows = checkTheme();
  const failed = rows.filter((r) => !r.pass);
  process.stdout.write(`${formatRows(process.argv.includes("--all") ? rows : failed.length ? failed : rows)}\n`);
  process.stdout.write(`${rows.length - failed.length} of ${rows.length} checks pass\n`);
  if (failed.length) process.exitCode = 1;
}
