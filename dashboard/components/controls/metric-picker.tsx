"use client";

import type { Meta } from "@/lib/api";
import { CTR, IMPRESSIONS, metricLabel, shortMetricLabel, VIEWS, WATCH_TIME } from "@/lib/format";
import { ChipPicker } from "./chip-picker";

/** The metrics people switch between most, shown as chips in this order when the chart has them. */
const COMMON = [VIEWS, WATCH_TIME, IMPRESSIONS, CTR];

export interface MetricPickerProps {
  /** The metric keys the chart can show. */
  metrics: string[];
  value: string;
  onChange: (metric: string) => void;
  meta: Meta | null;
  className?: string;
}

/**
 * The metric of a chart, on its title row without a caption: chips for the common metrics and a More chip that opens a
 * searchable list of every metric. More shows the current metric when it is not one of the chips. Nothing for a
 * single metric.
 */
export function MetricPicker({ metrics, value, onChange, meta, className }: MetricPickerProps) {
  return (
    <ChipPicker
      label="Metric"
      options={metrics.map((k) => ({ value: k, label: metricLabel(meta, k), short: shortMetricLabel(meta, k) }))}
      value={value}
      onChange={onChange}
      pinned={COMMON}
      showAllUpTo={0}
      moreName="more metrics"
      listLabel="Metrics"
      searchLabel="Find a metric"
      emptyText="No metric matches"
      {...(className ? { className } : {})}
    />
  );
}
