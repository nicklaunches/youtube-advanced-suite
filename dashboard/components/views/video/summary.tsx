"use client";

import { TotalsTable } from "@/components/data/totals-table";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { NotCaptured } from "@/components/states/not-captured";
import type { VideoPage } from "@/lib/api";
import type { CaptureTarget } from "@/lib/capture-run";
import { duration, formatDay, knownKind } from "@/lib/format";
import { Breakdowns } from "./breakdowns";
import { CapturesTable } from "./captures-table";
import { DailyChart } from "./daily-chart";
import { LatestComments } from "./latest-comments";
import { ViewerCards } from "./viewer-cards";

/** The video's Summary tab: its facts, totals, per-day chart, viewer cards, newest comments, breakdowns and captures. */
export function VideoSummaryTab({ data, captureTarget }: { data: VideoPage; captureTarget: CaptureTarget }) {
  const v = data.video;
  const hist = data.totalsHistory;
  const previous = hist.length > 1 ? (hist[hist.length - 2]?.values ?? null) : null;

  return (
    <>
      <PageHeader
        title="Summary"
        facts={[
          knownKind(v.kind) ? (
            <span key="kind" className="capitalize">
              {knownKind(v.kind)}
            </span>
          ) : null,
          v.durationS ? duration(v.durationS) : "length unknown",
          `published ${formatDay(v.publishedAt)}`,
          <code key="id" className="font-mono">
            {v.id}
          </code>,
        ]}
      />

      <SectionCard title="Totals">
        {data.totals.length ? (
          <TotalsTable totals={data.totals} previous={previous} filename={`${v.id}-totals`} />
        ) : (
          <NotCaptured
            what="No totals stored for this video."
            capture={{ channelId: v.channelId, channelKey: captureTarget.channelKey, videoId: v.id }}
            check={data.checks?.totals}
            section="totals"
            context={{ publishedAt: v.publishedAt }}
          />
        )}
      </SectionCard>

      <DailyChart data={data} />
      <ViewerCards cards={data.viewerCards} />
      <LatestComments channelId={v.channelId} videoId={v.id} captureTarget={captureTarget} />
      <Breakdowns
        breakdowns={data.breakdowns}
        videoId={v.id}
        check={data.checks?.breakdowns}
        context={{ publishedAt: v.publishedAt }}
      />
      <CapturesTable history={hist} videoId={v.id} />
    </>
  );
}
