"use client";

import type { ReactNode } from "react";
import { ChipPicker } from "@/components/controls/chip-picker";
import { type Column, DataTable } from "@/components/data/data-table";
import { VideoCell } from "@/components/data/video-cell";
import { SectionCard } from "@/components/layout/section-card";
import { NotCaptured } from "@/components/states/not-captured";
import { useMeta } from "@/hooks/use-api";
import { useParam, useSetParams, useVideoHref } from "@/hooks/use-params";
import type { Check, DetailTables, TrafficDetail, TrafficRow } from "@/lib/api";
import type { CheckedContext } from "@/lib/checks";
import { sourceLabel } from "@/lib/format";
import { tableParam } from "@/lib/url-state";
import { KIND_LABEL, metricColumns } from "./metric-columns";
import { SourcesTable } from "./sources-table";

/** Another source's details: the column sort stays, the filter text and "Show all" of the last source go. */
const pickSource = (source: string) => ({
  source,
  [tableParam("details", "q")]: null,
  [tableParam("details", "all")]: null,
});

export interface SourcesAndDetailsProps {
  sources: TrafficRow[];
  details: DetailTables;
  /** Shown above the detail table, for example how channel-wide sums were made. */
  detailNote?: string;
  filePrefix: string;
  /** Adds the "Videos" column: the detail rows are sums over the channel's videos. */
  sumsNote?: boolean;
  checks?: { sources: Check | null; details: Check | null };
  context?: CheckedContext;
}

/** The source types table and, below it, the detail table of the source picked in `?source=`. */
export function SourcesAndDetails({
  sources,
  details,
  detailNote,
  filePrefix,
  sumsNote,
  checks,
  context,
}: SourcesAndDetailsProps) {
  const meta = useMeta();
  const videoHref = useVideoHref();
  const set = useSetParams();
  const sourceParam = useParam("source");
  const withDetails = Object.keys(details).filter((k) => details[k]?.rows.length);
  const source =
    sourceParam && withDetails.includes(sourceParam)
      ? sourceParam
      : (withDetails.find((k) => k === "YT_SEARCH") ?? withDetails[0] ?? null);
  const table = source ? details[source] : null;
  const byViews = [...sources].sort((a, b) => (b.views ?? -1) - (a.views ?? -1)).map((r) => r.sourceType);
  const pickOrder = [
    ...byViews.filter((k) => withDetails.includes(k)),
    ...withDetails.filter((k) => !byViews.includes(k)),
  ];
  const kind = table?.rows[0]?.detailKind ?? "other";

  const detailLabel = (r: TrafficDetail): ReactNode =>
    r.detailKind === "video" && r.videoKnown ? (
      <VideoCell
        videoId={r.detail}
        title={r.label ?? r.detail}
        href={videoHref(r.detail)}
        thumbnailVersion={r.thumbnailVersion}
        durationS={r.durationS}
      />
    ) : (
      (r.label ?? r.detail)
    );

  const detailCols: Column<TrafficDetail>[] = [
    { key: "detail", label: KIND_LABEL[kind] ?? "Detail", value: (r) => r.label ?? r.detail, render: detailLabel },
    ...metricColumns<TrafficDetail>(meta),
    ...(sumsNote
      ? [{ key: "videos", label: "Videos", numeric: true, value: (r: TrafficDetail) => r.videos ?? null }]
      : []),
  ];

  return (
    <>
      <SectionCard title="Traffic source types">
        {sources.length ? (
          <div className="flex flex-col gap-3">
            <SourcesTable
              meta={meta}
              sources={sources}
              withDetails={withDetails}
              selected={source}
              onSelect={(s) => set(pickSource(s))}
              filename={`${filePrefix}-traffic-sources`}
            />
            <p className="m-0 text-xs text-muted-foreground">
              Average view duration is watch time divided by views. Pick a source with details to see them below.
            </p>
          </div>
        ) : (
          <NotCaptured
            what="No traffic source table stored for this scope and period."
            check={checks?.sources}
            section="traffic_sources"
            {...(context ? { context } : {})}
          />
        )}
      </SectionCard>
      <SectionCard
        title={source ? `Details: ${sourceLabel(meta, source)}` : "Details"}
        description={detailNote}
        actions={
          withDetails.length ? (
            <ChipPicker
              label="Source"
              value={source ?? ""}
              options={pickOrder.map((k) => ({ value: k, label: sourceLabel(meta, k) }))}
              onChange={(v) => set(pickSource(v))}
              moreName="more sources"
              listLabel="Sources"
              searchLabel="Find a source"
              emptyText="No source matches"
            />
          ) : null
        }
      >
        {table ? (
          <DataTable<TrafficDetail>
            urlKey="details"
            key={source}
            caption={`Details of ${source ? sourceLabel(meta, source) : "the source"}`}
            filename={`${filePrefix}-${(source ?? "details").toLowerCase()}`}
            rows={table.rows}
            rowKey={(r) => r.detail}
            columns={detailCols}
            initialSort={{ key: "views", dir: "desc" }}
            filterText={(r) => `${r.label ?? ""} ${r.detail}`}
            filterLabel={kind === "search_term" ? "Filter search terms" : "Filter"}
            truncated={table.truncated ? {} : null}
          />
        ) : (
          <NotCaptured
            what="No detail tables stored (search terms, suggesting videos, sites)."
            check={checks?.details}
            section="traffic_details"
            {...(context ? { context } : {})}
          />
        )}
      </SectionCard>
    </>
  );
}
