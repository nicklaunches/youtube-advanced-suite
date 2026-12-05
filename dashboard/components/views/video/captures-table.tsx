"use client";

import { DataTable } from "@/components/data/data-table";
import { SectionCard } from "@/components/layout/section-card";
import { useMeta } from "@/hooks/use-api";
import type { VideoPage } from "@/lib/api";
import { formatMoment, formatValue, VIEWS } from "@/lib/format";

export function CapturesTable({ history, videoId }: { history: VideoPage["totalsHistory"]; videoId: string }) {
  const meta = useMeta();
  if (!history.length) return null;
  return (
    <SectionCard title="Captures of this video">
      <DataTable
        urlKey="captures"
        caption="Totals snapshots of this video"
        filename={`${videoId}-captures`}
        rows={[...history].reverse()}
        rowKey={(r) => r.snapshotDate}
        columns={[
          { key: "day", label: "Capture day", value: (r) => r.snapshotDate },
          { key: "at", label: "Captured at", value: (r) => r.capturedAt, render: (r) => formatMoment(r.capturedAt) },
          { key: "run", label: "Run", numeric: true, value: (r) => r.runId },
          {
            key: "views",
            label: "Lifetime views",
            numeric: true,
            value: (r) => r.values[VIEWS] ?? null,
            render: (r) => formatValue(meta, VIEWS, r.values[VIEWS]),
          },
        ]}
      />
    </SectionCard>
  );
}
