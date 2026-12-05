"use client";

import { ChevronDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import { chipLayout, moreValue } from "@/lib/chip-picker";
import { cn } from "@/lib/utils";
import { Combobox } from "./combobox";

export interface ChipOption {
  value: string;
  /** The full label, used in the More list and as the chip's title when `short` differs. */
  label: string;
  /** The chip's text, when it is shorter than the label. */
  short?: string;
}

export interface ChipPickerProps {
  /** Names the group for assistive technology; it is not shown. */
  label: string;
  options: ChipOption[];
  value: string;
  onChange: (value: string) => void;
  /** The values shown as chips when there are more options than `showAllUpTo`; the first four options by default. */
  pinned?: readonly string[];
  /** Up to this many options are all chips with no More chip (5 by default). */
  showAllUpTo?: number;
  /** The More chip's text. */
  moreLabel?: string;
  /** The More chip's accessible name in lower case, for example "more metrics". */
  moreName?: string;
  /** Names the More list, for example "Metrics". */
  listLabel?: string;
  /** The More list's search placeholder and accessible name. */
  searchLabel?: string;
  /** The row shown when nothing matches the search. */
  emptyText?: string;
  className?: string;
}

const CHIP = "px-3 text-muted-foreground";

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * A choice on a card's title row with no caption above it: outline toggle chips (the current one filled ink) and, for
 * a long list, a More chip that opens a searchable list of every option and shows the current one when it is not a
 * chip. Nothing for fewer than two options. The chips wrap under the title on phones.
 */
export function ChipPicker({
  label,
  options,
  value,
  onChange,
  pinned,
  showAllUpTo,
  moreLabel = "More",
  moreName = "more options",
  listLabel = label,
  searchLabel = "Search",
  emptyText = "No match",
  className,
}: ChipPickerProps) {
  const values = options.map((o) => o.value);
  const layout = chipLayout(values, pinned, showAllUpTo);
  if (!layout.chips.length && !layout.more) return null;
  const byValue = new Map(options.map((o) => [o.value, o]));
  const other = moreValue(layout, values, value);
  const otherOption = other === null ? null : byValue.get(other);
  const otherShort = otherOption ? (otherOption.short ?? otherOption.label) : null;

  return (
    <fieldset
      aria-label={label}
      data-slot="chip-picker"
      className={cn("m-0 flex max-w-full min-w-0 flex-wrap items-center gap-1.5 border-0 p-0", className)}
    >
      {layout.chips.map((v) => {
        const o = byValue.get(v);
        if (!o) return null;
        const short = o.short ?? o.label;
        return (
          <Toggle
            key={v}
            variant="outline"
            pressed={v === value}
            onPressedChange={(on) => {
              if (on) onChange(v);
            }}
            {...(o.label !== short ? { title: o.label } : {})}
            className={cn(CHIP, "max-w-full data-[state=on]:border-primary")}
          >
            <span className="min-w-0 truncate">{short}</span>
          </Toggle>
        );
      })}
      {layout.more ? (
        <Combobox
          options={options.map((o) => ({ value: o.value, label: o.label }))}
          value={value}
          onChange={onChange}
          label={listLabel}
          searchLabel={searchLabel}
          emptyText={emptyText}
          align="end"
          trigger={
            <Button
              type="button"
              variant="outline"
              aria-label={otherShort ? `${otherShort}, ${moreName}` : upperFirst(moreName)}
              {...(otherOption ? { title: otherOption.label } : {})}
              className={cn(
                CHIP,
                otherOption &&
                  "border-transparent bg-brand-soft text-brand-soft-foreground shadow-none hover:bg-brand-soft/80 hover:text-brand-soft-foreground forced-colors:outline-2 forced-colors:outline-[Highlight]",
              )}
            >
              <span className="max-w-40 truncate">{otherShort ?? moreLabel}</span>
              <ChevronDownIcon aria-hidden="true" className="size-3.5" />
            </Button>
          }
        />
      ) : null}
    </fieldset>
  );
}
