"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface Series {
  label: string;
  values: (number | null)[];
  /** Categorical slot 1 to 8 (`--chart-1` to `--chart-8`). Follows the entity, never its rank. */
  slot?: number;
  dashed?: boolean;
}

export interface Marker {
  x: number;
  label: string;
}

export interface UplotChartProps {
  x: number[];
  series: Series[];
  /** time: x is a UTC day in seconds since the epoch; linear: x is a plain number. */
  xKind: "time" | "linear";
  formatX?: (v: number) => string;
  /** Axis ticks, and the hover tooltip when `formatValue` is not given. */
  formatY: (v: number) => string;
  /** Full form of a value for the hover tooltip, for example "14,203" where the axis says "14K". */
  formatValue?: (v: number) => string;
  /** Text description for screen readers; the page also shows the numbers in a table. */
  description: string;
  height?: number;
  markers?: Marker[];
  yMin?: number;
  className?: string;
}

interface Colors {
  muted: string;
  grid: string;
  axis: string;
  surface: string;
  fillFrom: string;
  fillTo: string;
  font: string;
  series: string[];
}

/** Background class per chart slot, for swatches; Tailwind finds the class names here as whole strings. */
export const SWATCH_BG = [
  "bg-chart-1",
  "bg-chart-2",
  "bg-chart-3",
  "bg-chart-4",
  "bg-chart-5",
  "bg-chart-6",
  "bg-chart-7",
  "bg-chart-8",
];
const SWATCH_BORDER = [
  "border-chart-1",
  "border-chart-2",
  "border-chart-3",
  "border-chart-4",
  "border-chart-5",
  "border-chart-6",
  "border-chart-7",
  "border-chart-8",
];

const slotIndex = (s: Series, i: number) => ((((s.slot ?? i + 1) - 1) % 8) + 8) % 8;

function readColors(): Colors {
  const root = getComputedStyle(document.documentElement);
  const v = (name: string) => root.getPropertyValue(name).trim();
  return {
    muted: v("--muted-foreground"),
    grid: v("--chart-grid"),
    axis: v("--chart-axis"),
    surface: v("--card"),
    fillFrom: v("--chart-fill-from"),
    fillTo: v("--chart-fill-to"),
    font: getComputedStyle(document.body).fontFamily,
    series: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => v(`--chart-${i}`)),
  };
}

