"use client";

import { useMemo } from "react";
import { ChartCard } from "@/components/charts/chart-card";
import { dayToX, UplotChart } from "@/components/charts/uplot-chart";
import { MetricPicker } from "@/components/controls/metric-picker";
import { useMeta } from "@/hooks/use-api";
import { useParam, useSetParams } from "@/hooks/use-params";
import type { Overview } from "@/lib/api";
import { formatDay, formatTick, formatValue, metricKeys, metricLabel, VIEWS } from "@/lib/format";

export function DailyChart({ data }: { data: Overview }) {
  const meta = useMeta();
  const set = useSetParams();
  const metricParam = useParam("metric");

  const dailyMetrics = useMemo(() => metricKeys(data.daily), [data]);
  const metric = metricParam && dailyMetrics.includes(metricParam) ? metricParam : (dailyMetrics[0] ?? VIEWS);

  const chart = useMemo(
    () => ({
      x: data.daily.map((p) => dayToX(p.day)),
      series: [{ label: metricLabel(meta, metric), values: data.daily.map((p) => p.values[metric] ?? null), slot: 1 }],
    }),
    [data, metric, meta],
  );

  const s = data.summary;
  if (!s) return null;
  return (
    <ChartCard
      title="Per day"
      actions={
        dailyMetrics.length > 1 ? (
          <MetricPicker metrics={dailyMetrics} value={metric} onChange={(v) => set({ metric: v })} meta={meta} />
        ) : null
      }
    >
      <UplotChart
        x={chart.x}
        series={chart.series}
        xKind="time"
        formatY={(v) => formatTick(meta, metric, v)}
        formatValue={(v) => formatValue(meta, metric, v)}
        description={`${metricLabel(meta, metric)} per day, ${formatDay(s.from)} to ${formatDay(s.to)}`}
      />
    </ChartCard>
  );
}
