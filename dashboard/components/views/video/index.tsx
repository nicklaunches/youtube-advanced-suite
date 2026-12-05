"use client";

import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { ChannelGate } from "@/components/states/channel-gate";
import { EmptyState } from "@/components/states/empty-state";
import { ViewError } from "@/components/states/view-error";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { VideoCommentsTab } from "@/components/views/comments";
import { VideoHistoryTab } from "@/components/views/history";
import { VideoRetentionTab } from "@/components/views/retention";
import { VideoTrafficTab } from "@/components/views/traffic";
import { useApi } from "@/hooks/use-api";
import { useHref, useParam } from "@/hooks/use-params";
import { ApiError, enc, type VideoPage } from "@/lib/api";
import type { CaptureTarget } from "@/lib/capture-run";
import { channelKey, parseVideoTab, VIDEO_TABS, type VideoTab } from "@/lib/nav";
import { VideoSummaryTab } from "./summary";
import { VideoBar } from "./video-bar";

const SKELETON: Record<VideoTab, "grid" | "chart-table" | "table" | "comments"> = {
  summary: "grid",
  retention: "chart-table",
  traffic: "table",
  comments: "comments",
  history: "chart-table",
};

/** A video's pages: `?id=` names the video, `?tab=` the tab (Summary when missing), `?from=` the way back. */
export function VideoView() {
  const tab = parseVideoTab(useParam("tab"));
  return (
    <ChannelGate skeleton={<ViewSkeleton variant={SKELETON[tab]} />}>{() => <VideoShell tab={tab} />}</ChannelGate>
  );
}

function NoVideo({ title }: { title: string }) {
  const href = useHref();
  return (
    <>
      <PageHeader title="Video" />
      <EmptyState
        title={title}
        description={
          <>
            Pick one from the <Link href={href("/")}>overview</Link>.
          </>
        }
      />
    </>
  );
}

function VideoShell({ tab }: { tab: VideoTab }) {
  const id = useParam("id");
  const { data, error, loading } = useApi<VideoPage>(id ? `/api/videos/${enc(id)}` : null);

  if (!id) return <NoVideo title="No video selected." />;
  if (error instanceof ApiError && error.status === 404) return <NoVideo title="This video is not stored." />;
  if (error) return <ViewError title={VIDEO_TABS.find((t) => t.key === tab)?.label ?? "Video"} error={error} />;
  if (loading || !data || data.video.id !== id) return <ViewSkeleton variant={SKELETON[tab]} />;

  const v = data.video;
  const key = data.channel ? channelKey(data.channel) : v.channelId;
  const captureTarget: CaptureTarget = { channelId: v.channelId, channelKey: key, preset: "quick" };
  return (
    <>
      <VideoBar video={v} tab={tab} />
      {tab === "retention" ? (
        <VideoRetentionTab key={v.id} id={v.id} />
      ) : tab === "traffic" ? (
        <VideoTrafficTab key={v.id} id={v.id} />
      ) : tab === "comments" ? (
        <VideoCommentsTab key={v.id} channelId={v.channelId} videoId={v.id} captureTarget={captureTarget} />
      ) : tab === "history" ? (
        <VideoHistoryTab
          key={v.id}
          channelId={v.channelId}
          videoId={v.id}
          captureTarget={{ channelId: v.channelId, channelKey: key, videoId: v.id }}
        />
      ) : (
        <VideoSummaryTab data={data} captureTarget={captureTarget} />
      )}
    </>
  );
}
