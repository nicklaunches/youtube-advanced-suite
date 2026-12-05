import { MinusIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";
import { AccentCard } from "@/components/vellum/accent-card";
import type { Overview } from "@/lib/api";
import { formatDay, formatMultiple, formatNumber, VIEWS } from "@/lib/format";

/** Views in the shown period against the period before it, when both were captured; otherwise null. */
export function viewsComparison(data: Overview) {
  const now = data.summary?.values[VIEWS];
  const before = data.previousSummary?.values[VIEWS];
  const s = data.summary;
  const r = data.previousRange;
  if (!s || !r || typeof now !== "number" || typeof before !== "number" || before <= 0) return null;
  const pct = ((now - before) / before) * 100;
  return { now, before, pct, from: s.from, to: s.to, prevFrom: r.from, prevTo: r.to };
}

/** The headline sentence: a percentage, or a multiple once views rose by more than 1,000%. */
function statement(pct: number, ratio: number): string {
  if (Math.abs(pct) < 0.05) return "Views were the same as in the previous period.";
  if (pct > 1000) return `Views were about ${formatMultiple(ratio)} times the previous period.`;
  return `Views were ${formatNumber(Math.abs(pct), 1)}% ${pct > 0 ? "higher" : "lower"} than in the previous period.`;
}

/** The bar's width is set through the CSSOM: the CSP refuses style attributes in pre-rendered HTML. */
function PeriodBar({ share }: { share: number }) {
  return (
    <span
      aria-hidden="true"
      className="relative block h-2 overflow-hidden rounded-full bg-brand-foreground/20 forced-colors:border forced-colors:border-[CanvasText]"
    >
      <span
        ref={(el) => {
          el?.style.setProperty("width", `${Math.max(1, share * 100)}%`);
        }}
        className="absolute inset-y-0 left-0 w-0 rounded-full bg-brand-foreground forced-colors:bg-[CanvasText]"
      />
    </span>
  );
}

/** One computed statement on Overview: the change in views against the previous period, with both periods named. */
export function ViewsComparison({ data, className }: { data: Overview; className?: string }) {
  const c = viewsComparison(data);
  if (!c) return null;
  const flat = Math.abs(c.pct) < 0.05;
  const Icon = flat ? MinusIcon : c.pct > 0 ? TrendingUpIcon : TrendingDownIcon;
  const max = Math.max(c.now, c.before);
  const periods = [
    { key: "now", label: `${formatDay(c.from)} to ${formatDay(c.to)}`, value: c.now },
    { key: "before", label: `${formatDay(c.prevFrom)} to ${formatDay(c.prevTo)}`, value: c.before },
  ];
  return (
    <AccentCard
      eyebrow="Views against the previous period"
      icon={<Icon aria-hidden="true" />}
      footer={
        <dl className="m-0 flex flex-col gap-4">
          {periods.map((p) => (
            <div key={p.key} className="flex min-w-0 flex-col gap-2">
              <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                <dt className="min-w-0">{p.label}</dt>
                <dd className="m-0 font-semibold tabular-nums">{formatNumber(p.value)} views</dd>
              </div>
              <PeriodBar share={max > 0 ? p.value / max : 0} />
            </div>
          ))}
        </dl>
      }
      {...(className ? { className } : {})}
    >
      {statement(c.pct, c.now / c.before)}
    </AccentCard>
  );
}
