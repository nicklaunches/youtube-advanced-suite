"use client";

import { ChevronDownIcon, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Combobox, type ComboboxOption } from "./combobox";

export interface ComboboxSelectProps {
  /** Shown inside the button before the current value, for example "Capture". */
  label: string;
  options: ComboboxOption[];
  value: string;
  onChange: (value: string) => void;
  icon?: LucideIcon;
  /** Names the list, for example "Captures". */
  listLabel?: string;
  searchLabel?: string;
  emptyText?: string;
  className?: string;
}

/**
 * A single choice on a card's title row when chips do not fit: one outline button that carries its label inline
 * ("Capture: Dec 3") and opens the searchable list, so no caption sits above the title.
 */
export function ComboboxSelect({
  label,
  options,
  value,
  onChange,
  icon: Icon,
  listLabel = label,
  searchLabel = "Search",
  emptyText = "No match",
  className,
}: ComboboxSelectProps) {
  const current = options.find((o) => o.value === value)?.label ?? "";
  return (
    <Combobox
      options={options}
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
          aria-label={current ? `${label}: ${current}` : label}
          className={cn("max-w-full min-w-0 gap-1.5 px-3", className)}
        >
          {Icon ? <Icon aria-hidden="true" className="text-muted-foreground" /> : null}
          <span className="shrink-0 text-muted-foreground">{label}</span>
          <span className="min-w-0 max-w-48 truncate font-medium">{current}</span>
          <ChevronDownIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
        </Button>
      }
    />
  );
}
