import { crc32, deflateSync } from "node:zlib";
import { unit } from "./random.ts";

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map((x) => Math.round(x * 255)) as [number, number, number];
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(Buffer.from(type, "ascii"), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

type Rgb = [number, number, number];

function encodePng(width: number, height: number, pixel: (x: number, y: number) => Rgb, level = 9): Uint8Array {
  const stride = width * 3 + 1;
  const rows = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    for (let x = 0; x < width; x++) {
      const c = pixel(x, y);
      for (let i = 0; i < 3; i++) rows[row + 1 + x * 3 + i] = Math.max(0, Math.min(255, Math.round(c[i] as number)));
    }
  }
  const header = new Uint8Array(13);
  const h = new DataView(header.buffer);
  h.setUint32(0, width);
  h.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  const png = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level })),
    chunk("IEND", new Uint8Array()),
  ];
  return Uint8Array.from(Buffer.concat(png));
}

/**
 * A small original placeholder picture, drawn in code: a two-hue gradient with a soft lighter disc, the hues and the
 * disc's place fixed by `seed`. An RGB PNG of `width` by `height` pixels.
 */
export function demoPng(seed: string, width: number, height: number): Uint8Array {
  const hue = Math.round(unit(seed, "hue") * 360);
  const from = hslToRgb(hue, 0.62, 0.52);
  const to = hslToRgb((hue + 40 + Math.round(unit(seed, "shift") * 60)) % 360, 0.7, 0.38);
  const cx = width * (0.32 + unit(seed, "x") * 0.36);
  const cy = height * (0.3 + unit(seed, "y") * 0.3);
  const radius = Math.min(width, height) * 0.3;
  return encodePng(width, height, (x, y) => {
    const t = (x / Math.max(1, width - 1) + y / Math.max(1, height - 1)) / 2;
    const d = Math.hypot(x - cx, y - cy) / radius;
    const glow = d < 1 ? 0.35 * (1 - d * d) : 0;
    return [0, 1, 2].map((c) => {
      const base = (from[c] as number) * (1 - t) + (to[c] as number) * t;
      return base + (255 - base) * glow;
    }) as Rgb;
  });
}

/** A placeholder channel picture for the demo database: `demoPng` at `size` by `size` pixels. */
export function demoAvatarPng(seed: string, size = 64): Uint8Array {
  return demoPng(seed, size, size);
}

/** A placeholder video thumbnail for the demo database and tests: `demoPng` at 16:9, 320 by 180 by default. */
export function demoThumbnailPng(seed: string, width = 320, height = 180): Uint8Array {
  return demoPng(`thumbnail:${seed}`, width, height);
}

/** The compositions `demoArtPng` draws. */
export const DEMO_ART_STYLES = ["gear", "rings", "stripes", "blueprint", "planks", "hills"] as const;
export type DemoArtStyle = (typeof DEMO_ART_STYLES)[number];

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
/** Coverage of a shape at a pixel from its signed distance in pixels (negative inside), with a one-pixel soft edge. */
const cover = (d: number) => Math.max(0, Math.min(1, 0.5 - d));

/**
 * A picture with a composition, drawn in code from `seed`: a gear, rings, stripes, a blueprint grid, planks or layered
 * hills, in colours fixed by the seed. No text, no image from anywhere else. An RGB PNG of `width` by `height` pixels.
 */
