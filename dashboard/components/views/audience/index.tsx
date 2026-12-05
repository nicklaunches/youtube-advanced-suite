"use client";

import { CalendarIcon } from "lucide-react";
import { HeatGrid } from "@/components/charts/heat-grid";
import { PeriodPicker } from "@/components/controls/period-picker";
import { SelectField } from "@/components/controls/select-field";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { ChannelGate } from "@/components/states/channel-gate";
import { NotCaptured } from "@/components/states/not-captured";
import { ViewError } from "@/components/states/view-error";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { useApi } from "@/hooks/use-api";
import { useParam, useSetParams } from "@/hooks/use-params";
import { type Channel, type ChannelAudience, enc, qs } from "@/lib/api";
import type { CaptureTarget } from "@/lib/capture-run";
import { formatDay, formatMoment } from "@/lib/format";
import { channelKey } from "@/lib/nav";
import { ChannelCards } from "./channel-cards";

const TITLE = "Audience";
const PERIOD_REASON = "Audience shows one capture, not a period of days.";

function AudienceBody({ channel }: { channel: Channel }) {
  const set = useSetParams();
  const snapshot = useParam("snapshot");
  const { data, error, loading } = useApi<ChannelAudience>(
    `/api/channels/${enc(channel.id)}/audience${qs({ snapshot })}`,
  );
  if (error) return <ViewError title={TITLE} error={error} />;
  if (loading || !data) return <ViewSkeleton variant="audience" />;

  const d = data;
  const prefix = channelKey(channel);
  const captureTarget: CaptureTarget = { channelId: channel.id, channelKey: prefix, preset: "quick" };
  return (
    <>
      <PageHeader
        title={TITLE}
        facts={[
          d.activity
            ? `capture of ${formatMoment(d.activity.capturedAt)}`
            : d.lists.length
              ? `list cards from ${formatDay(d.lists[0]?.snapshotDate)}`
              : "not captured yet",
        ]}
        actions={
          <>
            {d.snapshots.length > 1 ? (
              <SelectField
                label="Capture"
                icon={CalendarIcon}
                value={d.activity?.snapshotDate ?? ""}
                options={d.snapshots.map((s) => ({ value: s, label: formatDay(s) }))}
                onChange={(v) => set({ snapshot: v === d.snapshots[0] ? null : v })}
              />
            ) : null}
            <PeriodPicker disabledReason={PERIOD_REASON} />
          </>
        }
      />
      <SectionCard title="When your viewers are on YouTube">
        {d.activity ? (
          <HeatGrid activity={d.activity} filePrefix={prefix} />
        ) : (
          <NotCaptured
            what="No online-times grid stored for this channel."
            capture={captureTarget}
            check={d.checks?.grid}
            section="audience_grid"
          />
        )}
      </SectionCard>
      <ChannelCards lists={d.lists} filePrefix={prefix} captureTarget={captureTarget} check={d.checks?.cards} />
    </>
  );
}

export function AudienceView() {
  return (
    <ChannelGate skeleton={<ViewSkeleton variant="audience" />}>
      {(channel) => <AudienceBody channel={channel} />}
    </ChannelGate>
  );
}
