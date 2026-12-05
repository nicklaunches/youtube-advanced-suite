"use client";

import { type Column, DataTable } from "@/components/data/data-table";
import { SectionCard } from "@/components/layout/section-card";
import { useMeta } from "@/hooks/use-api";
import type { History } from "@/lib/api";
import { formatDay, formatValue, metricLabel } from "@/lib/format";

type DayRow = { day: string; i: number };

export function DailyTable({
  data,
  selected,
  fileKey,
  title = "Per day, plotted videos",
}: {
  data: History;
  selected: string[];
  fileKey: string;
  title?: string;
}) {
  const meta = useMeta();
  const metric = data.metric;
  const rows: DayRow[] = data.days.map((day, i) => ({ day, i })).reverse();
  const columns: Column<DayRow>[] = [
    { key: "day", label: "Day", value: (r) => r.day, render: (r) => formatDay(r.day) },
    ...selected.map((vid): Column<DayRow> => {
      const row = data.videos.find((v) => v.videoId === vid);
      return {
        key: vid,
        label: row?.title ?? vid,
        numeric: true,
        value: (r) => row?.values[r.i] ?? null,
        render: (r) => formatValue(meta, metric, row?.values[r.i]),
      };
    }),
  ];
  return (
    <SectionCard title={title}>
      <DataTable<DayRow>
        urlKey="daily"
        caption={`${metricLabel(meta, metric)} per day for the plotted videos`}
        filename={`${fileKey}-${metric.toLowerCase()}-daily`}
        rows={rows}
        rowKey={(r) => r.day}
        limit={14}
        initialSort={{ key: "day", dir: "desc" }}
        columns={columns}
      />
    </SectionCard>
  );
}
