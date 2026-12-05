"use client";

import { PageHeader } from "@/components/layout/page-header";
import { ChannelGate } from "@/components/states/channel-gate";
import { NotCaptured } from "@/components/states/not-captured";
import { ViewError } from "@/components/states/view-error";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { useApi } from "@/hooks/use-api";
import { useLegacyVideoRedirect, useParam } from "@/hooks/use-params";
import { enc, qs, type RetentionView as RetentionData } from "@/lib/api";
import { duration, formatDay } from "@/lib/format";
import { AllPointsCard } from "./all-points-card";
import { CurveCard } from "./curve-card";
import { KeyPointsCard } from "./key-points-card";
import { VideoList } from "./video-list";

const TITLE = "Retention";

/** One video's retention curve, the video's Retention tab: the capture in `?snapshot=`, compared with `?compare=`. */
export function VideoRetentionTab({ id }: { id: string }) {
  const snapshot = useParam("snapshot");
  const compare = useParam("compare");
  const { data, error, loading } = useApi<RetentionData>(
    `/api/videos/${enc(id)}/retention${qs({ snapshot, compare })}`,
  );
  if (error) return <ViewError title={TITLE} error={error} />;
  if (loading || !data) return <ViewSkeleton variant="chart-table" />;

  const v = data.video;
  const curve = data.curve;
  const head = (
    <PageHeader
      title={TITLE}
      facts={[
        v.durationS ? `length ${duration(v.durationS)}` : "length unknown, positions as Studio gives them",
        curve ? `capture of ${formatDay(curve.snapshotDate)}` : null,
        curve ? `${curve.points.length} points` : null,
      ]}
    />
  );
  if (!curve)
    return (
      <>
        {head}
        <NotCaptured
          what="No retention curve stored for this video."
          capture={{ channelId: v.channelId, channelKey: v.channelId, videoId: v.id }}
          check={data.check}
          section="retention"
          context={{ publishedAt: v.publishedAt }}
        />
      </>
    );
  return (
    <>
      {head}
      <CurveCard curve={curve} compare={data.compare} snapshots={data.snapshots} />
      <KeyPointsCard curve={curve} compare={data.compare} />
      <AllPointsCard key={`${curve.videoId}-${curve.snapshotDate}`} curve={curve} />
    </>
  );
}

/** The channel's videos to pick one from; an old `?id=` address moves on to that video's Retention tab. */
export function RetentionView() {
  const redirecting = useLegacyVideoRedirect();
  const skeleton = <ViewSkeleton variant={redirecting ? "chart-table" : "table"} />;
  if (redirecting) return skeleton;
  return <ChannelGate skeleton={skeleton}>{(channel) => <VideoList channel={channel} />}</ChannelGate>;
}
