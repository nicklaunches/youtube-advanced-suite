"use client";

import { ExternalLinkIcon, LoaderCircleIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { loginRuns, runDeps, useCaptureRun, useLoginRun } from "@/hooks/use-capture-run";
import { ADD_CHANNEL_ORIGIN, FIRST_CAPTURE_PRESET, isChoosing, isLoginBusy, isRunBusy } from "@/lib/capture-run";
import { loadSetup } from "@/lib/setup";
import { cn } from "@/lib/utils";
import { CaptureRunStatus } from "./capture-progress";
import { ChannelChoice } from "./channel-choice";
import { NoticeReview } from "./notice-review";
import { CancelSignIn, SignInLine } from "./sign-in-button";

/**
 * Adds a channel from the page, as `plaudo-yt init`, `login` and `capture` would: the notice first when this data
 * folder has not accepted it (an explicit Accept), then the sign-in in the tool's own Chrome window on a profile of its
 * own, then a Full capture of the channel Studio showed, each with its progress. The caller shows the commands too.
 */
export function AddChannelFlow({ label, className }: { label: string; className?: string }) {
  const login = useLoginRun();
  const run = useCaptureRun();
  const [step, setStep] = useState<"idle" | "checking" | "notice">("idle");
  const [problem, setProblem] = useState<string | null>(null);

  const signIn = () => {
    setStep("idle");
    void loginRuns.startNew({ capture: FIRST_CAPTURE_PRESET });
  };
  const begin = async () => {
    setProblem(null);
    setStep("checking");
    try {
      const setup = await loadSetup(runDeps);
      if (setup.terms === "accepted") signIn();
      else setStep("notice");
    } catch (e) {
      setStep("idle");
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };

  const mine = login.isNew && login.phase !== "idle";
  const signingIn = mine && isLoginBusy(login);
  const choosing = mine && isChoosing(login);
  const capture = run.target?.origin === ADD_CHANNEL_ORIGIN && run.phase !== "idle";
  const busy = isLoginBusy(login) || isRunBusy(run) || step === "checking";

  if (step === "notice")
    return (
      <NoticeReview
        className={className}
        acceptLabel="Accept and sign in"
        onAccepted={signIn}
        onCancel={() => setStep("idle")}
      />
    );

  return (
    <div className={cn("flex min-w-0 flex-col gap-3", className)}>
      <div className={cn("flex flex-wrap items-center gap-2", choosing && "hidden")}>
        {signingIn ? (
          <CancelSignIn login={login} />
        ) : (
          <Button type="button" onClick={() => void begin()} disabled={busy}>
            {step === "checking" ? (
              <LoaderCircleIcon className="motion-safe:animate-spin" aria-hidden="true" />
            ) : (
              <ExternalLinkIcon aria-hidden="true" />
            )}
            {label}
          </Button>
        )}
        {isLoginBusy(login) && !mine ? (
          <span className="text-xs text-muted-foreground">Another sign-in is in progress.</span>
        ) : isRunBusy(run) && !capture ? (
          <span className="text-xs text-muted-foreground">
            A capture is running; add the channel once it has ended.
          </span>
        ) : null}
      </div>
      {problem ? <p className="m-0 text-sm">The page could not start it: {problem}. Use the commands below.</p> : null}
      <SignInLine login={login} shown={mine} />
      {choosing ? (
        <ChannelChoice login={login} shown>
          <CancelSignIn login={login} />
        </ChannelChoice>
      ) : null}
      {capture ? <CaptureRunStatus run={run} /> : null}
    </div>
  );
}
