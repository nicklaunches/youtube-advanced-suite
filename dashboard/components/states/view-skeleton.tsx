import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * `cards-chart-table` is Overview, `chart-table` a chart over a table (History, a video's retention), `table` two table
 * cards (Traffic, the retention video list), `grid` the Video view, `audience` the Audience view and `comments` the
 * Comments view.
 */
export type ViewSkeletonVariant = "cards-chart-table" | "chart-table" | "table" | "grid" | "audience" | "comments";

const n = (count: number) => Array.from({ length: count }, (_, i) => i);

function CardShell({ className, children }: { className?: string; children: ReactNode }) {
  return <Card className={cn("min-w-0 gap-5 px-4 py-5 sm:px-6 sm:py-6", className)}>{children}</Card>;
}

/** Placeholder rows for a table that is loading inside a card that is already on screen. */
export function RowsSkeleton({ rows = 3, label = "Loading..." }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-1">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-10 w-full bg-inset" />
      {n(rows).map((i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

/** A caption over a control, as in every header row. */
function Control({ className }: { className?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Skeleton className="h-4 w-14" />
      <Skeleton className={cn("h-9 w-36 rounded-full", className)} />
    </div>
  );
}

function CardTitle({ control = true }: { control?: boolean }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <Skeleton className="h-6 w-44" />
      {control ? <Control /> : null}
    </div>
  );
}

function GroupTitle() {
  return (
    <div className="flex flex-col gap-1.5 px-1">
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-4 w-80 max-w-full" />
    </div>
  );
}

/** Comment rows: an initials tile beside the name, the text and the counts. */
export function CommentRowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col divide-y">
      {n(rows).map((i) => (
        <div key={i} className="flex gap-3 py-4 first:pt-0 last:pb-0">
          <Skeleton className="size-8 shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-40 max-w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-52 max-w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

function CommentsBlocks() {
  return (
    <>
      <HeadlineBlock items={3} />
      <CardShell>
        <CardTitle control={false} />
        <div className="flex flex-wrap items-end gap-3">
          <Control className="w-full sm:w-72" />
          <Control className="w-52" />
          <Control className="w-56" />
        </div>
        <CommentRowsSkeleton rows={5} />
      </CardShell>
    </>
  );
}

/** The headline list: one column, two from 48rem of its own width, as `StatList`. */
function HeadlineBlock({ items = 6 }: { items?: number }) {
  return (
    <div className="flex flex-col gap-4">
      <GroupTitle />
      <div className="@container overflow-hidden rounded-lg border bg-card shadow-card">
        <div className="-mr-px -mb-px grid grid-cols-1 @3xl:grid-cols-2 @3xl:[&>:last-child:nth-child(odd)]:col-span-2">
          {n(items).map((i) => (
            <div
              key={i}
              className="flex min-h-15 items-center gap-3 px-4 py-3 shadow-[inset_-1px_-1px_0_0_var(--border)] sm:px-5"
            >
              <Skeleton className="size-8 shrink-0" />
              <Skeleton className="h-4 w-28" />
              <Skeleton className="ml-auto h-5 w-20" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ChartArea({ height = "h-[260px]" }: { height?: string }) {
  return (
    <div className={cn("relative w-full overflow-hidden rounded-sm", height)}>
      <div className="absolute inset-0 flex flex-col justify-between py-2">
        {n(5).map((i) => (
          <div key={i} className="border-t border-dashed" />
        ))}
      </div>
      <Skeleton className="absolute inset-x-0 bottom-0 h-3/5 rounded-none rounded-t-lg bg-brand-soft" />
    </div>
  );
}

function ChartBlock() {
  return (
    <CardShell>
      <CardTitle />
      <ChartArea />
    </CardShell>
  );
}

/** Overview's chart with the views statement beside it from `xl`. */
function ChartAccentBlock() {
  return (
    <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]">
      <ChartBlock />
      <div className="flex min-h-56 flex-col gap-6 rounded-lg bg-brand-soft p-6">
        <Skeleton className="h-6 w-56 max-w-full rounded-full bg-card/60" />
        <Skeleton className="h-12 w-full bg-card/60" />
        <div className="mt-auto flex flex-col gap-4">
          <Skeleton className="h-6 w-full bg-card/60" />
          <Skeleton className="h-6 w-full bg-card/60" />
        </div>
      </div>
    </div>
  );
}

function TableRows({ rows }: { rows: number }) {
  return (
    <div className="flex flex-col gap-1">
      <Skeleton className="h-10 w-full bg-inset" />
      {n(rows).map((i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

function TableBlock({ rows = 6, control = false }: { rows?: number; control?: boolean }) {
  return (
    <CardShell>
      <CardTitle control={control} />
      <div className="flex flex-wrap items-center gap-3">
        <Skeleton className="h-9 w-full rounded-full sm:w-72" />
        <Skeleton className="ml-auto h-9 w-36 rounded-full" />
      </div>
      <TableRows rows={rows} />
    </CardShell>
  );
}

function AudienceBlocks() {
  return (
    <>
      <CardShell>
        <CardTitle control={false} />
        <div className="grid gap-3 sm:grid-cols-3">
          {n(3).map((i) => (
            <Skeleton key={i} className="h-16 w-full bg-inset" />
          ))}
        </div>
        <ChartArea height="h-[220px]" />
      </CardShell>
      <CardShell>
        <CardTitle control={false} />
        <Skeleton className="h-9 w-72 max-w-full rounded-full" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] gap-4">
          {n(4).map((i) => (
            <div key={i} className="flex flex-col gap-4 rounded-sm bg-inset p-4 sm:p-5">
              <Skeleton className="h-5 w-40 bg-card" />
              {n(4).map((j) => (
                <Skeleton key={j} className="h-12 w-full bg-card" />
              ))}
            </div>
          ))}
        </div>
      </CardShell>
    </>
  );
}

/**
 * A placeholder shaped like the view that is loading. It is pre-rendered into the exported HTML as the Suspense
 * fallback, so it stays plain markup: no Radix component, no style attribute.
 */
export function ViewSkeleton({ variant = "chart-table" }: { variant?: ViewSkeletonVariant }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className="flex flex-col gap-6">
      <span className="sr-only">Loading...</span>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 px-1 pt-1 sm:pt-2" aria-hidden="true">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-48 max-w-full" />
          <div className="flex flex-wrap gap-1.5">
            <Skeleton className="h-6 w-24 rounded-full" />
            <Skeleton className="h-6 w-20 rounded-full" />
            <Skeleton className="h-6 w-32 rounded-full" />
          </div>
        </div>
        <Control className="w-[26rem] max-w-full" />
      </div>
      <div className="flex flex-col gap-6" aria-hidden="true">
        {variant === "cards-chart-table" ? (
          <>
            <HeadlineBlock />
            <ChartAccentBlock />
            <TableBlock />
          </>
        ) : variant === "chart-table" ? (
          <>
            <ChartBlock />
            <TableBlock />
          </>
        ) : variant === "grid" ? (
          <>
            <TableBlock rows={4} />
            <ChartBlock />
            <div className="grid gap-4 2xl:grid-cols-2">
              <TableBlock rows={4} />
              <TableBlock rows={4} />
            </div>
          </>
        ) : variant === "audience" ? (
          <AudienceBlocks />
        ) : variant === "comments" ? (
          <CommentsBlocks />
        ) : (
          <>
            <TableBlock rows={5} />
            <TableBlock rows={5} control />
          </>
        )}
      </div>
    </div>
  );
}
