import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

const COLUMNS = {
  2: "@xl:grid-cols-2",
  3: "@xl:grid-cols-3",
  4: "@4xl:grid-cols-4",
  5: "@4xl:grid-cols-5",
  6: "@4xl:grid-cols-6",
} as const;

export interface StatStripProps extends ComponentProps<"dl"> {
  /** Tiles per row once the strip is wide enough; narrower strips show three, two, then one per row. */
  columns?: keyof typeof COLUMNS;
}

/**
 * Headline figures in one card, split by hairlines. Holds `StatStripItem`s. The tiles follow the strip's own width (a
 * container query), not the window's, so a strip in a narrow card stacks the same way as one on a phone.
 */
export function StatStrip({ columns = 4, className, ...props }: StatStripProps) {
  return (
    <div
      data-slot="stat-strip"
      className={cn(
        "@container min-w-0 overflow-hidden rounded-lg border bg-card text-card-foreground shadow-card",
        className,
      )}
    >
      <dl
        className={cn(
          "m-0 -mr-px -mb-px grid min-w-0 grid-cols-1 @xs:grid-cols-2",
          columns > 2 && "@xl:grid-cols-3",
          COLUMNS[columns],
        )}
        {...props}
      />
    </div>
  );
}

export interface StatStripItemProps extends Omit<ComponentProps<"div">, "children"> {
  label: ReactNode;
  value: ReactNode;
  /** Usually an `IconTile`, shown at the top right. */
  icon?: ReactNode;
  /** Usually a soft `Badge` with an arrow and a sign, so colour is never the only cue. */
  change?: ReactNode;
  note?: ReactNode;
}

/** One figure of a `StatStrip`: label, value, and optional icon, change and note. */
export function StatStripItem({ label, value, icon, change, note, className, ...props }: StatStripItemProps) {
  return (
    <div
      data-slot="stat-strip-item"
      className={cn("flex min-w-0 flex-col gap-2 p-4 shadow-[inset_-1px_-1px_0_0_var(--border)] @xl:p-5", className)}
      {...props}
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <dt className="line-clamp-2 min-w-0 text-sm text-muted-foreground">{label}</dt>
        {icon}
      </div>
      <dd className="m-0 font-display text-2xl leading-tight font-semibold tracking-tight tabular-nums @xl:text-3xl">
        {value}
      </dd>
      {change || note ? (
        <dd className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {change}
          {note}
        </dd>
      ) : null}
    </div>
  );
}

/**
 * Headline figures as a dense list in one card: two columns once the list is 48rem wide (a container query), one below,
 * so it reads the same in a narrow card as on a phone. An odd last figure spans both columns. Holds `StatListItem`s.
 */
export function StatList({ className, ...props }: ComponentProps<"dl">) {
  return (
    <div
      data-slot="stat-list"
      className={cn(
        "@container min-w-0 overflow-hidden rounded-lg border bg-card text-card-foreground shadow-card",
        className,
      )}
    >
      <dl
        className="m-0 -mr-px -mb-px grid min-w-0 grid-cols-1 @3xl:grid-cols-2 @3xl:[&>:last-child:nth-child(odd)]:col-span-2"
        {...props}
      />
    </div>
  );
}

/**
 * One row of a `StatList`: icon, label with its note (a line of text or a thin meter) beneath, value, change. In a list
 * narrower than 28rem the change moves under the value, so the label keeps its room.
 */
export function StatListItem({ label, value, icon, change, note, className, ...props }: StatStripItemProps) {
  const stack = change ? "row-span-2 @md:row-span-1" : "";
  return (
    <div
      data-slot="stat-list-item"
      className={cn(
        "grid min-h-15 min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 shadow-[inset_-1px_-1px_0_0_var(--border)] @md:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:px-5",
        change && "[&>[data-slot=icon-tile]]:row-span-2 @md:[&>[data-slot=icon-tile]]:row-span-1",
        className,
      )}
      {...props}
    >
      {icon}
      <dt className={cn("col-start-2 flex min-w-0 flex-col text-sm text-muted-foreground", stack)}>
        <span className="truncate">{label}</span>
        {note ? <div className="min-w-0 truncate text-xs">{note}</div> : null}
      </dt>
      <dd className="col-start-3 m-0 justify-self-end font-display text-xl leading-none font-semibold tracking-tight whitespace-nowrap tabular-nums">
        {value}
      </dd>
      {change ? (
        <dd className="col-start-3 m-0 flex justify-end @md:col-start-4 @md:row-start-1 @md:min-w-[4.75rem]">
          {change}
        </dd>
      ) : null}
    </div>
  );
}
