"use client";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronsUpDownIcon,
  ChevronUpIcon,
  SearchIcon,
} from "lucide-react";
import { type MouseEvent, type ReactNode, useId, useMemo } from "react";
import { EmptyState } from "@/components/states/empty-state";
import { TruncatedBanner } from "@/components/states/truncated-banner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useTableState } from "@/hooks/use-url-state";
import type { CsvCell } from "@/lib/csv";
import { nextSort } from "@/lib/url-state";
import { cn } from "@/lib/utils";
import { CsvButton } from "./csv-button";

export interface Column<R> {
  key: string;
  label: string;
  /** Value used for sorting, the bar and the CSV file. */
  value: (r: R) => string | number | null | undefined;
  render?: (r: R) => ReactNode;
  numeric?: boolean;
  /** Draw a bar under the cell, relative to the column's largest value. */
  bar?: boolean;
  sortable?: boolean;
  /** Classes for the column's header and body cells, for example a width. */
  className?: string;
}

export interface DataTableSort {
  key: string;
  dir: "asc" | "desc";
}

export interface DataTableProps<R> {
  caption: string;
  /**
   * The table's name in the URL: its sort, filter text and "Show all" go in `?<urlKey>.sort=`, `.q=` and `.all=1`. Each
   * table on a page needs its own. Without one they are kept in the component only.
   */
  urlKey?: string;
  rows: R[];
  columns: Column<R>[];
  rowKey: (r: R) => string;
  filename: string;
  filterText?: (r: R) => string;
  filterLabel?: string;
  initialSort?: DataTableSort;
  /** Makes the sort controlled, for a view that also offers it in a select. */
  sort?: DataTableSort | null;
  onSortChange?: (sort: DataTableSort) => void;
  /**
   * The row that is picked elsewhere on the page (the source whose details are shown below). It sits on a soft brand
   * surface; the row's own content should say so in text too, so the pick never rests on colour alone.
   */
  selectedRowKey?: string | null;
  rowClassName?: (r: R) => string | undefined;
  /**
   * A row's one primary action, run by a click anywhere on the row. The row is not focusable: a button or link in one of
   * its cells must do the same thing, for the keyboard and screen readers.
   */
  onRowClick?: (r: R) => void;
  /** Which rows take `onRowClick`; every row when omitted. */
  rowClickable?: (r: R) => boolean;
  /** Set when the capture recorded that Studio filled the page for this table. */
  truncated?: { note?: string } | null;
  /** Rows shown before "Show all". */
  limit?: number;
  empty?: ReactNode;
  footnote?: ReactNode;
  className?: string;
}

/** Clicks on these inside a clickable row are theirs, so the row action never runs twice. */
const INTERACTIVE = "a[href], button, input, select, textarea, label, summary, [role='button'], [role='link']";

function rowClickHandler<R>(r: R, action: (r: R) => void) {
  return (e: MouseEvent<HTMLTableRowElement>) => {
    if (e.button !== 0 || e.defaultPrevented) return;
    if (e.target instanceof Element && e.target.closest(INTERACTIVE)) return;
    // A drag that selected text is not a click on the row.
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && e.currentTarget.contains(selection.anchorNode)) return;
    action(r);
  };
}

/** The bar's width is set through the CSSOM: the CSP refuses style attributes in pre-rendered HTML. */
function Bar({ pct }: { pct: number }) {
  return (
    <span
      aria-hidden="true"
      className="relative hidden h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-brand-soft sm:block lg:w-20 forced-colors:border forced-colors:border-[CanvasText]"
    >
      <span
        ref={(el) => {
          el?.style.setProperty("width", `${pct}%`);
        }}
        className="absolute inset-y-0 left-0 w-0 rounded-full bg-brand/75 forced-colors:bg-[CanvasText]"
      />
    </span>
  );
}

