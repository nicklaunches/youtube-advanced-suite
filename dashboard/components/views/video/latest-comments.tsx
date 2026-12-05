"use client";

import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CommentItem } from "@/components/data/comment-item";
import { SectionCard } from "@/components/layout/section-card";
import { EmptyState } from "@/components/states/empty-state";
import { ErrorAlert } from "@/components/states/error-alert";
import { NotCaptured } from "@/components/states/not-captured";
import { CommentRowsSkeleton } from "@/components/states/view-skeleton";
import { Button } from "@/components/ui/button";
import { useApi } from "@/hooks/use-api";
import { useHideNames } from "@/hooks/use-hide-names";
import { type ChannelComments, enc, qs } from "@/lib/api";
import type { CaptureTarget } from "@/lib/capture-run";
import { videoTabHref } from "@/lib/nav";

const LIMIT = 5;

/** The video's five newest comments, with a link to the video's Comments tab. */
export function LatestComments({
  channelId,
  videoId,
  captureTarget,
}: {
  channelId: string;
  videoId: string;
  captureTarget: CaptureTarget;
}) {
  const search = useSearchParams();
  const [hideNames] = useHideNames();
  const { data, error } = useApi<ChannelComments>(
    `/api/channels/${enc(channelId)}/comments${qs({ id: videoId, days: 0, limit: LIMIT })}`,
  );
  return (
    <SectionCard
      title="Latest comments"
      description="Newest first; the times are Studio's relative times and the dates approximate."
      actions={
        <Button asChild variant="outline">
          <Link href={videoTabHref(search, "comments")}>
            All comments on this video
            <ArrowRightIcon aria-hidden="true" />
          </Link>
        </Button>
      }
    >
      {error ? (
        <ErrorAlert error={error} />
      ) : !data ? (
        <div role="status" aria-busy="true">
          <span className="sr-only">Loading comments...</span>
          <CommentRowsSkeleton rows={3} />
        </div>
      ) : !data.capturedAt ? (
        <NotCaptured
          what="No comments stored for this channel."
          capture={captureTarget}
          check={data.check}
          section="comments"
        />
      ) : data.threads.length ? (
        <ol className="m-0 flex list-none flex-col divide-y p-0">
          {data.threads.map((t) => (
            <li key={t.id} className="py-4 first:pt-0 last:pb-0">
              <CommentItem comment={t} hideNames={hideNames} showReplies={false} />
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState compact title="No comments stored for this video." />
      )}
    </SectionCard>
  );
}
