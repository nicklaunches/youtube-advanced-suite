"use client";

import { useMemo } from "react";
import { ChartCard } from "@/components/charts/chart-card";
import { dayToX, UplotChart } from "@/components/charts/uplot-chart";
import { MetricPicker } from "@/components/controls/metric-picker";
import { PeriodPicker } from "@/components/controls/period-picker";
import { NotCaptured } from "@/components/states/not-captured";
import { useMeta } from "@/hooks/use-api";
import { useParam, useSetParams } from "@/hooks/use-params";
import { usePeriod } from "@/hooks/use-period";
import type { VideoPage } from "@/lib/api";
import { formatTick, formatValue, metricKeys, metricLabel, VIEWS } from "@/lib/format";
import { periodDays } from "@/lib/period";

/** The video endpoint returns every stored day; the period is applied here. */
export function DailyChart({ data }: { data: VideoPage }) {
  const meta = useMeta();
  const set = useSetParams();
  const period = usePeriod(0);
  const metricParam = useParam("metric");

  const range = useMemo(() => periodDays(period, data.span), [data, period]);

  const daily = useMemo(
    () => data.daily.filter((p) => !range || (p.day >= range.from && p.day <= range.to)),
    [data, range],
  );
  const dailyMetrics = useMemo(() => metricKeys(data.daily), [data]);
  const metric = metricParam && dailyMetrics.includes(metricParam) ? metricParam : (dailyMetrics[0] ?? VIEWS);
  const chart = useMemo(
    () => ({
      x: daily.map((p) => dayToX(p.day)),
      series: [{ label: metricLabel(meta, metric), values: daily.map((p) => p.values[metric] ?? null), slot: 1 }],
    }),
    [daily, metric, meta],
  );

  return (
    <ChartCard
      title="Per day"
      actions={
        dailyMetrics.length ? (
          <>
            <MetricPicker metrics={dailyMetrics} value={metric} onChange={(m) => set({ metric: m })} meta={meta} />
            <PeriodPicker fallback={0} range={range} bounds={data.span} />
          </>
        ) : null
      }
    >
      {daily.length ? (
        <UplotChart
          x={chart.x}
          series={chart.series}
          xKind="time"
          formatY={(n) => formatTick(meta, metric, n)}
          formatValue={(n) => formatValue(meta, metric, n)}
          description={`${metricLabel(meta, metric)} per day for this video`}
        />
      ) : (
        <NotCaptured
          what="No per-day numbers stored for this video in this period."
          check={data.checks?.daily}
          section="daily"
          context={{ publishedAt: data.video.publishedAt }}
        />
      )}
    </ChartCard>
  );
}
