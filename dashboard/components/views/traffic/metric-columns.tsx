import type { Column } from "@/components/data/data-table";
import type { Meta, TrafficRow } from "@/lib/api";
import { CTR, duration, formatValue, IMPRESSIONS, VIEWS, WATCH_TIME } from "@/lib/format";

const avgMs = (r: TrafficRow) => (r.views && r.watchTimeMs !== null ? r.watchTimeMs / r.views : null);

/** What a detail table lists, by the detail kind of its rows. */
export const KIND_LABEL: Record<string, string> = {
  search_term: "Search term",
  video: "Video",
  channel: "Channel",
  playlist: "Playlist",
  url: "Site",
  hashtag: "Hashtag",
  other: "Detail",
};

/** Views, watch time, average view duration, impressions and click-through rate, shared by both traffic tables. */
export function metricColumns<R extends TrafficRow>(meta: Meta | null): Column<R>[] {
  return [
    {
      key: "views",
      label: "Views",
      numeric: true,
      bar: true,
      value: (r) => r.views,
      render: (r) => formatValue(meta, VIEWS, r.views),
    },
    {
      key: "watch",
      label: "Watch time",
      numeric: true,
      value: (r) => r.watchTimeMs,
      render: (r) => formatValue(meta, WATCH_TIME, r.watchTimeMs),
    },
    {
      key: "avd",
      label: "Avg view duration",
      numeric: true,
      value: (r) => avgMs(r),
      render: (r) => {
        const a = avgMs(r);
        return a === null ? <span className="text-muted-foreground">n/a</span> : duration(a / 1000);
      },
    },
    {
      key: "impressions",
      label: "Impressions",
      numeric: true,
      value: (r) => r.impressions,
      render: (r) => formatValue(meta, IMPRESSIONS, r.impressions),
    },
    {
      key: "ctr",
      label: "Click-through rate",
      numeric: true,
      value: (r) => r.ctr,
      render: (r) => formatValue(meta, CTR, r.ctr),
    },
  ];
}
