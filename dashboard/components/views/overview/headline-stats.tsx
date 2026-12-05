"use client";

import {
  ClockIcon,
  EyeIcon,
  ImageIcon,
  type LucideIcon,
  MousePointerClickIcon,
  TimerIcon,
  UserPlusIcon,
} from "lucide-react";
import { ChangeBadge } from "@/components/data/stat-card";
import { SectionGroup } from "@/components/layout/section-group";
import { IconTile, type IconTileProps } from "@/components/vellum/icon-tile";
import { StatList, StatListItem } from "@/components/vellum/stat-strip";
import { useMeta } from "@/hooks/use-api";
import type { Overview } from "@/lib/api";
import {
  AVG_DURATION,
  CTR,
  formatChange,
  formatDay,
  formatValue,
  IMPRESSIONS,
  metricLabel,
  VIEWS,
  WATCH_TIME,
} from "@/lib/format";

const HEADLINE: { key: string; icon: LucideIcon; tone: NonNullable<IconTileProps["tone"]> }[] = [
  { key: VIEWS, icon: EyeIcon, tone: "brand" },
  { key: WATCH_TIME, icon: ClockIcon, tone: "info" },
  { key: "SUBSCRIBERS_NET_CHANGE", icon: UserPlusIcon, tone: "success" },
  { key: IMPRESSIONS, icon: ImageIcon, tone: "warning" },
  { key: CTR, icon: MousePointerClickIcon, tone: "brand" },
  { key: AVG_DURATION, icon: TimerIcon, tone: "info" },
];

export function HeadlineStats({ data }: { data: Overview }) {
  const meta = useMeta();
  const s = data.summary;
  if (!s) return null;
  const p = data.previousSummary;
  return (
    <SectionGroup
      title="Headline numbers"
      description={
        <>
          {formatDay(s.from)} to {formatDay(s.to)}, compared with{" "}
          {data.previousRange
            ? `${formatDay(data.previousRange.from)} to ${formatDay(data.previousRange.to)}`
            : "the period before"}
          {data.dailySource === "videos_sum"
            ? ". Sums over the channel's videos: no channel-level series was captured."
            : "."}
        </>
      }
    >
      <StatList>
        {HEADLINE.map(({ key: k, icon: Icon, tone }) => {
          const label = metricLabel(meta, k);
          const captured = k in s.values;
          const note = s.derived.includes(k) ? (k === CTR ? "weighted by impressions" : "watch time per view") : null;
          return (
            <StatListItem
              key={k}
              label={<span title={label}>{label}</span>}
              icon={
                <IconTile tone={tone} size="sm">
                  <Icon />
                </IconTile>
              }
              value={
                captured ? (
                  formatValue(meta, k, s.values[k])
                ) : (
                  <span className="font-sans text-sm font-normal text-muted-foreground italic">not captured</span>
                )
              }
              change={captured ? <ChangeBadge change={formatChange(s.values[k], p?.values[k])} /> : null}
              note={note}
            />
          );
        })}
      </StatList>
    </SectionGroup>
  );
}
