"use client";

import { ChartCard } from "@/components/charts/chart-card";
import { type Series, UplotChart } from "@/components/charts/uplot-chart";
import { VideoPicker } from "@/components/controls/video-picker";
import { EmptyState } from "@/components/states/empty-state";
import { useMeta } from "@/hooks/use-api";
import type { History } from "@/lib/api";
import { formatTick, formatValue, metricLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface HistoryPicker {
  max: number;
  onToggle: (id: string) => void;
}

/** The metric per day, one line per selected video, with the video picker beside it unless `picker` is null. */
export function HistoryChart({
  data,
  chart,
  selected,
  slotFor,
  picker,
}: {
  data: History;
  chart: { x: number[]; series: Series[] } | null;
  selected: string[];
  slotFor: Map<string, number>;
  picker: HistoryPicker | null;
}) {
  const meta = useMeta();
  const metric = data.metric;
  return (
    <ChartCard title={`${metricLabel(meta, metric)} per day`}>
      <div className={cn("grid min-w-0 gap-6", picker && "lg:grid-cols-[minmax(0,1fr)_18rem]")}>
        <div className="min-w-0">
          {chart && selected.length ? (
            <UplotChart
              x={chart.x}
              series={chart.series}
              xKind="time"
              formatY={(n) => formatTick(meta, metric, n)}
              formatValue={(n) => formatValue(meta, metric, n)}
              height={300}
              description={`${metricLabel(meta, metric)} per day for ${selected.length === 1 ? "1 video" : `${selected.length} videos`}`}
            />
          ) : picker ? (
            <EmptyState compact title={`Pick up to ${picker.max} videos to plot.`} className="h-[300px]" />
          ) : (
            <EmptyState compact title="No days stored in this period." className="h-[300px]" />
          )}
        </div>
        {picker ? (
          <VideoPicker
            items={data.videos.map((v) => ({
              id: v.videoId,
              title: v.title ?? v.videoId,
              detail: formatValue(meta, metric, v.total),
            }))}
            selected={selected}
            onToggle={picker.onToggle}
            max={picker.max}
            slotOf={(id) => slotFor.get(id)}
          />
        ) : null}
      </div>
    </ChartCard>
  );
}
