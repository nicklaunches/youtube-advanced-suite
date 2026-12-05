import { ProgressMeter } from "@/components/vellum/progress-meter";
import { formatNumber } from "@/lib/format";

/** A share of a whole in a table cell: a thin meter and the percentage, the same in every table. */
export function ShareCell({ pct, label }: { pct: number | null; label: string }) {
  if (pct === null) return <span className="text-muted-foreground">n/a</span>;
  return (
    <span className="flex items-center gap-2.5">
      <ProgressMeter
        size="sm"
        value={pct}
        label={label}
        valueText={`${formatNumber(pct, 1)}%`}
        className="w-20 shrink-0 lg:w-28"
      />
      <span className="w-12 text-right text-xs font-medium tabular-nums">{formatNumber(pct, 1)}%</span>
    </span>
  );
}
