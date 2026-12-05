"use client";

import { DataTable } from "@/components/data/data-table";
import { VideoCell } from "@/components/data/video-cell";
import { SectionCard } from "@/components/layout/section-card";
import { useMeta } from "@/hooks/use-api";
import { useVideoHref } from "@/hooks/use-params";
import type { ChannelViewerCard, Overview } from "@/lib/api";
import { cardPeriodLabel, formatDay, formatValue, metricLabel } from "@/lib/format";

const pointDay = (r: ChannelViewerCard) => (r.latest ? new Date(r.latest.x).toISOString().slice(0, 10) : null);

export function ViewerCardsTable({ data, fileKey }: { data: Overview; fileKey: string }) {
  const meta = useMeta();
  const videoHref = useVideoHref();
  if (!data.viewerCards.length) return null;
  return (
    <SectionCard
      title="Viewers, from Studio's insight cards"
      description="Unique, new and returning viewers are not in the numbers above: Studio's analytics query does not return them for a chosen range. Where a video's insight card plots one, this is the newest point on that card, for the card's own period, as captured. The values are per video and are not added up."
    >
      <DataTable<ChannelViewerCard>
        urlKey="cards"
        caption="Newest point of each viewer card, per video"
        filename={`${fileKey}-viewer-cards`}
        rows={data.viewerCards}
        rowKey={(r) => `${r.videoId}-${r.metric}`}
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
          { key: "metric", label: "Card", value: (r) => metricLabel(meta, r.metric) },
          { key: "period", label: "Card period", value: (r) => cardPeriodLabel(r.timePeriod) },
          {
            key: "day",
            label: "Point",
            value: pointDay,
            render: (r) => (r.latest ? formatDay(pointDay(r)) : "none"),
          },
          {
            key: "value",
            label: "Value",
            numeric: true,
            value: (r) => r.latest?.y ?? null,
            render: (r) => formatValue(meta, r.metric, r.latest?.y ?? null),
          },
          { key: "captured", label: "Captured", value: (r) => r.snapshotDate },
        ]}
      />
    </SectionCard>
  );
}
