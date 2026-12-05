"use client";

import { CalendarIcon, GitCompareArrowsIcon } from "lucide-react";
import { useMemo } from "react";
import { ChartCard } from "@/components/charts/chart-card";
import { type Marker, type Series, UplotChart } from "@/components/charts/uplot-chart";
import { ComboboxSelect } from "@/components/controls/combobox-select";
import { useSetParams } from "@/hooks/use-params";
import type { RetentionCurve, RetentionSnapshot } from "@/lib/api";
import { formatDay, formatNumber } from "@/lib/format";
import { interpolate, keyPoints, positionFormat } from "./curve";

/** The curve of the capture in `?snapshot=`, with the one in `?compare=` dashed over it. */
export function CurveCard({
  curve,
  compare,
  snapshots,
}: {
  curve: RetentionCurve;
  compare: RetentionCurve | null;
  snapshots: RetentionSnapshot[];
}) {
  const set = useSetParams();
  const chart = useMemo(() => {
    const xs = curve.points.map((p) => p.position);
    const series: Series[] = [
      { label: `Captured ${formatDay(curve.snapshotDate)}`, values: curve.points.map((p) => p.pct), slot: 1 },
    ];
    if (compare)
      series.push({
        label: `Captured ${formatDay(compare.snapshotDate)}`,
        values: xs.map((x) => interpolate(compare.points, x)),
        slot: 2,
        dashed: true,
      });
    const markers: Marker[] = keyPoints(curve)
      .filter((k) => k.key !== "start" && k.key !== "end")
      .map((k) => ({ x: k.at, label: k.key === "30s" ? "30 s" : "half" }));
    return { xs, series, markers };
  }, [curve, compare]);
  const snapOptions = snapshots.map((s) => ({ value: s.snapshotDate, label: formatDay(s.snapshotDate) }));

  return (
    <ChartCard
      title="Share of viewers still watching"
      description={
        snapshots.length < 2
          ? "One capture stored; a comparison appears after the next one."
          : compare
            ? `Solid line: capture of ${formatDay(curve.snapshotDate)}. Dashed line: capture of ${formatDay(compare.snapshotDate)}, for comparison.`
            : undefined
      }
      actions={
        snapshots.length > 1 ? (
          <>
            <ComboboxSelect
              label="Capture"
              icon={CalendarIcon}
              value={curve.snapshotDate}
              options={snapOptions}
              onChange={(s) => set({ snapshot: s })}
              listLabel="Captures"
              searchLabel="Find a capture date"
              emptyText="No capture matches"
            />
            <ComboboxSelect
              label="Compare with"
              icon={GitCompareArrowsIcon}
              value={compare?.snapshotDate ?? ""}
              options={[{ value: "", label: "None" }, ...snapOptions.filter((o) => o.value !== curve.snapshotDate)]}
              onChange={(s) => set({ compare: s || null })}
              listLabel="Captures to compare with"
              searchLabel="Find a capture date"
              emptyText="No capture matches"
            />
          </>
        ) : null
      }
    >
      <UplotChart
        x={chart.xs}
        series={chart.series}
        markers={chart.markers}
        xKind="linear"
        formatX={positionFormat(curve)}
        formatY={(n) => `${formatNumber(n, 0)}%`}
        yMin={0}
        description={`Audience retention curve, ${curve.points.length} points, from ${formatNumber(curve.points[0]?.pct, 1)}% at the start to ${formatNumber(curve.points.at(-1)?.pct, 1)}% at the end`}
      />
      {curve.identifiedBy !== "explore_type" ? (
        <p className="mt-3 mb-0 text-xs text-muted-foreground">
          This curve was recognised by its shape, not by Studio&apos;s own label.
        </p>
      ) : null}
    </ChartCard>
  );
}