export function demoArtPng(seed: string, width: number, height: number, style?: DemoArtStyle): Uint8Array {
  const kind = style ?? (DEMO_ART_STYLES[Math.floor(unit(seed, "style") * DEMO_ART_STYLES.length)] as DemoArtStyle);
  const hue = unit(seed, "hue") * 360;
  const dark = hslToRgb(hue, 0.45, 0.16);
  const mid = hslToRgb((hue + 20) % 360, 0.55, 0.42);
  const light = hslToRgb((hue + 35) % 360, 0.65, 0.7);
  const accent = hslToRgb((hue + 180 + unit(seed, "accent") * 60) % 360, 0.75, 0.58);
  const m = Math.min(width, height);
  const cx = width * (0.38 + unit(seed, "cx") * 0.24);
  const cy = height * (0.42 + unit(seed, "cy") * 0.16);
  const r = m * (0.3 + unit(seed, "r") * 0.12);
  const background = (x: number, y: number) => mix(dark, mid, (x / width + y / height) / 2.4);
  const encode = (_w: number, _h: number, pixel: (x: number, y: number) => Rgb) => encodePng(width, height, pixel, 6);
  switch (kind) {
    case "gear": {
      const teeth = 8 + Math.floor(unit(seed, "teeth") * 8);
      const spin = unit(seed, "spin") * Math.PI;
      return encode(width, height, (x, y) => {
        const dx = x - cx;
        const dy = y - cy;
        const d = Math.hypot(dx, dy);
        const a = Math.atan2(dy, dx) + spin;
        const tooth = Math.cos(a * teeth) > 0.1 ? r * 0.16 : 0;
        let c = background(x, y);
        c = mix(c, mix(light, mid, d / (r * 1.4)), cover(d - (r + tooth)));
        c = mix(c, dark, cover(r * 0.62 - d) * cover(d - r * 0.58) * 0.5);
        c = mix(c, accent, cover(d - r * 0.24));
        return mix(c, dark, cover(d - r * 0.1));
      });
    }
    case "rings": {
      const band = m * (0.05 + unit(seed, "band") * 0.04);
      return encode(width, height, (x, y) => {
        const d = Math.hypot(x - cx, y - cy);
        const ring = Math.floor(d / band);
        const c = ring % 2 ? mid : light;
        return d < r * 1.6
          ? mix(background(x, y), mix(c, accent, ring === 2 ? 0.8 : 0), 1 - d / (r * 1.6))
          : background(x, y);
      });
    }
    case "stripes": {
      const angle = 0.4 + unit(seed, "angle") * 0.9;
      const width2 = m * (0.08 + unit(seed, "stripe") * 0.08);
      const [ca, sa] = [Math.cos(angle), Math.sin(angle)];
      return encode(width, height, (x, y) => {
        const u = (x * ca + y * sa) / width2;
        const k = Math.floor(u);
        const edge = Math.min(u - k, k + 1 - u) * width2;
        const c = k % 3 === 0 ? accent : k % 3 === 1 ? light : mid;
        return mix(background(x, y), c, 0.85 * cover(1 - edge));
      });
    }
    case "blueprint": {
      const step = m * (0.08 + unit(seed, "grid") * 0.05);
      const paper = hslToRgb((215 + unit(seed, "paper") * 20) % 360, 0.55, 0.3);
      const ink = hslToRgb(205, 0.6, 0.86);
      const bw = width * (0.2 + unit(seed, "bw") * 0.15);
      const bh = height * (0.15 + unit(seed, "bh") * 0.15);
      return encode(width, height, (x, y) => {
        const gx = Math.min(x % step, step - (x % step));
        const gy = Math.min(y % step, step - (y % step));
        let c = mix(paper, ink, 0.25 * cover(Math.min(gx, gy) - 0.5));
        const d = Math.hypot(x - cx, y - cy);
        c = mix(c, ink, cover(Math.abs(d - r) - 1));
        c = mix(c, ink, cover(Math.abs(d - r * 0.45) - 0.8));
        const bx = Math.abs(x - (cx + r * 0.9)) - bw / 2;
        const by = Math.abs(y - (cy - r * 0.2)) - bh / 2;
        c = mix(c, ink, cover(Math.abs(Math.max(bx, by)) - 0.8));
        return mix(c, accent, cover(d - r * 0.08));
      });
    }
    case "planks": {
      const rows = 3 + Math.floor(unit(seed, "rows") * 3);
      const wood = [hslToRgb(28 + hue / 30, 0.5, 0.45), hslToRgb(32 + hue / 40, 0.45, 0.58), hslToRgb(24, 0.4, 0.36)];
      const offsets = Array.from({ length: rows }, (_, row) => unit(seed, "offset", row) * width);
      const lengths = Array.from({ length: rows }, (_, row) => width * (0.45 + unit(seed, "len", row) * 0.3));
      return encode(width, height, (x, y) => {
        const row = Math.floor((y / height) * rows);
        const offset = offsets[row] as number;
        const len = lengths[row] as number;
        const seg = Math.floor((x + offset) / len);
        const base = wood[(row + seg) % wood.length] as Rgb;
        const grain = 0.08 * Math.sin((y * 0.9 + Math.sin(x * 0.03 + row) * 6) * 0.6);
        const seamY = Math.abs((y / height) * rows - Math.round((y / height) * rows)) * (height / rows);
        const seamX = Math.abs(((x + offset) % len) - 0) < 1.5 ? 1 : 0;
        let c = mix(base, dark, Math.max(0, grain));
        c = mix(c, dark, Math.max(cover(seamY - 1), seamX * 0.8));
        const d = Math.hypot(x - cx, y - cy);
        return mix(c, accent, cover(d - r * 0.22) * 0.9);
      });
    }
    default: {
      const layers = Array.from({ length: 3 + Math.floor(unit(seed, "layers") * 2) }, (_, l) => l);
      const sky = mix(light, hslToRgb(hue, 0.5, 0.88), 0.5);
      const ridges = layers.map((l) => ({
        base: height * (0.45 + (l / layers.length) * 0.4),
        amp: height * (0.06 + unit(seed, "amp", l) * 0.08),
        freq: (2 + unit(seed, "freq", l) * 3) / width,
        phase: unit(seed, "phase", l) * 6,
      }));
      return encode(width, height, (x, y) => {
        let c = mix(sky, light, y / height);
        const sun = Math.hypot(x - cx, y - height * 0.3);
        c = mix(c, accent, cover(sun - m * 0.12));
        for (const [l, r] of ridges.entries()) {
          const ridge = r.base + r.amp * Math.sin(x * r.freq * Math.PI * 2 + r.phase);
          c = mix(c, mix(mid, dark, l / ridges.length), cover(ridge - y));
        }
        return c;
      });
    }
  }
}