export function DataTable<R>({
  caption,
  urlKey,
  rows,
  columns,
  rowKey,
  filename,
  filterText,
  filterLabel = "Filter",
  initialSort,
  sort: sortProp,
  onSortChange,
  selectedRowKey,
  rowClassName,
  onRowClick,
  rowClickable,
  truncated,
  limit = 50,
  empty,
  footnote,
  className,
}: DataTableProps<R>) {
  const sortKeys = useMemo(() => columns.filter((c) => c.sortable !== false).map((c) => c.key), [columns]);
  const state = useTableState(urlKey, sortKeys, initialSort ?? null);
  const sort = sortProp === undefined ? state.sort : sortProp;
  const { filter, setFilter, all, setAll } = state;
  const filterId = useId();

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    let list = f && filterText ? rows.filter((r) => filterText(r).toLowerCase().includes(f)) : rows.slice();
    const col = sort && columns.find((c) => c.key === sort.key);
    if (sort && col) {
      const dir = sort.dir === "asc" ? 1 : -1;
      list = list.sort((a, b) => {
        const x = col.value(a);
        const y = col.value(b);
        if (x === null || x === undefined) return y === null || y === undefined ? 0 : 1;
        if (y === null || y === undefined) return -1;
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * dir;
      });
    }
    return list;
  }, [rows, filter, filterText, sort, columns]);

  const max = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of columns)
      if (c.bar)
        m[c.key] = Math.max(0, ...rows.map((r) => c.value(r)).filter((v): v is number => typeof v === "number"));
    return m;
  }, [rows, columns]);

  const visible = all ? shown : shown.slice(0, limit);

  const toggle = (key: string, numeric?: boolean) => {
    const next: DataTableSort = nextSort(sort, key, numeric);
    if (sortProp === undefined) state.setSort(next);
    onSortChange?.(next);
  };

  return (
    <div className={cn("flex min-w-0 flex-col gap-4", className)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {filterText ? (
          <div className="relative w-full sm:w-72">
            <Label htmlFor={filterId} className="sr-only">
              {filterLabel}
            </Label>
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id={filterId}
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={filterLabel}
              autoComplete="off"
              className="h-9 pl-10"
            />
          </div>
        ) : null}
        <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {shown.length === rows.length
            ? `${rows.length} ${rows.length === 1 ? "row" : "rows"}`
            : `${shown.length} of ${rows.length} rows`}
        </span>
        <CsvButton
          className="ml-auto"
          filename={filename}
          disabled={!shown.length}
          columns={columns.map((c) => c.label)}
          rows={() => shown.map((r) => columns.map((c) => c.value(r) as CsvCell))}
        />
      </div>
      {truncated ? <TruncatedBanner>{truncated.note}</TruncatedBanner> : null}
      {rows.length === 0 ? (
        <EmptyState compact title={empty ?? "No rows."} />
      ) : (
        <div className="min-w-0">
          <Table className="border-separate border-spacing-0">
            <TableCaption className="sr-only">{caption}</TableCaption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {columns.map((c) => {
                  const active = sort?.key === c.key;
                  const Mark = active ? (sort?.dir === "asc" ? ArrowUpIcon : ArrowDownIcon) : ChevronsUpDownIcon;
                  return (
                    <TableHead
                      key={c.key}
                      scope="col"
                      className={cn(c.numeric && "text-right", c.className)}
                      aria-sort={active ? (sort?.dir === "asc" ? "ascending" : "descending") : undefined}
                    >
                      {c.sortable === false ? (
                        c.label
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => toggle(c.key, c.numeric)}
                          className={cn(
                            "h-7 gap-1 px-2 text-xs font-medium text-muted-foreground hover:bg-card hover:text-foreground",
                            c.numeric ? "-mr-1.5 flex-row-reverse" : "-ml-1.5",
                            active && "text-foreground",
                          )}
                        >
                          {c.label}
                          <Mark aria-hidden="true" className={cn("size-3.5", !active && "opacity-40")} />
                        </Button>
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={columns.length} className="py-8 text-center text-muted-foreground">
                    No rows match the filter.
                  </TableCell>
                </TableRow>
              ) : (
                visible.map((r) => {
                  const key = rowKey(r);
                  const picked = selectedRowKey != null && key === selectedRowKey;
                  const clickable = onRowClick && (rowClickable?.(r) ?? true);
                  return (
                    <TableRow
                      key={key}
                      data-state={picked ? "selected" : undefined}
                      onClick={clickable ? rowClickHandler(r, onRowClick) : undefined}
                      className={cn(
                        clickable && "cursor-pointer",
                        "border-0 [&>td]:border-b [&:last-child>td]:border-b-0",
                        picked &&
                          "data-[state=selected]:bg-transparent hover:bg-transparent [&>td]:border-transparent [&>td]:bg-brand-soft [&_[data-slot=progress-meter]]:bg-card forced-colors:outline-2 forced-colors:outline-[Highlight]",
                        rowClassName?.(r),
                      )}
                    >
                      {columns.map((c) => {
                        const v = c.value(r);
                        const content = c.render ? (
                          c.render(r)
                        ) : v === null || v === undefined ? (
                          <span className="text-muted-foreground" title="Not captured">
                            n/a
                          </span>
                        ) : (
                          v
                        );
                        const m = max[c.key];
                        return (
                          <TableCell key={c.key} className={cn(c.numeric && "text-right tabular-nums", c.className)}>
                            {c.bar && typeof v === "number" && m ? (
                              <span className="flex items-center justify-end gap-3">
                                <Bar pct={Math.max(1, (v / m) * 100)} />
                                <span className="min-w-[4.5ch]">{content}</span>
                              </span>
                            ) : (
                              content
                            )}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}
      {shown.length > limit || footnote ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {shown.length > limit ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-ml-1 text-muted-foreground hover:text-foreground"
              onClick={() => setAll(!all)}
            >
              {all ? <ChevronUpIcon aria-hidden="true" /> : <ChevronDownIcon aria-hidden="true" />}
              {all ? `Show the first ${limit}` : `Show all ${shown.length} rows`}
            </Button>
          ) : null}
          {footnote ? <p className="m-0 max-w-[68ch] text-xs text-muted-foreground">{footnote}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/** A link inside a table cell: one line, cut with an ellipsis, the full text in its title. */
export function cellLinkClass(className?: string): string {
  return cn(
    "block max-w-[22rem] truncate font-medium underline-offset-4 hover:underline focus-visible:underline",
    className,
  );
}
