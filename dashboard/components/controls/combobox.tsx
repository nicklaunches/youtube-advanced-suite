"use client";

import { CheckIcon, ChevronDownIcon, SearchIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { filterOptions, highlightParts, initialActiveIndex, nextActiveIndex, scrollTopFor } from "@/lib/combobox";
import { cn } from "@/lib/utils";

export interface ComboboxOption {
  value: string;
  label: string;
}

export interface ComboboxProps {
  options: ComboboxOption[];
  value: string | null | undefined;
  onChange: (value: string) => void;
  /** Names the popover and its list, for example "Metrics". */
  label: string;
  /** The element that opens the picker, given to the popover trigger as its child. A plain outline button without it. */
  trigger?: ReactElement;
  /** The default button's text, when there is no `trigger`. */
  triggerLabel?: ReactNode;
  /** The search input's placeholder and accessible name. */
  searchLabel?: string;
  /** The row shown when nothing matches. */
  emptyText?: string;
  align?: "start" | "center" | "end";
  contentClassName?: string;
}

/**
 * A button that opens a filterable list in a popover: type to narrow the labels, arrows, Home and End to move, Enter or
 * a click to pick, Escape to close. Built on the non-modal popover, so it needs nothing the server's CSP refuses.
 */
export function Combobox({
  options,
  value,
  onChange,
  label,
  trigger,
  triggerLabel,
  searchLabel = "Search",
  emptyText = "No match",
  align = "start",
  contentClassName,
}: ComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const baseId = useId();
  const listId = `${baseId}-list`;
  const optionId = (i: number) => `${baseId}-option-${i}`;
  const shown = useMemo(() => filterOptions(options, query), [options, query]);
  const activeOption = shown[active];

  // Scrolls the list itself: scrollIntoView would also scroll the page while the popover is still being positioned.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the active row also moves when the filtered list changes.
  useEffect(() => {
    const row = list?.querySelector<HTMLElement>("[data-active]");
    if (list && row) list.scrollTop = scrollTopFor(row.offsetTop, row.offsetHeight, list.scrollTop, list.clientHeight);
  }, [list, active, shown]);

  const onOpenChange = (next: boolean) => {
    if (next) {
      setQuery("");
      setActive(initialActiveIndex(options, value));
    }
    setOpen(next);
  };

  const pick = (option: ComboboxOption) => {
    setOpen(false);
    if (option.value !== value) onChange(option.value);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (activeOption) pick(activeOption);
      return;
    }
    const next = nextActiveIndex(active, e.key, shown.length);
    if (next === null) return;
    e.preventDefault();
    setActive(next);
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        {trigger ?? (
          <Button type="button" variant="outline">
            {triggerLabel}
            <ChevronDownIcon aria-hidden="true" />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align={align}
        sideOffset={6}
        collisionPadding={8}
        aria-label={label}
        className={cn("flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-2 p-2", contentClassName)}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus({ preventScroll: true });
        }}
      >
        <div className="relative">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeOption ? optionId(active) : undefined}
            aria-label={searchLabel}
            placeholder={searchLabel}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            className="pl-10"
          />
        </div>
        <div
          ref={setList}
          id={listId}
          role="listbox"
          aria-label={label}
          className="relative flex max-h-60 flex-col gap-0.5 overflow-y-auto overscroll-contain empty:hidden"
        >
          {shown.map((o, i) => {
            const selected = o.value === value;
            return (
              // biome-ignore lint/a11y: focus stays in the combobox input, which takes the keys and points here with aria-activedescendant.
              <div
                key={o.value}
                id={optionId(i)}
                role="option"
                aria-selected={selected}
                data-active={i === active ? "" : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => {
                  if (i !== active) setActive(i);
                }}
                onClick={() => pick(o)}
                className={cn(
                  "flex cursor-pointer items-center justify-between gap-2 rounded-sm px-3 py-2 text-sm",
                  "data-active:bg-accent data-active:text-accent-foreground forced-colors:data-active:outline-2 forced-colors:data-active:outline-[Highlight]",
                  selected && "font-semibold",
                )}
              >
                <span className="min-w-0 truncate">
                  {highlightParts(o.label, query).map((p, j) =>
                    p.match ? (
                      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one label never reorder.
                      <mark key={j} className="bg-transparent font-semibold text-brand-soft-foreground">
                        {p.text}
                      </mark>
                    ) : (
                      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one label never reorder.
                      <span key={j}>{p.text}</span>
                    ),
                  )}
                </span>
                {selected ? <CheckIcon aria-hidden="true" className="size-4 shrink-0" /> : null}
              </div>
            );
          })}
        </div>
        <p role="status" className="m-0 px-3 py-2 text-sm text-muted-foreground empty:hidden">
          {shown.length ? null : emptyText}
        </p>
      </PopoverContent>
    </Popover>
  );
}
