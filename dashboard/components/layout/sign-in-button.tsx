"use client";

import { ExternalLinkIcon, LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { loginRuns, useCanSignIn, useCaptureRun, useLoginRun } from "@/hooks/use-capture-run";
import { type CaptureTarget, isChoosing, isLoginBusy, isRunBusy, type LoginRun } from "@/lib/capture-run";
import { cn } from "@/lib/utils";
import { ChannelChoice } from "./channel-choice";
import { CopyCommand } from "./copy-command";

/**
 * The sign-in's `aria-live` line: the server's sentence for its state, with a spinner while it waits. Kept in the DOM
 * (visually hidden) while there is nothing to say, so the first sentence is announced.
 */
export function SignInLine({ login, shown }: { login: LoginRun; shown: boolean }) {
  const waiting = shown && isLoginBusy(login) && !isChoosing(login);
  const line = shown && login.phase !== "idle" ? (login.message ?? "Opening the profile's Chrome window...") : "";
  return (
    <p role="status" aria-live="polite" className={cn("m-0 flex items-center gap-2 text-sm", !line && "sr-only")}>
      {waiting ? <LoaderCircleIcon className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" /> : null}
      {line}
    </p>
  );
}

/** Stops the sign-in in progress; the window it opened is released by the server. */
export function CancelSignIn({ login }: { login: LoginRun }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => void loginRuns.cancel()}
      disabled={login.cancelling || login.phase === "starting"}
    >
      {login.cancelling ? "Cancelling..." : "Cancel"}
    </Button>
  );
}

/**
 * Signs the channel's own profile in, as `plaudo-yt login` does: the server opens that profile's Chrome window on
 * Studio and this waits while the user signs in there by hand, with a Cancel button. With `retry`, that capture starts
 * again once the sign-in is done. Where the server cannot do it, the terminal command stays.
 */
export function SignInButton({
  channelId,
  retry,
  command = "plaudo-yt login",
  commandLabel = "Run in a terminal",
  className,
}: {
  channelId: string;
  retry?: CaptureTarget | null;
  command?: string;
  commandLabel?: string;
  className?: string;
}) {
  const can = useCanSignIn(channelId);
  const login = useLoginRun();
  const capture = useCaptureRun();
  const mine = login.channelId === channelId;
  const busy = isLoginBusy(login);

  if (can === null) return <Skeleton className={cn("h-8 w-24", className)} />;
  if (!can || (mine && login.fallback))
    return (
      <div className={cn("flex min-w-0 flex-col gap-2", className)}>
        {mine && login.fallback && login.message ? <p className="m-0 text-sm">{login.message}</p> : null}
        <CopyCommand command={command} label={commandLabel} className="w-full" />
      </div>
    );

  const waiting = mine && busy;
  const captureHere = isRunBusy(capture) && capture.channelId === channelId;
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      <SignInLine login={login} shown={mine} />
      {mine && isChoosing(login) ? (
        <ChannelChoice login={login} shown>
          <CancelSignIn login={login} />
        </ChannelChoice>
      ) : null}
      <div className={cn("flex flex-wrap items-center gap-2", mine && isChoosing(login) && "hidden")}>
        {waiting ? (
          <CancelSignIn login={login} />
        ) : (
          <Button
            type="button"
            size="sm"
            onClick={() => void loginRuns.start(channelId, retry ?? null)}
            disabled={busy || captureHere}
          >
            <ExternalLinkIcon aria-hidden="true" />
            {mine && login.state === "done" ? "Sign in again" : "Sign in"}
          </Button>
        )}
        {busy && !mine ? (
          <span className="text-xs text-muted-foreground">Another sign-in is in progress.</span>
        ) : captureHere ? (
          <span className="text-xs text-muted-foreground">Sign in once the capture has ended.</span>
        ) : null}
      </div>
    </div>
  );
}
