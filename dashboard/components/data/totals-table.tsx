"use client";

import { type Column, DataTable } from "@/components/data/data-table";
import { useMeta } from "@/hooks/use-api";
import type { Overview } from "@/lib/api";
import { formatChange, formatMoment, formatValue, metricLabel, periodLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

type Row = { key: string };

/** One row per metric, one column per stored period; with `previous`, the lifetime change since that capture. */
export function TotalsTable({
  totals,
  filename,
  previous,
}: {
  totals: Overview["totals"];
  filename: string;
  previous?: Record<string, number | null> | null;
}) {
  const meta = useMeta();
  const keys = [...new Set(totals.flatMap((t) => Object.keys(t.values)))].sort();
  const ordered = [...totals].sort((a, b) =>
    a.period === "lifetime" ? -1 : b.period === "lifetime" ? 1 : a.period.localeCompare(b.period),
  );
  const lifetime = (key: string) => ordered.find((t) => t.period === "lifetime")?.values[key];
  const columns: Column<Row>[] = [
    { key: "metric", label: "Metric", value: (r) => metricLabel(meta, r.key) },
    ...ordered.map(
      (t): Column<Row> => ({
        key: t.period,
        label: periodLabel(t.period),
        numeric: true,
        value: (r) => t.values[r.key] ?? null,
        render: (r) =>
          r.key in t.values ? (
            <span title={`Captured ${formatMoment(t.capturedAt)}, ${t.rangeStart} to ${t.rangeEnd}`}>
              {formatValue(meta, r.key, t.values[r.key])}
            </span>
          ) : (
            <span className="text-muted-foreground">not captured</span>
          ),
      }),
    ),
  ];
  if (previous)
    columns.push({
      key: "change",
      label: "Change since previous capture",
      numeric: true,
      sortable: false,
      value: (r) => {
        const cur = lifetime(r.key);
        const prev = previous[r.key];
        return cur !== undefined && cur !== null && prev !== undefined && prev !== null ? cur - prev : null;
      },
      render: (r) => {
        const c = formatChange(lifetime(r.key), previous[r.key]);
        return (
          <span
            className={cn(
              c.direction === "up" && "text-up",
              c.direction === "down" && "text-down",
              (c.direction === "flat" || c.direction === "none") && "text-muted-foreground",
            )}
          >
            {c.text}
          </span>
        );
      },
    });
  return (
    <DataTable<Row>
      urlKey="totals"
      caption="Totals per metric and period"
      filename={filename}
      rows={keys.map((key) => ({ key }))}
      rowKey={(r) => r.key}
      limit={100}
      columns={columns}
    />
  );
}
