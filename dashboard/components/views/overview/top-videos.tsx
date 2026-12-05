"use client";

import { DataTable } from "@/components/data/data-table";
import { KindBadge } from "@/components/data/kind-badge";
import { VideoCell } from "@/components/data/video-cell";
import { SectionCard } from "@/components/layout/section-card";
import { useMeta } from "@/hooks/use-api";
import { useVideoHref } from "@/hooks/use-params";
import type { Overview, TopVideo } from "@/lib/api";
import { anyKnownKind, formatValue, IMPRESSIONS, knownKind, VIEWS, WATCH_TIME } from "@/lib/format";

export function TopVideos({ data, fileKey }: { data: Overview; fileKey: string }) {
  const meta = useMeta();
  const videoHref = useVideoHref();
  return (
    <SectionCard title="Top videos in this period">
      <DataTable<TopVideo>
        urlKey="top"
        caption="Videos ranked by views in the period"
        filename={`${fileKey}-top-videos-${data.range?.from ?? ""}-${data.range?.to ?? ""}`}
        rows={data.topVideos}
        rowKey={(r) => r.videoId}
        filterText={(r) => `${r.title ?? ""} ${r.videoId}`}
        filterLabel="Find a video"
        initialSort={{ key: "views", dir: "desc" }}
        limit={10}
        empty="No per-video numbers stored for this period."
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
          ...(anyKnownKind(data.topVideos)
            ? [
                {
                  key: "kind",
                  label: "Kind",
                  value: (r: TopVideo) => knownKind(r.kind),
                  render: (r: TopVideo) => <KindBadge kind={r.kind} />,
                },
              ]
            : []),
          { key: "published", label: "Published", value: (r) => r.publishedAt?.slice(0, 10) ?? null },
          {
            key: "views",
            label: "Views",
            numeric: true,
            bar: true,
            value: (r) => r.values[VIEWS] ?? null,
            render: (r) => formatValue(meta, VIEWS, r.values[VIEWS]),
          },
          {
            key: "watch",
            label: "Watch time",
            numeric: true,
            value: (r) => r.values[WATCH_TIME] ?? null,
            render: (r) => formatValue(meta, WATCH_TIME, r.values[WATCH_TIME]),
          },
          {
            key: "impressions",
            label: "Impressions",
            numeric: true,
            value: (r) => r.values[IMPRESSIONS] ?? null,
            render: (r) => formatValue(meta, IMPRESSIONS, r.values[IMPRESSIONS]),
          },
          {
            key: "likes",
            label: "Likes",
            numeric: true,
            value: (r) => r.values.RATINGS_LIKES ?? null,
            render: (r) => formatValue(meta, "RATINGS_LIKES", r.values.RATINGS_LIKES),
          },
        ]}
      />
    </SectionCard>
  );
}
