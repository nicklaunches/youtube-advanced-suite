"use client";

import { type Column, DataTable } from "@/components/data/data-table";
import { ShareCell } from "@/components/data/share-cell";
import { SectionCard } from "@/components/layout/section-card";
import { SectionGroup } from "@/components/layout/section-group";
import { NotCaptured } from "@/components/states/not-captured";
import { useMeta } from "@/hooks/use-api";
import type { Breakdown, BreakdownRow, Check } from "@/lib/api";
import type { CheckedContext } from "@/lib/checks";
import {
  dimensionLabel,
  dimensionValueLabel,
  formatValue,
  metricKeys,
  periodLabel,
  shortMetricLabel,
  VIEWS,
} from "@/lib/format";
import { breakdownUrlKey } from "@/lib/url-state";

const DIMENSION_ORDER = [
  "TRAFFIC_SOURCE_TYPE",
  "COUNTRY",
  "DEVICE_PLATFORM_TYPE",
  "VIEWER_AGE",
  "VIEWER_GENDER",
  "SUBSCRIBED_TO_UPLOADER_STATE",
];

function BreakdownTable({ b, videoId }: { b: Breakdown; videoId: string }) {
  const meta = useMeta();
  const metrics = metricKeys(b.rows);
  const name = (r: BreakdownRow) => dimensionValueLabel(meta, b.dimension, r.value, r.label);
  const total = b.rows.reduce((sum, r) => sum + (r.values[VIEWS] ?? 0), 0);
  // A share only when every row is there: a cut-off table has no known total.
  const withShare = !b.truncated && metrics.includes(VIEWS) && total > 0;
  const share = (r: BreakdownRow) => {
    const v = r.values[VIEWS];
    return v === null || v === undefined ? null : Math.round((v / total) * 1000) / 10;
  };
  const columns: Column<BreakdownRow>[] = [
    { key: "value", label: dimensionLabel(meta, b.dimension), value: name },
    ...(withShare
      ? [
          {
            key: "share",
            label: "Share of views",
            value: share,
            render: (r: BreakdownRow) => <ShareCell pct={share(r)} label={`${name(r)}, share of views`} />,
          },
        ]
      : []),
    ...metrics.map((m, i) => ({
      key: m,
      label: shortMetricLabel(meta, m),
      numeric: true,
      bar: !withShare && i === 0,
      value: (r: BreakdownRow) => r.values[m] ?? null,
      render: (r: BreakdownRow) => formatValue(meta, m, r.values[m]),
    })),
  ];
  return (
    <SectionCard level={3} title={dimensionLabel(meta, b.dimension)} description={periodLabel(b.period)}>
      <DataTable<BreakdownRow>
        urlKey={breakdownUrlKey(b.dimension, b.period)}
        caption={`${dimensionLabel(meta, b.dimension)}, ${periodLabel(b.period)}`}
        filename={`${videoId}-${b.dimension.toLowerCase()}-${b.period}`}
        rows={b.rows}
        rowKey={(r) => r.value}
        limit={15}
        truncated={b.truncated ? {} : null}
        {...(b.rows.length > 15 ? { filterText: name } : {})}
        columns={columns}
      />
    </SectionCard>
  );
}

export function Breakdowns({
  breakdowns,
  videoId,
  check,
  context,
}: {
  breakdowns: Breakdown[];
  videoId: string;
  check?: Check | null;
  context?: CheckedContext;
}) {
  const sorted = [...breakdowns].sort(
    (a, b) =>
      (DIMENSION_ORDER.indexOf(a.dimension) + 1 || 99) - (DIMENSION_ORDER.indexOf(b.dimension) + 1 || 99) ||
      a.dimension.localeCompare(b.dimension) ||
      (a.period === "lifetime" ? -1 : 1),
  );
  return (
    <SectionGroup title="Breakdowns">
      {sorted.length ? (
        <div className="grid gap-4 2xl:grid-cols-2">
          {sorted.map((b) => (
            <BreakdownTable key={`${b.dimension}-${b.period}`} b={b} videoId={videoId} />
          ))}
        </div>
      ) : (
        <NotCaptured
          what="No breakdown tables stored for this video."
          check={check}
          section="breakdowns"
          {...(context ? { context } : {})}
        />
      )}
    </SectionGroup>
  );
}