/** Chart colours from the theme tokens, read again whenever the class of <html> changes (light, dark). */
function useChartColors(): Colors | null {
  const [colors, setColors] = useState<Colors | null>(null);
  useEffect(() => {
    let last = "";
    const update = () => {
      const next = readColors();
      const key = JSON.stringify(next);
      if (key === last) return;
      last = key;
      setColors(next);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return colors;
}

const DAY = 86_400;
const tickDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const tickMonth = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const isoDay = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * A uPlot chart drawn with the theme tokens: smooth lines, a soft gradient area under a single series, dashed
 * horizontal grid lines and a tooltip that follows the cursor; several series get a legend with swatches. The plot is
 * rebuilt when the shape changes (series, markers, theme, size) and updated in place with `setData` when only the
 * numbers change. The tooltip is positioned through the CSSOM, so no style attribute is ever rendered.
 */
export function UplotChart({
  x,
  series,
  xKind,
  formatX,
  formatY,
  formatValue,
  description,
  height = 260,
  markers,
  yMin,
  className,
}: UplotChartProps) {
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const colors = useChartColors();
  const hasFormatX = formatX !== undefined;
  const fmt = useRef({ formatX, formatY, formatValue });
  fmt.current = { formatX, formatY, formatValue };

  const data = useMemo(() => [x, ...series.map((s) => s.values)] as uPlot.AlignedData, [x, series]);
  const latest = useRef(data);
  latest.current = data;

  const shape = JSON.stringify([series.map((s) => [s.label, s.slot ?? null, !!s.dashed]), markers ?? null]);
  const shapeRef = useRef({ series, markers });
  shapeRef.current = { series, markers };

  useEffect(() => {
    box.current?.style.setProperty("min-height", `${height}px`);
  }, [height]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `shape` stands for the series and markers read through shapeRef.
  useEffect(() => {
    const host = box.current;
    if (!host || !colors) return;
    let observer: ResizeObserver | null = null;
    let cancelled = false;
    const { series: lines, markers: marks } = shapeRef.current;
    const one = lines.length === 1;
    import("uplot").then(({ default: UPlot }) => {
      if (cancelled) return;
      const { muted, grid, axis, surface } = colors;
      const font = `12px ${colors.font}`;
      const dpr = devicePixelRatio;

      const xText = (v: number) =>
        fmt.current.formatX ? fmt.current.formatX(v) : xKind === "time" ? formatDay(isoDay(v)) : String(v);
      const yText = (v: number | null | undefined) =>
        v === null || v === undefined ? "n/a" : (fmt.current.formatValue ?? fmt.current.formatY)(v);

      const tip = el(
        "div",
        cn(
          "pointer-events-none absolute top-0 left-0 z-10 hidden text-xs whitespace-nowrap shadow-card select-none data-show:flex",
          "forced-colors:border forced-colors:border-[CanvasText]",
          one
            ? "items-center gap-2 rounded-full bg-primary px-3 py-1.5 text-primary-foreground"
            : "min-w-40 flex-col gap-1.5 rounded-md border bg-popover p-3 text-popover-foreground",
        ),
      );
      tip.setAttribute("aria-hidden", "true");

      const showTip = (u: uPlot) => {
        const { idx, left, top } = u.cursor;
        if (idx === null || idx === undefined || left === undefined || left < 0 || top === undefined) {
          tip.removeAttribute("data-show");
          return;
        }
        const at = u.data[0][idx] as number;
        tip.replaceChildren();
        if (one) {
          tip.append(
            el("span", "text-primary-foreground/80", xText(at)),
            el("span", "font-semibold tabular-nums", yText(u.data[1]?.[idx])),
          );
        } else {
          tip.append(el("span", "font-medium text-muted-foreground", xText(at)));
          lines.forEach((s, i) => {
            const row = el("span", "flex items-center gap-2");
            row.append(
              el("span", cn("size-2 shrink-0 rounded-full forced-colors:bg-[CanvasText]", SWATCH_BG[slotIndex(s, i)])),
              el("span", "max-w-56 min-w-0 flex-1 truncate", s.label),
              el("span", "ml-3 font-semibold tabular-nums", yText(u.data[i + 1]?.[idx])),
            );
            tip.append(row);
          });
        }
        tip.setAttribute("data-show", "");
        const w = tip.offsetWidth;
        const h = tip.offsetHeight;
        const W = u.over.clientWidth;
        let tx: number;
        let ty: number;
        if (one) {
          const v = u.data[1]?.[idx];
          const py = v === null || v === undefined ? top : u.valToPos(v, "y");
          tx = Math.min(Math.max(left - w / 2, 0), Math.max(0, W - w));
          ty = py - h - 12 >= -8 ? py - h - 12 : py + 14;
        } else {
          tx = left + 14 + w <= W ? left + 14 : Math.max(0, left - 14 - w);
          ty = Math.max(0, Math.min(top - h / 2, u.over.clientHeight - h));
        }
        tip.style.setProperty("transform", `translate(${Math.round(tx)}px, ${Math.round(ty)}px)`);
      };

      const markerPlugin: uPlot.Plugin = {
        hooks: {
          draw: (u) => {
            if (!marks?.length) return;
            const ctx = u.ctx;
            ctx.save();
            ctx.strokeStyle = axis;
            ctx.fillStyle = muted;
            ctx.font = `${Math.round(11 * dpr)}px ${colors.font}`;
            ctx.setLineDash([4 * dpr, 4 * dpr]);
            ctx.lineWidth = dpr;
            ctx.textAlign = "left";
            ctx.textBaseline = "bottom";
            for (const m of marks) {
              const px = u.valToPos(m.x, "x", true);
              if (px < u.bbox.left || px > u.bbox.left + u.bbox.width) continue;
              ctx.beginPath();
              ctx.moveTo(px, u.bbox.top);
              ctx.lineTo(px, u.bbox.top + u.bbox.height);
              ctx.stroke();
              ctx.fillText(m.label, px + 4 * dpr, u.bbox.top + u.bbox.height - 6 * dpr);
            }
            ctx.restore();
          },
        },
      };
      const tooltipPlugin: uPlot.Plugin = {
        hooks: {
          ready: (u) => {
            u.over.append(tip);
          },
          setCursor: (u) => showTip(u),
        },
      };

      const quietAxis = { stroke: muted, font, ticks: { show: false }, border: { show: false } };
      const timeTicks = (_u: uPlot, vals: number[]) => {
        const span = vals.length > 1 ? (vals.at(-1) as number) - (vals[0] as number) : 0;
        const f = span > 200 * DAY ? tickMonth : tickDay;
        return vals.map((v) => f.format(new Date(v * 1000)));
      };
      const spline = UPlot.paths.spline?.();
      const opts: uPlot.Options = {
        width: Math.max(280, host.clientWidth),
        height,
        tzDate: (ts) => UPlot.tzDate(new Date(ts * 1000), "Etc/UTC"),
        scales: {
          x: { time: xKind === "time" },
          y: yMin === undefined ? {} : { range: (_u, _min, max) => [yMin, max] },
        },
        cursor: { y: false, points: { size: 10, width: 2, fill: surface }, drag: { x: false, y: false } },
        legend: { show: false },
        plugins: [markerPlugin, tooltipPlugin],
        axes: [
          {
            ...quietAxis,
            grid: { show: false },
            gap: 10,
            size: 34,
            ...(hasFormatX
              ? { values: (_u: uPlot, vals: number[]) => vals.map((v) => fmt.current.formatX?.(v) ?? "") }
              : xKind === "time"
                ? { values: timeTicks }
                : {}),
          },
          {
            ...quietAxis,
            grid: { stroke: grid, width: 1, dash: [4, 4] },
            gap: 10,
            size: 60,
            values: (_u: uPlot, vals: number[]) => vals.map((v) => fmt.current.formatY(v)),
          },
        ],
        series: [
          { label: xKind === "time" ? "Day" : "Position" },
          ...lines.map(
            (s, i): uPlot.Series => ({
              label: s.label,
              stroke: colors.series[slotIndex(s, i)] as string,
              width: one ? 2.5 : 2,
              ...(spline ? { paths: spline } : {}),
              ...(s.dashed ? { dash: [6, 4] } : {}),
              ...(one && !s.dashed
                ? {
                    fill: (u: uPlot) => {
                      const g = u.ctx.createLinearGradient(0, u.bbox.top, 0, u.bbox.top + u.bbox.height);
                      g.addColorStop(0, colors.fillFrom);
                      g.addColorStop(1, colors.fillTo);
                      return g;
                    },
                  }
                : {}),
              spanGaps: false,
              points: { show: false },
            }),
          ),
        ],
      };
      const p = new UPlot(opts, latest.current, host);
      plot.current = p;
      observer = new ResizeObserver(() => p.setSize({ width: Math.max(280, host.clientWidth), height }));
      observer.observe(host);
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
      plot.current?.destroy();
      plot.current = null;
    };
  }, [shape, xKind, height, yMin, colors, hasFormatX]);

  useEffect(() => {
    plot.current?.setData(data);
  }, [data]);

  return (
    <figure className={cn("chart m-0 flex min-w-0 flex-col gap-3", className)}>
      <div ref={box} className="min-h-[200px] w-full" role="img" aria-label={description} />
      {series.length > 1 ? (
        <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-xs">
          {series.map((s, i) => (
            <li key={`${s.slot ?? i}-${s.label}`} className="flex max-w-full min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className={cn(
                  "w-4 shrink-0",
                  s.dashed
                    ? cn(
                        "h-0 border-t-2 border-dashed forced-colors:border-[CanvasText]",
                        SWATCH_BORDER[slotIndex(s, i)],
                      )
                    : cn("h-1 rounded-full forced-colors:bg-[CanvasText]", SWATCH_BG[slotIndex(s, i)]),
                )}
              />
              <span className="truncate" title={s.label}>
                {s.label}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </figure>
  );
}

/** Seconds since the epoch at 00:00 UTC of an ISO day, the x value of daily charts. */
export const dayToX = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000;
