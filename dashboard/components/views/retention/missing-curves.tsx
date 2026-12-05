"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { CaptureNow, InlineCommand } from "@/components/states/not-captured";
import { Button } from "@/components/ui/button";
import { useDemo } from "@/hooks/use-api";
import { useCanCapture } from "@/hooks/use-capture-run";
import { useVideoHref } from "@/hooks/use-params";
import type { Channel, RetentionList } from "@/lib/api";
import { type CaptureTarget, captureCommand } from "@/lib/capture-run";
import { CAPTURE_THEM_MAX, captureThemLabel, missingCurvesText, retentionGapText } from "@/lib/checks";
import { channelKey } from "@/lib/nav";

/**
 * The quiet line under the Retention list on the videos without a curve: how many, and why, from the server's reasons.
 * "Capture them" starts one capture of the videos no capture asked yet (oldest first, at most 20), through the page's
 * shared run; where the page cannot capture it shows the command. "Show them" lists them muted with one reason each.
 */
export function MissingCurves({ channel, list }: { channel: Channel; list: RetentionList }) {
  const can = useCanCapture();
  const demo = useDemo();
  const videoHref = useVideoHref();
  const [shown, setShown] = useState(false);
  const listId = useId();
  const line = missingCurvesText(list.counts);
  if (!line) return null;

  const never = list.missing
    .filter((r) => r.reason === "not_captured")
    .sort((a, b) => (a.publishedAt ?? "").localeCompare(b.publishedAt ?? ""))
    .slice(0, CAPTURE_THEM_MAX)
    .map((r) => r.id);
  const target: CaptureTarget = { channelId: channel.id, channelKey: channelKey(channel), videoIds: never };

  return (
    <div className="mt-4 flex min-w-0 flex-col gap-3 border-t pt-4 text-sm text-muted-foreground">
      <p className="m-0">
        {line}{" "}
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto px-0 align-baseline"
          aria-expanded={shown}
          aria-controls={listId}
          onClick={() => setShown((v) => !v)}
        >
          {shown ? "Hide them" : "Show them"}
        </Button>
      </p>
      {never.length && can === true ? (
        <CaptureNow target={target} label={captureThemLabel(list.counts.notCaptured)} what="them" />
      ) : never.length && can === false && !demo ? (
        <InlineCommand command={captureCommand(target)} what="them" />
      ) : null}
      <div id={listId} hidden={!shown}>
        {shown ? (
          <ul aria-label="Videos without a retention curve" className="m-0 flex list-none flex-col gap-2 p-0">
            {list.missing.map((r) => (
              <li key={r.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                <Link
                  href={videoHref(r.id)}
                  className="min-w-0 max-w-[32rem] truncate underline-offset-4 hover:text-foreground hover:underline focus-visible:underline"
                >
                  {r.title ?? r.id}
                </Link>
                <span className="text-xs">{r.reason ? retentionGapText(r.reason, r.check) : null}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
