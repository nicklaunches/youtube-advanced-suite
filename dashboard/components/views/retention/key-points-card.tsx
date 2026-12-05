"use client";

import { FlagIcon, type LucideIcon, PlayIcon, SigmaIcon, SplitIcon, TimerIcon } from "lucide-react";
import { CsvButton } from "@/components/data/csv-button";
import { ChangeBadge } from "@/components/data/stat-card";
import { SectionGroup } from "@/components/layout/section-group";
import { IconTile } from "@/components/vellum/icon-tile";
import { StatList, StatListItem } from "@/components/vellum/stat-strip";
import type { RetentionCurve } from "@/lib/api";
import { formatDay, formatNumber } from "@/lib/format";
import { averageShare, interpolate, keyPoints } from "./curve";

const pct = (v: number | null) => `${formatNumber(v, 1)}%`;

const ICONS: Record<string, { icon: LucideIcon; tone: "brand" | "info" | "neutral" }> = {
  start: { icon: PlayIcon, tone: "neutral" },
  "30s": { icon: TimerIcon, tone: "brand" },
  half: { icon: SplitIcon, tone: "brand" },
  end: { icon: FlagIcon, tone: "neutral" },
  average: { icon: SigmaIcon, tone: "info" },
};

interface Figure {
  key: string;
  label: string;
  value: number | null;
  compared: number | null;
  note?: string;
}

/** A difference in points as the shared change badge: an arrow, the sign and the number, never colour alone. */
function DiffBadge({ diff }: { diff: number }) {
  const shown = Math.abs(diff) < 0.05 ? 0 : diff;
  const text = `${shown > 0 ? "+" : shown < 0 ? "\u2212" : ""}${formatNumber(Math.abs(shown), 1)} pts`;
  return <ChangeBadge change={{ text, direction: shown > 0 ? "up" : shown < 0 ? "down" : "flat" }} />;
}

/**
 * The share still watching at the start, 30 seconds, half-way and the end, and its mean over the video, as the same
 * headline list as Overview's; against the compared capture each figure gets its difference in points.
 */
export function KeyPointsCard({ curve, compare }: { curve: RetentionCurve; compare: RetentionCurve | null }) {
  const figures: Figure[] = [
    ...keyPoints(curve).map((k) => ({
      key: k.key,
      label: k.label,
      value: interpolate(curve.points, k.at),
      compared: compare ? interpolate(compare.points, k.at) : null,
    })),
    {
      key: "average",
      label: "Curve average",
      value: averageShare(curve.points),
      compared: compare ? averageShare(compare.points) : null,
      note: "Mean of the curve",
    },
  ];
  const diff = (f: Figure) => (f.value === null || f.compared === null ? null : f.value - f.compared);
  const columns = [
    "Point",
    `Still watching (${formatDay(curve.snapshotDate)})`,
    ...(compare ? [`Still watching (${formatDay(compare.snapshotDate)})`, "Difference (points)"] : []),
  ];

  return (
    <SectionGroup
      title="Key points"
      description={`Still watching (${formatDay(curve.snapshotDate)})${compare ? `, against ${formatDay(compare.snapshotDate)}, difference in points` : ""}.`}
      actions={
        <CsvButton
          filename={`${curve.videoId}-retention-key-points`}
          columns={columns}
          rows={() =>
            figures.map((f) => {
              const d = diff(f);
              return [
                f.label,
                f.value === null ? null : Math.round(f.value * 10) / 10,
                ...(compare
                  ? [
                      f.compared === null ? null : Math.round(f.compared * 10) / 10,
                      d === null ? null : Math.round(d * 10) / 10,
                    ]
                  : []),
              ];
            })
          }
        />
      }
    >
      <StatList aria-label="Share still watching at key points">
        {figures.map((f) => {
          const look = ICONS[f.key] ?? ICONS.average;
          const Icon = look?.icon ?? SigmaIcon;
          const d = diff(f);
          return (
            <StatListItem
              key={f.key}
              label={f.label}
              value={pct(f.value)}
              icon={
                <IconTile size="sm" tone={look?.tone ?? "brand"}>
                  <Icon />
                </IconTile>
              }
              change={d === null ? null : <DiffBadge diff={d} />}
              note={compare ? `${formatDay(compare.snapshotDate)}: ${pct(f.compared)}` : f.note}
            />
          );
        })}
      </StatList>
    </SectionGroup>
  );
}
