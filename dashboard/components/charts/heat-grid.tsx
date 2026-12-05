"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { ControlField } from "@/components/controls/control-field";
import { CsvButton } from "@/components/data/csv-button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { IconTile } from "@/components/vellum/icon-tile";
import { useUrlChoice } from "@/hooks/use-url-state";
import type { AudienceActivity, AudienceCell } from "@/lib/api";
import { cn } from "@/lib/utils";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LEVELS = ["Unknown", "Few", "Some", "Many", "Most"];

/** One class per level so the colours come from the stylesheet, never from a style attribute. */
const LEVEL_CLASS = [
  "bg-heat-0 text-heat-0-foreground",
  "bg-heat-1 text-heat-1-foreground",
  "bg-heat-2 text-heat-2-foreground",
  "bg-heat-3 text-heat-3-foreground",
  "bg-heat-4 text-heat-4-foreground",
];

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const CSV_HEADER = ["Day", ...HOURS.map((h) => `${String(h).padStart(2, "0")}:00`)];

const hourName = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`;
const levelName = (l: number | null) => LEVELS[l ?? 0] ?? "Unknown";

function offsetName(minutes: number): string {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** Moves every cell by whole hours, across day boundaries, keeping the Sunday-first week. */
function rotate(cells: AudienceCell[], hours: number): AudienceCell[] {
  if (!hours) return cells;
  return cells.map((c) => {
    const i = (((c.weekday * 24 + c.hour + hours) % 168) + 168) % 168;
    return { ...c, weekday: Math.floor(i / 24), hour: i % 24 };
  });
}

/** The three strongest hours, each scored by its own level and then its neighbours', never two hours side by side. */
function bestSlots(cells: AudienceCell[]): AudienceCell[] {
  const at = new Map(cells.map((c) => [c.weekday * 24 + c.hour, c.level ?? 0]));
  const around = (c: AudienceCell) => {
    const i = c.weekday * 24 + c.hour;
    return (at.get((i + 167) % 168) ?? 0) + (at.get((i + 1) % 168) ?? 0);
  };
  const ranked = cells
    .filter((c) => c.level !== null)
    .sort(
      (a, b) => (b.level ?? 0) - (a.level ?? 0) || around(b) - around(a) || a.weekday - b.weekday || a.hour - b.hour,
    );
  const out: AudienceCell[] = [];
  for (const c of ranked) {
    const i = c.weekday * 24 + c.hour;
    if (
      out.some((o) => Math.min(Math.abs(o.weekday * 24 + o.hour - i), 168 - Math.abs(o.weekday * 24 + o.hour - i)) <= 1)
    )
      continue;
    out.push(c);
    if (out.length === 3) break;
  }
  return out;
}

function Cell({ level, best, title }: { level: number | null; best?: boolean; title?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-7 min-w-[22px] items-center justify-center rounded-[0.4rem] text-[11px] font-medium tabular-nums",
        "forced-colors:border forced-colors:border-[CanvasText]",
        LEVEL_CLASS[level ?? 0],
        best && "font-bold outline-2 outline-offset-1 outline-foreground forced-colors:outline-[Highlight]",
      )}
      title={title}
    >
      {level ?? ""}
    </span>
  );
}

const ZONES = ["studio", "browser"] as const;

type GridRow = { day: string; levels: (number | null)[] };

/**
 * The 7 by 24 grid of when a channel's viewers are on YouTube, with the three best hours, a switch between Studio's
 * time zone and the browser's, a legend, a CSV file and a table for screen readers (the drawn grid is hidden from them).
 */
export function HeatGrid({ activity, filePrefix }: { activity: AudienceActivity; filePrefix: string }) {
  const [browserOffset, setBrowserOffset] = useState<number | null>(null);
  useEffect(() => setBrowserOffset(-new Date().getTimezoneOffset()), []);
  const [zoneParam, setZone] = useUrlChoice("zone", ZONES);
  const zone = zoneParam ?? "studio";
  const zoneLabel = useId();
  const stated = activity.utcOffsetMinutes;
  const canRotate = stated !== null && browserOffset !== null && browserOffset !== stated;
  const shownOffset = canRotate && zone === "browser" ? (browserOffset as number) : stated;
  const shift = canRotate && zone === "browser" ? Math.round(((browserOffset as number) - (stated as number)) / 60) : 0;
  const cells = useMemo(() => rotate(activity.cells, shift), [activity.cells, shift]);
  const days =
    activity.days.length === 7 && activity.days.every((d) => d.label) && !shift
      ? activity.days.map((d) => d.label as string)
      : DAY_NAMES;
  const rows = useMemo<GridRow[]>(() => {
    const g: (number | null)[][] = Array.from({ length: 7 }, () => Array<number | null>(24).fill(null));
    for (const c of cells) if (g[c.weekday]) (g[c.weekday] as (number | null)[])[c.hour] = c.level;
    return g.map((levels, d) => ({ day: days[d] ?? (DAY_NAMES[d] as string), levels }));
  }, [cells, days]);
  const best = useMemo(() => bestSlots(cells), [cells]);
  const isBest = (d: number, h: number) => best.some((b) => b.weekday === d && b.hour === h);
  const zoneText = shownOffset === null ? "the time zone Studio sent" : offsetName(shownOffset);
  const slotText = (c: AudienceCell) =>
    `${days[c.weekday] ?? DAY_NAMES[c.weekday]} ${hourName(c.hour)} to ${hourName((c.hour + 1) % 24)}`;

  const hasUnknown = rows.some((r) => r.levels.includes(null));
  const bestHeading = useId();

  return (
    <div className="flex flex-col gap-5">
      <p className="m-0 max-w-prose text-sm text-muted-foreground">
        {stated === null
          ? "Studio did not state the time zone of this grid, so the hours are shown as Studio sent them."
          : `Hours in ${zoneText}${zone === "studio" ? ", the time zone Studio stated for this capture" : ", this browser's time zone"}${
              shift && ((browserOffset as number) - (stated as number)) % 60 ? " (moved by whole hours)" : ""
            }.`}{" "}
        Studio reports four levels, from few to most of your viewers on YouTube; it does not give counts.
      </p>
      <section aria-labelledby={bestHeading} className="flex flex-col gap-2.5">
        <h3 id={bestHeading} className="m-0 text-sm font-semibold">
          Best times
        </h3>
        <ol className="m-0 grid list-none gap-2 p-0 sm:grid-cols-3">
          {best.map((c, i) => (
            <li key={`${c.weekday}-${c.hour}`} className="flex min-w-0 items-center gap-3 rounded-sm bg-inset p-3">
              <IconTile size="sm" className="text-sm font-semibold tabular-nums">
                {i + 1}
              </IconTile>
              <span className="flex min-w-0 flex-col">
                <strong className="truncate text-sm font-semibold">{slotText(c)}</strong>
                <span className="text-xs text-muted-foreground">{levelName(c.level)} viewers</span>
              </span>
            </li>
          ))}
        </ol>
      </section>
      <div className="flex flex-wrap items-end justify-between gap-3">
        {canRotate ? (
          <ControlField label="Show hours in" labelId={zoneLabel}>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              aria-labelledby={zoneLabel}
              value={zone}
              onValueChange={(v) => {
                if (v === "studio" || v === "browser") setZone(v);
              }}
              className="flex-wrap"
            >
              <ToggleGroupItem value="studio">Studio&apos;s zone ({offsetName(stated as number)})</ToggleGroupItem>
              <ToggleGroupItem value="browser">This browser ({offsetName(browserOffset as number)})</ToggleGroupItem>
            </ToggleGroup>
          </ControlField>
        ) : (
          <span />
        )}
        <CsvButton
          filename={`${filePrefix}-online-times`}
          rows={() => rows.map((r) => [r.day, ...r.levels])}
          columns={CSV_HEADER}
        />
      </div>
      <div className="-mx-1 overflow-x-auto px-1 pt-1 pb-2">
        <div className="grid min-w-[680px] grid-cols-[2.5rem_repeat(24,minmax(22px,1fr))] gap-1" aria-hidden="true">
          <span />
          {HOURS.map((h) => (
            <span key={h} className="pb-0.5 text-[11px] whitespace-nowrap text-muted-foreground">
              {h % 3 === 0 ? hourName(h) : ""}
            </span>
          ))}
          {rows.map((row, d) => (
            <div key={row.day} className="contents">
              <span className="self-center text-xs font-medium whitespace-nowrap text-muted-foreground">{row.day}</span>
              {row.levels.map((l, h) => (
                <Cell
                  // biome-ignore lint/suspicious/noArrayIndexKey: the hours are the grid's columns
                  key={h}
                  level={l}
                  best={isBest(d, h)}
                  title={`${row.day} ${hourName(h)}: ${levelName(l)}`}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <ul
        className="m-0 flex list-none flex-wrap items-center gap-x-5 gap-y-2 p-0 text-xs text-muted-foreground"
        aria-hidden="true"
      >
        {(hasUnknown ? [0, 1, 2, 3, 4] : [1, 2, 3, 4]).map((l) => (
          <li key={l} className="flex items-center gap-2">
            <Cell level={l === 0 ? null : l} /> {LEVELS[l]}
          </li>
        ))}
        <li className="flex items-center gap-2">
          <Cell level={null} best /> Best time
        </li>
      </ul>
      <div className="sr-only">
        <table>
          <caption>When your viewers are on YouTube, by day and hour, in {zoneText}</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              {HOURS.map((h) => (
                <th key={h} scope="col">
                  {hourName(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.day}>
                <th scope="row">{row.day}</th>
                {row.levels.map((l, h) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the hours are the table's columns
                  <td key={h}>{levelName(l)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
