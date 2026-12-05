"use client";

import { ExternalLinkIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconTile } from "@/components/vellum/icon-tile";
import { loginRuns } from "@/hooks/use-capture-run";
import { channelNotes, defaultPick, isChoosing, type LoginRun } from "@/lib/capture-run";
import { channelInitials } from "@/lib/nav";

/**
 * "Pick a channel": the Google account's channels while the sign-in waits in `choose_channel`, as radio cards with the
 * channel's initials (never Studio's picture, which the page's policy does not load), name and handle, the channel
 * asked for or shown now marked, and the ones that cannot be picked disabled with the reason. Then the button that
 * opens the picked channel in the tool's window, Try again and "Add ... as a new channel" when the server offers them,
 * and `children` (the caller's Cancel). Nothing is clicked in the window: the server only sends its own tab to the
 * picked channel's page.
 */
export function ChannelChoice({ login, shown, children }: { login: LoginRun; shown: boolean; children?: ReactNode }) {
  const groupId = useId();
  const [picked, setPicked] = useState<string | null>(null);
  const choice = shown && isChoosing(login) ? login.choice : null;
  if (!choice) return null;

  const channels = choice.channels ?? [];
  const pickable = channels.filter((c) => c.pickable);
  const selected = picked && pickable.some((c) => c.channelId === picked) ? picked : defaultPick(channels);
  const busy = login.choosing || login.cancelling;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {choice.channels ? (
        <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" disabled={busy}>
          <legend className="mb-2 p-0 text-xs leading-4 font-medium text-muted-foreground">Pick a channel</legend>
          <div className="flex flex-col gap-2">
            {channels.map((c) => {
              const id = `${groupId}-${c.channelId}`;
              const notes = channelNotes(c, login.isNew);
              const name = c.title ?? c.handle ?? "Unnamed channel";
              return (
                <label
                  key={c.channelId}
                  htmlFor={id}
                  className="flex min-w-0 cursor-pointer items-center gap-3 rounded-md border bg-card px-3 py-2.5 shadow-control transition-colors hover:bg-accent/60 has-checked:border-primary has-checked:ring-1 has-checked:ring-primary has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-60 has-disabled:hover:bg-card forced-colors:has-checked:outline-2 forced-colors:has-checked:outline-[Highlight]"
                >
                  <input
                    id={id}
                    type="radio"
                    name={groupId}
                    value={c.channelId}
                    checked={selected === c.channelId}
                    disabled={!c.pickable}
                    onChange={() => setPicked(c.channelId)}
                    className="sr-only"
                    aria-describedby={`${id}-about`}
                  />
                  <IconTile className="size-8 rounded-full font-display text-xs font-semibold tracking-tight">
                    {channelInitials(name)}
                  </IconTile>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-2 text-sm font-semibold">
                      <span className="min-w-0 truncate">{name}</span>
                      {c.requested ? (
                        <Badge variant="secondary" className="px-1.5 text-[0.6875rem]">
                          this channel
                        </Badge>
                      ) : null}
                    </span>
                    <span id={`${id}-about`} className="flex min-w-0 flex-col text-xs text-muted-foreground">
                      {c.handle && c.title ? <span className="truncate">{c.handle}</span> : null}
                      {notes.map((n) => (
                        <span key={n}>{n}</span>
                      ))}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {pickable.length ? (
          <Button
            type="button"
            size="sm"
            onClick={() => (selected ? void loginRuns.choose({ channelId: selected }) : undefined)}
            disabled={!selected || busy}
          >
            <ExternalLinkIcon aria-hidden="true" />
            {login.isNew ? "Add this channel" : "Open this channel"}
          </Button>
        ) : null}
        {choice.canTryAgain ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loginRuns.choose({ action: "try_again" })}
            disabled={busy}
          >
            Try again
          </Button>
        ) : null}
        {choice.canAddShown ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loginRuns.choose({ action: "add_shown" })}
            disabled={busy}
          >
            {choice.shown.title ? `Add ${choice.shown.title} as a new channel` : "Add the channel Studio shows"}
          </Button>
        ) : null}
        {children}
      </div>
    </div>
  );
}
