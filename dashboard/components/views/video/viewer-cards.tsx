"use client";

import { useMemo } from "react";
import { ChartCard } from "@/components/charts/chart-card";
import { UplotChart } from "@/components/charts/uplot-chart";
import { SectionGroup } from "@/components/layout/section-group";
import { useMeta } from "@/hooks/use-api";
import type { ViewerCard } from "@/lib/api";
import { cardPeriodLabel, formatDay, formatTick, formatValue, metricLabel } from "@/lib/format";

function ViewerCardChart({ card }: { card: ViewerCard }) {
  const meta = useMeta();
  const label = metricLabel(meta, card.metric);
  const x = useMemo(() => card.points.map((p) => Math.round(p.x / 1000)), [card.points]);
  const series = useMemo(() => [{ label, values: card.points.map((p) => p.y), slot: 1 }], [card.points, label]);
  return (
    <ChartCard
      level={3}
      title={label}
      description={`${card.tab} card, ${cardPeriodLabel(card.timePeriod)}, captured ${formatDay(card.snapshotDate)}`}
    >
      <UplotChart
        x={x}
        series={series}
        xKind="time"
        formatY={(n) => formatTick(meta, card.metric, n)}
        formatValue={(n) => formatValue(meta, card.metric, n)}
        description={`${label} as plotted on Studio's ${card.tab} insight card, ${cardPeriodLabel(card.timePeriod)}`}
        height={200}
      />
    </ChartCard>
  );
}

export function ViewerCards({ cards }: { cards: ViewerCard[] }) {
  if (!cards.length) return null;
  return (
    <SectionGroup
      title="Viewers, from Studio's insight cards"
      description="Studio's analytics query does not return unique, new or returning viewers for a chosen range, so they are not in the totals above. These lines are what Studio plotted on the video's insight cards, each for the card's own period, as captured; they are not added up."
    >
      <div className={cards.length > 1 ? "grid gap-4 lg:grid-cols-2" : "grid gap-4"}>
        {cards.map((c) => (
          <ViewerCardChart key={c.metric} card={c} />
        ))}
      </div>
    </SectionGroup>
  );
}
