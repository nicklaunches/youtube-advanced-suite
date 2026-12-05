"use client";

import { LoaderCircleIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { captureRuns, runDeps, useCanSetUp } from "@/hooks/use-capture-run";
import type { SetupAnswer, TermsState } from "@/lib/api";
import { acceptNotice, loadSetup, noticeParagraphs } from "@/lib/setup";
import { cn } from "@/lib/utils";
import { CopyCommand } from "./copy-command";

/** One paragraph of the notice, with its `code` spans as code; never parsed as HTML. */
function NoticeText({ text }: { text: string }) {
  const parts = text.split("`");
  return (
    <p className="m-0">
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed paragraph never move.
          <code key={i} className="rounded-sm bg-card px-1 font-mono text-xs">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </p>
  );
}

/**
 * The Terms-of-Service notice as this version ships it, read from the server, with an Accept button. Accepting sends
 * the hash of the text shown here, and only on the user's click; the server refuses any other hash. Inline, not a
 * dialog, so it also fits inside the capture dialog and the add-channel dialog.
 */
export function NoticeReview({
  onAccepted,
  onCancel,
  acceptLabel = "Accept",
  className,
}: {
  onAccepted: () => void;
  onCancel?: () => void;
  acceptLabel?: string;
  className?: string;
}) {
  const [setup, setSetup] = useState<SetupAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const titleId = useId();

  useEffect(() => {
    let live = true;
    loadSetup(runDeps).then(
      (s) => {
        if (live) setSetup(s);
      },
      (e: Error) => {
        if (live) setError(e.message);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const accept = async () => {
    if (!setup) return;
    setAccepting(true);
    setError(null);
    try {
      await acceptNotice(runDeps, setup.notice.sha256);
      onAccepted();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAccepting(false);
    }
  };

  if (error && !setup)
    return (
      <div className={cn("flex min-w-0 flex-col gap-2", className)}>
        <p className="m-0 text-sm">The notice could not be loaded: {error}.</p>
        <CopyCommand command="plaudo-yt init" label="Read and accept it in a terminal" className="w-full" />
      </div>
    );

  return (
    <section aria-labelledby={titleId} className={cn("flex min-w-0 flex-col gap-3", className)}>
      <h3 id={titleId} className="m-0 text-sm font-semibold">
        {setup?.terms === "changed" ? "The notice changed since you accepted it" : "Read the notice first"}
      </h3>
      <p className="m-0 text-sm text-muted-foreground">
        Accepting it here does what typing yes in plaudo-yt init does.
      </p>
      {setup ? (
        <ScrollArea
          tabIndex={0}
          role="region"
          aria-label="Notice"
          className="max-h-64 rounded-md border bg-inset p-4 text-sm leading-relaxed"
        >
          <div className="flex flex-col gap-3">
            {noticeParagraphs(setup.notice.text).map((b, i) =>
              b.kind === "heading" ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: the notice's blocks never move.
                <p key={i} className="m-0 font-semibold">
                  {b.text}
                </p>
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: the notice's blocks never move.
                <NoticeText key={i} text={b.text} />
              ),
            )}
          </div>
        </ScrollArea>
      ) : (
        <Skeleton className="h-40 rounded-md" aria-label="Loading the notice" />
      )}
      <p role="status" aria-live="polite" className={cn("m-0 text-sm", !error && "sr-only")}>
        {error ? `The notice was not accepted: ${error}.` : ""}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => void accept()} disabled={!setup || accepting}>
          {accepting ? <LoaderCircleIcon className="motion-safe:animate-spin" aria-hidden="true" /> : null}
          {acceptLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="outline" onClick={onCancel} disabled={accepting}>
            Cancel
          </Button>
        ) : null}
      </div>
    </section>
  );
}

/**
 * What to do when the notice is not accepted (or changed since): a Review and accept button that shows the notice
 * inline, or `plaudo-yt init` where the server cannot record it from the page.
 */
export function NoticeStep({ terms }: { terms: Exclude<TermsState, "accepted"> }) {
  const can = useCanSetUp();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <p className="m-0">
        {terms === "changed"
          ? "Read the new notice and accept it again before the next capture."
          : "Read the notice and accept it before the first capture."}
      </p>
      {can !== true ? (
        <CopyCommand command="plaudo-yt init" label="Run in a terminal" className="w-full" />
      ) : open ? (
        <NoticeReview
          onAccepted={() => {
            setOpen(false);
            captureRuns.clear();
          }}
          onCancel={() => setOpen(false)}
        />
      ) : (
        <div>
          <Button type="button" size="sm" onClick={() => setOpen(true)}>
            Review and accept
          </Button>
        </div>
      )}
    </div>
  );
}

/** The capture dialog's alert for a notice that changed since it was accepted, or was never accepted here. */
export function NoticeAlert({ terms }: { terms: Exclude<TermsState, "accepted"> }) {
  return (
    <Alert>
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>{terms === "changed" ? "The notice changed" : "The notice is not accepted yet"}</AlertTitle>
      <AlertDescription className="flex w-full min-w-0 flex-col gap-2">
        <NoticeStep terms={terms} />
      </AlertDescription>
    </Alert>
  );
}
