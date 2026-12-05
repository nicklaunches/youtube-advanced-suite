"use client";

import { PeriodPicker } from "@/components/controls/period-picker";
import { TotalsTable } from "@/components/data/totals-table";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { ChannelGate } from "@/components/states/channel-gate";
import { EmptyState } from "@/components/states/empty-state";
import { NotCaptured } from "@/components/states/not-captured";
import { ViewError } from "@/components/states/view-error";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { useApi } from "@/hooks/use-api";
import { usePeriod } from "@/hooks/use-period";
import { type Channel, enc, type Overview, qs } from "@/lib/api";
import { formatAgo, formatNumber } from "@/lib/format";
import { channelKey } from "@/lib/nav";
import { DailyChart } from "./daily-chart";
import { HeadlineStats } from "./headline-stats";
import { TopVideos } from "./top-videos";
import { ViewerCardsTable } from "./viewer-cards-table";
import { ViewsComparison, viewsComparison } from "./views-comparison";

const SKELETON = <ViewSkeleton variant="cards-chart-table" />;

export function OverviewView() {
  return <ChannelGate skeleton={SKELETON}>{(channel) => <ChannelOverview channel={channel} />}</ChannelGate>;
}

function ChannelOverview({ channel }: { channel: Channel }) {
  const period = usePeriod(28);
  const { data, error, loading } = useApi<Overview>(
    `/api/channels/${enc(channel.id)}/overview${qs({ ...period.query })}`,
  );

  if (error) return <ViewError title="Overview" error={error} />;
  if (loading || !data) return SKELETON;

  const key = channelKey(channel);
  const runEndedEmpty = !data.summary && ["failed", "needs_login", "cancelled"].includes(data.lastRun?.status ?? "");
  const neverCaptured = !data.lastRun || runEndedEmpty;

  return (
    <>
      <PageHeader
        title="Overview"
        facts={[
          data.channel.handle,
          `${formatNumber(data.videoCount)} videos`,
          data.lastRun ? `captured ${formatAgo(data.lastRun.startedAt)}` : "not captured yet",
          data.lastRun ? `run ${data.lastRun.id} ${data.lastRun.status.replace("_", " ")}` : null,
        ]}
        actions={<PeriodPicker range={data.range} bounds={data.span} />}
      />

      {neverCaptured ? (
        <NotCaptured
          what={
            data.lastRun ? "No capture has stored numbers for this channel yet." : "This channel has no capture runs."
          }
          capture={{ channelId: channel.id, channelKey: key }}
        />
      ) : !data.summary ? (
        <EmptyState
          title="No daily numbers stored for this channel."
          description="Totals from the latest capture are listed below when there are any."
        />
      ) : (
        <>
          <HeadlineStats data={data} />
          {viewsComparison(data) ? (
            <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]">
              <DailyChart data={data} />
              <ViewsComparison data={data} className="xl:min-h-full" />
            </div>
          ) : (
            <DailyChart data={data} />
          )}
        </>
      )}

      <TopVideos data={data} fileKey={key} />
      <ViewerCardsTable data={data} fileKey={key} />

      {data.totals.length ? (
        <SectionCard title="Totals from the latest capture">
          <TotalsTable totals={data.totals} filename={`${key}-totals`} />
        </SectionCard>
      ) : null}
    </>
  );
}
