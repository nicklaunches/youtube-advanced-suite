"use client";

import { ChevronDownIcon, DatabaseIcon, LoaderCircleIcon, RefreshCwIcon, SearchCheckIcon } from "lucide-react";
import { useId, useState } from "react";
import { CaptureRunStatus } from "@/components/layout/capture-progress";
import { CopyCommand } from "@/components/layout/copy-command";
import { NoticeStep } from "@/components/layout/notice-review";
import { SignInButton } from "@/components/layout/sign-in-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useApi, useDemo } from "@/hooks/use-api";
import { captureRuns, useCanCapture, useCaptureRun, useLoginRun } from "@/hooks/use-capture-run";
import { type CaptureInfo, type Check, enc } from "@/lib/api";
import { type CaptureTarget, captureCommand, isLoginBusy, isRunBusy, runNeedsSignIn } from "@/lib/capture-run";
import { type CheckedContext, type CheckedSection, checkedState, emptyCardAction } from "@/lib/checks";
import { cn } from "@/lib/utils";

export function InlineCommand({ command, what = "it" }: { command: string; what?: string }) {
  return (
    <p>
      Run <code className="rounded-sm bg-inset px-1.5 py-0.5 font-mono text-xs text-inset-foreground">{command}</code>{" "}
      to capture {what}.
    </p>
  );
}

/**
 * Capture now for the empty state's own target (or `label` on the button), with the shared run's progress, the reason
 * it failed, and Sign in.
 */
export function CaptureNow({
  target: asked,
  label = "Capture now",
  what = "it",
}: {
  target: CaptureTarget;
  label?: string;
  what?: string;
}) {
  const run = useCaptureRun();
  const login = useLoginRun();
  const [showCommand, setShowCommand] = useState(false);
  const commandId = useId();
  const origin = useId();
  const target: CaptureTarget = { ...asked, origin };
  const live = run.target?.origin === origin;
  const command = captureCommand(target);
  const busy = isRunBusy(run);
  const ended = run.phase === "ended" && (live || run.channelId === target.channelId);
  const signingIn = isLoginBusy(login) && login.channelId === target.channelId;
  const refused = ended && run.problem === "unavailable";
  const info = useApi<CaptureInfo>(refused ? `/api/channels/${enc(target.channelId)}/capture` : null).data;
  const terms = info?.setup?.terms && info.setup.terms !== "accepted" ? info.setup.terms : null;

  if (refused) {
    if (terms) return <NoticeStep terms={terms} />;
    return (
      <>
        <p>The dashboard could not start it: {run.message}.</p>
        <InlineCommand command={command} what={what} />
      </>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-3 pt-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => void captureRuns.start(target)} disabled={busy || signingIn}>
          {busy ? (
            <LoaderCircleIcon className="motion-safe:animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCwIcon aria-hidden="true" />
          )}
          {busy ? "Capturing..." : label}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={showCommand}
          aria-controls={commandId}
          onClick={() => setShowCommand((v) => !v)}
          className="text-muted-foreground"
        >
          {showCommand ? "Hide command" : "Show command"}
          <ChevronDownIcon className={cn("transition-transform", showCommand && "rotate-180")} aria-hidden="true" />
        </Button>
      </div>
      <div id={commandId} hidden={!showCommand}>
        {showCommand ? <CopyCommand command={command} label="Or run in a terminal" className="w-full" /> : null}
      </div>
      {busy || ended ? <CaptureRunStatus run={run} live={live} /> : null}
      {live && ((ended && runNeedsSignIn(run)) || (login.phase !== "idle" && login.channelId === target.channelId)) ? (
        <SignInButton channelId={target.channelId} retry={run.target ?? target} />
      ) : null}
    </div>
  );
}

/** A small text button that asks Studio again, with the shared run's progress while it runs. */
function CheckAgain({ target: asked }: { target: CaptureTarget }) {
  const run = useCaptureRun();
  const login = useLoginRun();
  const origin = useId();
  const target: CaptureTarget = { ...asked, origin };
  const live = run.target?.origin === origin;
  const busy = isRunBusy(run);
  const signingIn = isLoginBusy(login) && login.channelId === target.channelId;
  const ended = run.phase === "ended" && live;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div>
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto px-0"
          onClick={() => void captureRuns.start(target)}
          disabled={busy || signingIn}
        >
          {busy ? <LoaderCircleIcon className="motion-safe:animate-spin" aria-hidden="true" /> : null}
          {busy ? "Checking..." : "Check again"}
        </Button>
      </div>
      {(busy && live) || (ended && run.state !== "done") ? <CaptureRunStatus run={run} live={live} /> : null}
      {live && ended && runNeedsSignIn(run) ? (
        <SignInButton channelId={target.channelId} retry={run.target ?? target} />
      ) : null}
    </div>
  );
}

/**
 * Shown where a capture has not stored anything yet; never shown as zeros. With `capture`, a Capture now button starts
 * exactly that capture where the server allows it, and the terminal command stays one click away; elsewhere the
 * command is shown as before. `command` alone is for steps the page cannot take, such as the first setup.
 *
 * With a `check` whose outcome is `empty`, a capture did ask and Studio had nothing: the card names the section, the
 * reason when the page can tell (a video published in the last two days), when it was checked, and a small
 * Check again instead of Capture now.
 */
export function NotCaptured({
  what,
  command,
  capture,
  check,
  section,
  context,
}: {
  what: string;
  command?: string;
  capture?: CaptureTarget;
  check?: Check | null;
  section?: CheckedSection;
  context?: CheckedContext;
}) {
  const can = useCanCapture();
  const demo = useDemo();
  const shown = demo ? undefined : capture ? captureCommand(capture) : command;
  const checked = section ? checkedState(check, section, context) : null;
  const action = emptyCardAction(checked, {
    target: Boolean(capture),
    canCapture: can === true,
    command: Boolean(shown),
  });
  const button = action === "capture_now" || action === "check_again";
  if (checked)
    return (
      <Alert
        role={button ? "group" : "status"}
        className="border-dashed bg-card px-5 py-4 [&>svg]:text-muted-foreground"
      >
        <SearchCheckIcon aria-hidden="true" />
        <AlertTitle className="font-semibold">{checked.title}</AlertTitle>
        <AlertDescription className="min-w-0">
          {checked.reason ? <p>{checked.reason}</p> : null}
          <p className="text-muted-foreground">{checked.checked}</p>
          {action === "check_again" && capture ? (
            <CheckAgain target={capture} />
          ) : shown ? (
            <p>
              Run{" "}
              <code className="rounded-sm bg-inset px-1.5 py-0.5 font-mono text-xs text-inset-foreground">{shown}</code>{" "}
              to check again.
            </p>
          ) : null}
        </AlertDescription>
      </Alert>
    );
  return (
    <Alert role={button ? "group" : "status"} className="border-dashed bg-card px-5 py-4 [&>svg]:text-info">
      <DatabaseIcon aria-hidden="true" />
      <AlertTitle className="font-semibold">Not captured yet.</AlertTitle>
      <AlertDescription className={cn(button && "min-w-0")}>
        <p>{what}</p>
        {button && capture ? <CaptureNow target={capture} /> : shown ? <InlineCommand command={shown} /> : null}
      </AlertDescription>
    </Alert>
  );
}
