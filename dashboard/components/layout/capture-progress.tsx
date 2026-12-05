"use client";

import { LoaderCircleIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { statusText } from "@/lib/capture";
import { type CaptureRun, isRunBusy, progressText } from "@/lib/capture-run";
import { cn } from "@/lib/utils";

/** A determinate bar for the run's tasks; its width is set through the CSSOM because the CSP refuses `style=`. */
export function RunProgress({ done, total }: { done: number; total: number }) {
  const fill = useRef<HTMLDivElement>(null);
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  useEffect(() => {
    if (fill.current) fill.current.style.width = `${pct}%`;
  }, [pct]);
  return (
    <div
      role="progressbar"
      aria-label="Capture progress"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-valuetext={`${done} of ${total} tasks`}
      className="h-2 w-full overflow-hidden rounded-full bg-inset forced-colors:border"
    >
      <div ref={fill} className="h-full w-0 rounded-full bg-primary transition-[width] forced-colors:bg-[Highlight]" />
    </div>
  );
}

export const captureProgressText = (run: CaptureRun) => progressText(run, statusText);

/**
 * The run's line, with a spinner while it goes and the task bar once counts are known. It is an `aria-live` region
 * unless `live` is false, so a run shown in several places on the page is announced once.
 */
export function CaptureRunStatus({
  run,
  live = true,
  className,
}: {
  run: CaptureRun;
  live?: boolean;
  className?: string;
}) {
  const busy = isRunBusy(run);
  return (
    <div className={cn("flex flex-col gap-2 rounded-lg border bg-card p-3", className)}>
      <p
        role={live ? "status" : undefined}
        aria-live={live ? "polite" : undefined}
        className="m-0 flex items-center gap-2 text-sm"
      >
        {busy ? <LoaderCircleIcon className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" /> : null}
        {captureProgressText(run)}
      </p>
      {run.progress ? <RunProgress done={run.progress.done} total={run.progress.total} /> : null}
    </div>
  );
}
