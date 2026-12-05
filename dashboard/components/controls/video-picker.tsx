"use client";

import { SearchIcon } from "lucide-react";
import { useId, useState } from "react";
import { SWATCH_BG } from "@/components/charts/uplot-chart";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

export interface VideoPickerItem {
  id: string;
  title: string;
  /** Short figure on the right, for example the period total. */
  detail?: string;
}

/** Checkboxes for the videos plotted on a chart, with a filter; at most `max` can be on at once. */
export function VideoPicker({
  items,
  selected,
  onToggle,
  max = 8,
  slotOf,
  className,
}: {
  items: VideoPickerItem[];
  selected: string[];
  onToggle: (id: string) => void;
  max?: number;
  /** The chart slot (1 to 8) of a plotted video, for its colour swatch. */
  slotOf?: (id: string) => number | undefined;
  className?: string;
}) {
  const [find, setFind] = useState("");
  const findId = useId();
  const base = useId();
  const f = find.trim().toLowerCase();
  const shown = f ? items.filter((v) => `${v.title} ${v.id}`.toLowerCase().includes(f)) : items;
  const full = selected.length >= max;
  return (
    <fieldset className={cn("flex min-w-0 flex-col gap-3", className)}>
      <legend className="mb-3 font-display text-sm font-semibold">
        Videos{" "}
        <span className="font-sans font-normal text-muted-foreground">
          ({selected.length} of {max} plotted)
        </span>
      </legend>
      <div className="relative">
        <Label htmlFor={findId} className="sr-only">
          Find a video
        </Label>
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={findId}
          type="search"
          placeholder="Find a video"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          autoComplete="off"
          className="h-9 pl-10"
        />
      </div>
      <ScrollArea className="-mx-1 max-h-72 px-1 lg:max-h-[19rem]">
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0 py-0.5">
          {shown.map((v, i) => {
            const on = selected.includes(v.id);
            const slot = on ? slotOf?.(v.id) : undefined;
            const id = `${base}-${i}`;
            return (
              <li key={v.id}>
                <div
                  data-on={on ? "" : undefined}
                  className={cn(
                    "flex items-center gap-2.5 rounded-sm bg-inset px-3 py-2 text-inset-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
                    "has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50 data-on:bg-card data-on:shadow-control data-on:ring-1 data-on:ring-border",
                    !on && full && "opacity-60",
                  )}
                >
                  <Checkbox id={id} checked={on} disabled={!on && full} onCheckedChange={() => onToggle(v.id)} />
                  <span
                    aria-hidden="true"
                    className={cn(
                      "h-2.5 w-1 shrink-0 rounded-full",
                      slot ? SWATCH_BG[(slot - 1) % 8] : "bg-transparent",
                      slot && "forced-colors:bg-[CanvasText]",
                    )}
                  />
                  <Label
                    htmlFor={id}
                    className="block min-w-0 flex-1 cursor-pointer truncate leading-snug font-normal"
                    title={v.title}
                  >
                    {v.title}
                  </Label>
                  {v.detail ? (
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{v.detail}</span>
                  ) : null}
                </div>
              </li>
            );
          })}
          {shown.length === 0 ? (
            <li className="rounded-sm bg-inset px-3 py-3 text-sm text-muted-foreground">No video matches.</li>
          ) : null}
        </ul>
      </ScrollArea>
    </fieldset>
  );
}
