"use client";

import { CalendarIcon } from "lucide-react";
import { useId, useState } from "react";
import type { DateRange } from "react-day-picker";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useIsMobile } from "@/hooks/use-mobile";
import { useSetParams } from "@/hooks/use-params";
import { usePeriod } from "@/hooks/use-period";
import { formatDay } from "@/lib/format";
import { isoToLocalDate as toDate, localDateToIso as toIso } from "@/lib/period";
import { CAPTION } from "./control-field";

const PRESETS = [
  { value: 7, label: "7 days" },
  { value: 28, label: "28 days" },
  { value: 90, label: "90 days" },
  { value: 365, label: "365 days" },
  { value: 0, label: "All" },
];

export interface PeriodPickerProps {
  /** Days used when the URL has no `?days=`. */
  fallback?: number;
  /** The days the shown numbers actually cover, as the API reported them. */
  range?: { from: string; to: string } | null;
  /** First and last day with data; days outside are greyed out in the calendar. */
  bounds?: { first: string | null; last: string | null } | null;
  /** Disables the control and says why, for views whose data is not per period. */
  disabledReason?: string;
}

/**
 * Period presets bound to `?days=` plus a calendar range written as `?start=YYYY-MM-DD&end=YYYY-MM-DD`. A range wins
 * over `days`; choosing a preset clears it.
 */
export function PeriodPicker({ fallback = 28, range, bounds, disabledReason }: PeriodPickerProps) {
  const period = usePeriod(fallback);
  const set = useSetParams();
  const mobile = useIsMobile();
  const labelId = useId();
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>(undefined);
  const disabled = Boolean(disabledReason);

  const onOpenChange = (next: boolean) => {
    if (next)
      setDraft(period.isRange ? { from: toDate(period.start as string), to: toDate(period.end as string) } : undefined);
    setOpen(next);
  };
  const apply = () => {
    if (!draft?.from) return;
    set({ start: toIso(draft.from), end: toIso(draft.to ?? draft.from), days: null });
    setOpen(false);
  };
  const clear = () => {
    set({ start: null, end: null });
    setOpen(false);
  };

  const shown = range ?? (period.isRange ? { from: period.start as string, to: period.end as string } : null);
  const note = disabledReason ?? (shown ? `${formatDay(shown.from)} to ${formatDay(shown.to)}` : null);
  const first = bounds?.first ? toDate(bounds.first) : null;
  const last = bounds?.last ? toDate(bounds.last) : null;
  const month = period.isRange ? toDate(period.end as string) : (last ?? undefined);

  return (
    <div data-slot="period-picker" className="inline-grid max-w-full min-w-0 gap-1.5">
      <div className="flex w-0 min-w-full flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs leading-4 text-muted-foreground">
        <span id={labelId} className={CAPTION}>
          Period
        </span>
        {note ? (
          <span id={noteId} className="font-normal tabular-nums">
            {note}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-labelledby={labelId}
          {...(note ? { "aria-describedby": noteId } : {})}
          value={period.isRange ? "" : String(period.days)}
          onValueChange={(v) => {
            if (v) set({ days: Number(v), start: null, end: null });
          }}
          disabled={disabled}
          className="max-w-full flex-wrap"
        >
          {PRESETS.map((p) => (
            <ToggleGroupItem key={p.value} value={String(p.value)} className="px-2 sm:px-3">
              {p.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Popover open={open} onOpenChange={onOpenChange}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant={period.isRange ? "default" : "outline"}
              disabled={disabled}
              aria-label={period.isRange ? `Custom range, ${note}. Change` : "Custom range"}
            >
              <CalendarIcon aria-hidden="true" />
              {period.isRange ? "Custom" : "Custom range"}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-auto p-0">
            <Calendar
              mode="range"
              numberOfMonths={mobile ? 1 : 2}
              selected={draft}
              onSelect={setDraft}
              {...(month
                ? { defaultMonth: mobile ? month : new Date(month.getFullYear(), month.getMonth() - 1, 1) }
                : {})}
              {...(first || last
                ? {
                    disabled: [...(first ? [{ before: first }] : []), ...(last ? [{ after: last }] : [])],
                  }
                : {})}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t p-3">
              <p className="m-0 text-xs text-muted-foreground" aria-live="polite">
                {draft?.from
                  ? `${formatDay(toIso(draft.from))} to ${formatDay(toIso(draft.to ?? draft.from))}`
                  : "Pick the first and the last day."}
              </p>
              <div className="flex gap-2">
                {period.isRange ? (
                  <Button type="button" variant="ghost" size="sm" onClick={clear}>
                    Clear
                  </Button>
                ) : null}
                <Button type="button" size="sm" onClick={apply} disabled={!draft?.from}>
                  Apply
                </Button>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
