"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { useCaptureRun } from "@/hooks/use-capture-run";
import { useChannel } from "@/hooks/use-channel";
import type { Channel } from "@/lib/api";
import { ADD_CHANNEL_ORIGIN, isRunBusy } from "@/lib/capture-run";
import { viewLabel } from "@/lib/nav";
import { ViewError } from "./view-error";
import { ViewSkeleton } from "./view-skeleton";
import { Welcome } from "./welcome";

/**
 * Renders `children(channel)` once the channel list has loaded and a channel is chosen. While it loads it shows
 * `skeleton` (a ViewSkeleton by default); when the list fails it shows the view's title and an alert. With no channel
 * it shows the welcome screen, and keeps it while the first capture of a channel added there runs.
 */
export function ChannelGate({
  children,
  skeleton,
}: {
  children: (channel: Channel) => ReactNode;
  skeleton?: ReactNode;
}) {
  const { channel, channels, error, loading } = useChannel();
  const run = useCaptureRun();
  const pathname = usePathname();
  const firstCapture =
    run.target?.origin === ADD_CHANNEL_ORIGIN &&
    isRunBusy(run) &&
    channels.length === 1 &&
    channels[0]?.id === run.channelId;
  if (error) return <ViewError title={viewLabel(pathname)} error={error} />;
  if (loading) return <>{skeleton ?? <ViewSkeleton />}</>;
  if (!channel || firstCapture)
    return (
      <>
        <PageHeader title={viewLabel(pathname)} />
        <Welcome />
      </>
    );
  return <>{children(channel)}</>;
}
