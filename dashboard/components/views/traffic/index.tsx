"use client";

import { CalendarIcon } from "lucide-react";
import { SelectField } from "@/components/controls/select-field";
import { PageHeader } from "@/components/layout/page-header";
import { ChannelGate } from "@/components/states/channel-gate";
import { ViewError } from "@/components/states/view-error";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { useApi } from "@/hooks/use-api";
import { useLegacyVideoRedirect, useParam, useSetParams } from "@/hooks/use-params";
import { type Channel, type ChannelTraffic, enc, qs, type VideoTraffic } from "@/lib/api";
import { formatDay, periodLabel } from "@/lib/format";
import { channelKey } from "@/lib/nav";
import { SourcesAndDetails } from "./sources-and-details";

const TITLE = "Traffic";

/** One video's traffic sources and their details, the video's Traffic tab, for the period in `?period=`. */
export function VideoTrafficTab({ id }: { id: string }) {
  const period = useParam("period");
  const set = useSetParams();
  const { data, error, loading } = useApi<VideoTraffic>(`/api/videos/${enc(id)}/traffic${qs({ period })}`);
  if (error) return <ViewError title={TITLE} error={error} />;
  if (loading || !data) return <ViewSkeleton variant="table" />;
  const d = data;
  return (
    <>
      <PageHeader
        title={TITLE}
        facts={[
          d.period ? periodLabel(d.period).toLowerCase() : "not captured yet",
          d.period ? `capture of ${formatDay(d.snapshotDate)}` : null,
        ]}
        actions={
          d.periods.length > 1 ? (
            <SelectField
              label="Period"
              icon={CalendarIcon}
              value={d.period ?? ""}
              options={d.periods.map((p) => ({ value: p, label: periodLabel(p) }))}
              onChange={(p) => set({ period: p })}
            />
          ) : null
        }
      />
      <SourcesAndDetails
        sources={d.sources}
        details={d.details}
        filePrefix={d.video.id}
        {...(d.checks ? { checks: d.checks } : {})}
        context={{ publishedAt: d.video.publishedAt }}
      />
    </>
  );
}

function ChannelTrafficView({ channel }: { channel: Channel }) {
  const period = useParam("period");
  const { data, error, loading } = useApi<ChannelTraffic>(`/api/channels/${enc(channel.id)}/traffic${qs({ period })}`);
  if (error) return <ViewError title={TITLE} error={error} />;
  if (loading || !data) return <ViewSkeleton variant="table" />;
  const d = data;
  const channelDetails = Object.values(d.details).some((t) => t.rows.length);
  return (
    <>
      <PageHeader
        title={TITLE}
        facts={[
          "whole channel",
          d.period ? `source types: ${periodLabel(d.period).toLowerCase()}` : "not captured yet",
          d.period ? `capture of ${formatDay(d.snapshotDate)}` : null,
        ]}
      />
      <SourcesAndDetails
        sources={d.sources}
        details={channelDetails ? d.details : d.videoSums.details}
        filePrefix={channelKey(channel)}
        sumsNote={!channelDetails}
        {...(d.checks ? { checks: d.checks } : {})}
        {...(!channelDetails && d.videoSums.period
          ? {
              detailNote: `Sum of the per-video detail tables (${periodLabel(d.videoSums.period)}, newest capture of each of ${d.videoSums.videos} videos). Click-through rate is weighted by impressions. Studio caps each video's table at its top rows, so these sums are lower bounds.`,
            }
          : {})}
      />
    </>
  );
}

/** The whole channel's traffic; an old `?id=` address moves on to that video's Traffic tab. */
export function TrafficView() {
  const redirecting = useLegacyVideoRedirect();
  const skeleton = <ViewSkeleton variant="table" />;
  if (redirecting) return skeleton;
  return <ChannelGate skeleton={skeleton}>{(channel) => <ChannelTrafficView channel={channel} />}</ChannelGate>;
}
