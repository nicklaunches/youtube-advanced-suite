"use client";

import { useMemo, useRef } from "react";
import { dayToX, type Series } from "@/components/charts/uplot-chart";
import { MetricPicker } from "@/components/controls/metric-picker";
import { PeriodPicker } from "@/components/controls/period-picker";
import { PageHeader } from "@/components/layout/page-header";
import { ChannelGate } from "@/components/states/channel-gate";
import { NotCaptured } from "@/components/states/not-captured";
import { ViewError } from "@/components/states/view-error";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { useApi, useMeta } from "@/hooks/use-api";
import { useParam, useSetParams } from "@/hooks/use-params";
import { usePeriod } from "@/hooks/use-period";
import { type Channel, enc, type History, qs } from "@/lib/api";
import type { CaptureTarget } from "@/lib/capture-run";
import { formatDay, formatNumber, VIEWS } from "@/lib/format";
import { channelKey } from "@/lib/nav";
import { CaptureLog } from "./capture-log";
import { DailyTable } from "./daily-table";
import { HistoryChart } from "./history-chart";
import { PeriodTotals } from "./period-totals";

const MAX_LINES = 8;
const SKELETON = <ViewSkeleton variant="chart-table" />;
const TITLE = "History";
const DESCRIPTION = "One metric per day across the channel's videos.";

export function HistoryView() {
  return <ChannelGate skeleton={SKELETON}>{(channel) => <ChannelHistory channel={channel} />}</ChannelGate>;
}

/** Keeps each plotted video on the chart slot it got first; a newly added video takes the lowest free slot. */
function useStableSlots(selected: string[]): Map<string, number> {
  const slots = useRef(new Map<string, number>());
  return useMemo(() => {
    const next = new Map<string, number>();
    for (const vid of selected) {
      const kept = slots.current.get(vid);
      if (kept !== undefined) next.set(vid, kept);
    }
    const used = new Set(next.values());
    for (const vid of selected) {
      if (next.has(vid)) continue;
      let s = 1;
      while (used.has(s)) s++;
      next.set(vid, s);
      used.add(s);
    }
    slots.current = next;
    return next;
  }, [selected]);
}

function ChannelHistory({ channel }: { channel: Channel }) {
  const meta = useMeta();
  const set = useSetParams();
  const period = usePeriod(90);
  const metricParam = useParam("metric");
  const videosParam = useParam("videos");

  const { data, error, loading } = useApi<History>(
    `/api/channels/${enc(channel.id)}/history${qs({ metric: metricParam ?? VIEWS, ...period.query, limit: 500 })}`,
  );

  const all = data?.videos ?? [];
  const known = useMemo(() => new Set(all.map((v) => v.videoId)), [all]);
  const selected = useMemo(() => {
    const ids = videosParam
      ? videosParam.split(",").filter((x) => known.has(x))
      : all.slice(0, 5).map((v) => v.videoId);
    return ids.slice(0, MAX_LINES);
  }, [videosParam, all, known]);
  const slotFor = useStableSlots(selected);

  const chart = useMemo(() => {
    if (!data) return null;
    const series: Series[] = selected.map((vid, i) => {
      const row = data.videos.find((v) => v.videoId === vid);
      return { label: row?.title ?? vid, values: row?.values ?? [], slot: slotFor.get(vid) ?? i + 1 };
    });
    return { x: data.days.map(dayToX), series };
  }, [data, selected, slotFor]);

  if (error) return <ViewError title={TITLE} description={DESCRIPTION} error={error} />;
  if (loading || !data) return SKELETON;

  const toggle = (vid: string) => {
    const next = selected.includes(vid) ? selected.filter((x) => x !== vid) : [...selected, vid];
    set({ videos: next.slice(-MAX_LINES).join(",") || null });
  };
  const range = data.days.length ? { from: data.days[0] as string, to: data.days.at(-1) as string } : null;
  const key = channelKey(channel);

  return (
    <>
      <PageHeader
        title={TITLE}
        facts={[
          "one metric per day",
          `${formatNumber(all.length)} videos`,
          range ? `${formatDay(range.from)} to ${formatDay(range.to)}` : null,
        ]}
        actions={
          <>
            <MetricPicker metrics={data.metrics} value={data.metric} onChange={(m) => set({ metric: m })} meta={meta} />
            <PeriodPicker fallback={90} range={range} bounds={data.span} />
          </>
        }
      />

      {!all.length ? (
        <NotCaptured
          what="No per-day numbers stored for this channel's videos."
          capture={{ channelId: channel.id, channelKey: key }}
          check={data.check}
          section="daily"
        />
      ) : (
        <>
          <HistoryChart
            data={data}
            chart={chart}
            selected={selected}
            slotFor={slotFor}
            picker={{ max: MAX_LINES, onToggle: toggle }}
          />
          <DailyTable data={data} selected={selected} fileKey={key} />
          <PeriodTotals data={data} fileKey={key} />
        </>
      )}

      <CaptureLog channel={channel} />
    </>
  );
}

/**
 * The video's History tab: the History view's chart and per-day table for this one video, with the metric and period
 * controls but no video picker.
 */
export function VideoHistoryTab({
  channelId,
  videoId,
  captureTarget,
}: {
  channelId: string;
  videoId: string;
  captureTarget: CaptureTarget;
}) {
  const meta = useMeta();
  const set = useSetParams();
  const period = usePeriod(90);
  const metricParam = useParam("metric");
  const { data, error, loading } = useApi<History>(
    `/api/channels/${enc(channelId)}/history${qs({ metric: metricParam ?? VIEWS, ...period.query, videos: videoId, limit: 1 })}`,
  );
  const selected = useMemo(() => [videoId], [videoId]);
  const slotFor = useMemo(() => new Map([[videoId, 1]]), [videoId]);
  const row = data?.videos.find((v) => v.videoId === videoId) ?? null;
  const chart = useMemo(
    () =>
      data && row
        ? { x: data.days.map(dayToX), series: [{ label: row.title ?? videoId, values: row.values, slot: 1 }] }
        : null,
    [data, row, videoId],
  );

  if (error) return <ViewError title={TITLE} error={error} />;
  if (loading || !data) return SKELETON;

  const range = data.days.length ? { from: data.days[0] as string, to: data.days.at(-1) as string } : null;
  return (
    <>
      <PageHeader
        title={TITLE}
        facts={["one metric per day", range ? `${formatDay(range.from)} to ${formatDay(range.to)}` : null]}
        actions={
          <>
            <MetricPicker metrics={data.metrics} value={data.metric} onChange={(m) => set({ metric: m })} meta={meta} />
            <PeriodPicker fallback={90} range={range} bounds={data.span} />
          </>
        }
      />
      {!row ? (
        <NotCaptured
          what="No per-day numbers stored for this video in this period."
          capture={captureTarget}
          check={data.check}
          section="daily"
        />
      ) : (
        <>
          <HistoryChart data={data} chart={chart} selected={selected} slotFor={slotFor} picker={null} />
          <DailyTable data={data} selected={selected} fileKey={videoId} title="Per day" />
        </>
      )}
    </>
  );
}
