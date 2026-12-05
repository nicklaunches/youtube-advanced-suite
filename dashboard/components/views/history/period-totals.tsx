"use client";

import { DataTable } from "@/components/data/data-table";
import { VideoCell } from "@/components/data/video-cell";
import { SectionCard } from "@/components/layout/section-card";
import { useMeta } from "@/hooks/use-api";
import { useVideoHref } from "@/hooks/use-params";
import type { History } from "@/lib/api";
import { formatValue, metricLabel } from "@/lib/format";

export function PeriodTotals({ data, fileKey }: { data: History; fileKey: string }) {
  const meta = useMeta();
  const videoHref = useVideoHref();
  const metric = data.metric;
  return (
    <SectionCard title="Totals over the period">
      <DataTable
        urlKey="totals"
        caption="Sum over the period per video"
        filename={`${fileKey}-${metric.toLowerCase()}-totals`}
        rows={data.videos}
        rowKey={(r) => r.videoId}
        filterText={(r) => `${r.title ?? ""} ${r.videoId}`}
        filterLabel="Find a video"
        initialSort={{ key: "total", dir: "desc" }}
        limit={10}
        columns={[
          {
            key: "title",
            label: "Video",
            value: (r) => r.title ?? r.videoId,
            render: (r) => (
              <VideoCell
                videoId={r.videoId}
                title={r.title ?? r.videoId}
                href={videoHref(r.videoId)}
                thumbnailVersion={r.thumbnailVersion}
                durationS={r.durationS}
              />
            ),
          },
          { key: "published", label: "Published", value: (r) => r.publishedAt?.slice(0, 10) ?? null },
          {
            key: "total",
            label: `${metricLabel(meta, metric)} (sum)`,
            numeric: true,
            bar: true,
            value: (r) => r.total,
            render: (r) => formatValue(meta, metric, r.total),
          },
        ]}
        footnote="Rate metrics (click-through rate, averages) are added up here only as a ranking aid; read their daily values instead."
      />
    </SectionCard>
  );
}
