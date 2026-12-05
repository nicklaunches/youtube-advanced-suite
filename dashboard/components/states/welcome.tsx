"use client";

import { AddChannelFlow } from "@/components/layout/add-channel";
import { CopyCommand } from "@/components/layout/copy-command";
import { SectionCard } from "@/components/layout/section-card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanAddChannel } from "@/hooks/use-capture-run";

/** The first-run steps in a terminal, in the order they run. */
export const SETUP_COMMANDS = [
  { label: "Read and accept the notice, and create the data folder", command: "plaudo-yt init" },
  { label: "Sign in to YouTube Studio in the window it opens", command: "plaudo-yt login" },
  { label: "Capture the channel", command: "plaudo-yt capture" },
] as const;

/**
 * What a database without a channel shows: one Add your channel button where the server allows it (the notice, the
 * sign-in and a first Quick capture, all from the page), the same steps as terminal commands, and the demo server for
 * a look around first. With `serve --no-capture-button` only the commands.
 */
export function Welcome() {
  const can = useCanAddChannel();
  return (
    <SectionCard
      title="Add your YouTube channel"
      description="plaudo-yt reads your own channel's analytics from YouTube Studio, through a sign-in you make yourself in a separate Chrome window, and keeps every capture on this computer."
    >
      <div className="flex min-w-0 flex-col gap-6">
        {can === null ? (
          <Skeleton className="h-9 w-40 rounded-full" />
        ) : can ? (
          <AddChannelFlow label="Add your channel" />
        ) : null}
        <div className="flex min-w-0 flex-col gap-3">
          <h3 className="m-0 text-sm font-semibold">
            {can ? "Or set it up in a terminal" : "Set it up in a terminal"}
          </h3>
          {SETUP_COMMANDS.map((c) => (
            <CopyCommand key={c.command} command={c.command} label={c.label} className="max-w-xl" />
          ))}
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <p className="m-0 text-sm text-muted-foreground">
            To look around with made-up demo data first, start a demo dashboard beside this one:
          </p>
          <CopyCommand command="plaudo-yt serve --demo" className="max-w-xl" />
        </div>
      </div>
    </SectionCard>
  );
}
