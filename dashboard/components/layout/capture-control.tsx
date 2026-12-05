"use client";

import {
  ArrowRightIcon,
  ChevronDownIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
  TimerIcon,
  TriangleAlertIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { StatusDot } from "@/components/vellum/status-dot";
import { useApi, useHealth } from "@/hooks/use-api";
import { useCapturePreset } from "@/hooks/use-capture-preset";
import { captureRuns, useCanSignIn, useCaptureRun } from "@/hooks/use-capture-run";
import { useChannel } from "@/hooks/use-channel";
import { useHref } from "@/hooks/use-params";
import { type CaptureInfo, type Channel, enc, type RunRow } from "@/lib/api";
import { autoCaptureText, triggerText } from "@/lib/auto-capture";
import {
  captureButtonLabel,
  durationText,
  estimateText,
  FRESHNESS_TONE,
  freshness,
  modeText,
  PRESETS,
  runDuration,
  sessionText,
  statusText,
  tasksText,
  videoPlanText,
} from "@/lib/capture";
import { type CaptureRun, type CaptureTarget, captureCommand, isRunBusy, runNeedsSignIn } from "@/lib/capture-run";
import { formatAgo, formatNumber, formatShortMoment } from "@/lib/format";
import { channelKey, channelName } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { CaptureRunStatus, captureProgressText } from "./capture-progress";
import { ChannelAvatar } from "./channel-switcher";
import { CopyCommand } from "./copy-command";
import { NoticeAlert } from "./notice-review";
import { SignInButton } from "./sign-in-button";

const STATUS_VARIANT: Record<string, "success" | "warning" | "danger" | "info" | "secondary"> = {
  done: "success",
  partial: "warning",
  failed: "danger",
  needs_login: "danger",
  cancelled: "secondary",
  running: "info",
  planned: "info",
};

function Fact({ term, children, className }: { term: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <dt className="text-xs leading-4 font-medium text-muted-foreground">{term}</dt>
      <dd className="m-0 text-sm leading-5">{children}</dd>
    </div>
  );
}

function RecentRuns({ runs, historyHref }: { runs: RunRow[] | null; historyHref: string }) {
  return (
    <section aria-labelledby="capture-recent" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h3 id="capture-recent" className="m-0 text-sm font-semibold">
          Recent runs
        </h3>
        <Link
          href={historyHref}
          className="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          All runs in History
          <ArrowRightIcon className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
      {runs === null ? (
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-11 rounded-sm" />
          <Skeleton className="h-11 rounded-sm" />
        </div>
      ) : runs.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">No runs yet for this channel.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {runs.map((r) => {
            const took = runDuration(r);
            return (
              <li
                key={r.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm bg-inset px-3 py-2 text-sm"
              >
                <Badge variant={STATUS_VARIANT[r.status] ?? "secondary"}>{statusText(r.status)}</Badge>
                <span className="font-medium capitalize">{r.preset}</span>
                {r.trigger === "schedule" ? <Badge variant="outline">{triggerText(r.trigger)}</Badge> : null}
                <span className="text-muted-foreground">{formatShortMoment(r.startedAt)}</span>
                <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                  {formatNumber(r.requests)} {r.requests === 1 ? "request" : "requests"}
                  {took ? `, ${took}` : ""}
                </span>
                {r.truncatedTasks > 0 ? (
                  <span className="w-full text-xs text-muted-foreground">
                    {formatNumber(r.truncatedTasks)} {r.truncatedTasks === 1 ? "table was" : "tables were"} cut short by
                    Studio's row limit.
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function CaptureDialogBody({ channel, run, dashboard }: { channel: Channel; run: CaptureRun; dashboard: boolean }) {
  const href = useHref();
  const name = channelName(channel);
  const info = useApi<CaptureInfo>(`/api/channels/${enc(channel.id)}/capture`).data;
  const runs = useApi<{ runs: RunRow[] }>(`/api/runs?channel=${enc(channel.id)}&limit=5`).data?.runs ?? null;
  const canSignIn = useCanSignIn(channel.id) === true;
  const [stored] = useCapturePreset();
  const [preset, setPreset] = useState<string | null>(null);
  const picked = preset ?? stored ?? info?.defaultPreset ?? "quick";
  const videoPlan = info ? videoPlanText(info.presets.find((x) => x.name === picked)) : "";
  const groupId = useId();
  const busy = isRunBusy(run);

  const last = runs?.[0] ?? null;
  const session = info ? sessionText(info.setup, { signInButton: canSignIn }) : null;
  const target: CaptureTarget = {
    channelId: channel.id,
    channelKey: channelKey(channel),
    preset: picked,
    origin: "dialog",
  };
  const here = run.channelId === channel.id;
  const needsLogin = (here && runNeedsSignIn(run)) || (run.phase === "idle" && last?.status === "needs_login");
  const noSession = Boolean(info?.setup && !info.setup.session?.hasChannel);
  const command = captureCommand(target);
  const terms = info?.setup?.terms && info.setup.terms !== "accepted" ? info.setup.terms : null;
  const refused = here && run.phase === "ended" && run.problem === "unavailable";
  const off = !dashboard || (refused && !terms);
  const autoText = autoCaptureText(info?.auto);

  return (
    <>
      <DialogHeader className="flex-row items-center gap-3">
        <ChannelAvatar channel={channel} />
        <div className="flex min-w-0 flex-col gap-0.5">
          <DialogTitle className="truncate">Capture {name}</DialogTitle>
          <DialogDescription>{info ? modeText(info.setup) : "Checking how this server captures..."}</DialogDescription>
        </div>
      </DialogHeader>

      <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg bg-inset p-4 sm:grid-cols-3">
        <Fact term="Last capture">
          {channel.lastRun ? (
            <>
              {formatShortMoment(channel.lastRun.startedAt)}
              <span className="block text-xs text-muted-foreground">
                {formatAgo(channel.lastRun.startedAt)}
                {channel.lastRun.trigger === "schedule" ? ", automatic" : ""}
              </span>
            </>
          ) : (
            "Never"
          )}
        </Fact>
        <Fact term="Result">
          {last ? (
            <>
              <Badge variant={STATUS_VARIANT[last.status] ?? "secondary"}>{statusText(last.status)}</Badge>
              <span className="block pt-1 text-xs text-muted-foreground">{tasksText(last)}</span>
            </>
          ) : runs === null ? (
            <Skeleton className="h-5 w-24" />
          ) : (
            "No runs yet"
          )}
        </Fact>
        <Fact term="Sign-in" className="col-span-2 sm:col-span-1">
          {session ? (
            <span className={cn(!session.ok && "text-warning-soft-foreground")}>{session.text}</span>
          ) : (
            <Skeleton className="h-5 w-28" />
          )}
          {canSignIn && noSession && !needsLogin ? <SignInButton channelId={channel.id} className="pt-2" /> : null}
        </Fact>
      </dl>

      {autoText ? (
        <p className="m-0 flex items-center gap-1.5 text-xs text-muted-foreground">
          <TimerIcon className="size-3.5 shrink-0" aria-hidden="true" />
          {autoText}
        </p>
      ) : null}

      {terms ? <NoticeAlert terms={terms} /> : null}

      {needsLogin ? (
        <Alert>
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{noSession ? "Sign in to capture this channel" : "Studio needs you to sign in again"}</AlertTitle>
          <AlertDescription className="flex w-full min-w-0 flex-col gap-2">
            <p className="m-0">
              {canSignIn
                ? "Sign in by hand in the Chrome window this opens; the capture starts again once you are signed in."
                : "Sign in by hand in the window this opens, then start the capture again."}
            </p>
            <SignInButton channelId={channel.id} retry={here && run.target ? run.target : target} />
          </AlertDescription>
        </Alert>
      ) : null}

      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" disabled={busy}>
        <legend className="mb-2 p-0 text-xs leading-4 font-medium text-muted-foreground">Preset</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {PRESETS.map((p) => {
            const plan = info?.presets.find((x) => x.name === p.name);
            const id = `${groupId}-${p.name}`;
            return (
              <label
                key={p.name}
                htmlFor={id}
                className="relative flex cursor-pointer flex-col gap-0.5 rounded-md border bg-card px-3 py-2.5 shadow-control transition-colors hover:bg-accent/60 has-checked:border-primary has-checked:ring-1 has-checked:ring-primary has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-60 forced-colors:has-checked:outline-2 forced-colors:has-checked:outline-[Highlight]"
              >
                <input
                  id={id}
                  type="radio"
                  name={groupId}
                  value={p.name}
                  checked={picked === p.name}
                  onChange={() => setPreset(p.name)}
                  className="sr-only"
                  aria-describedby={`${id}-about`}
                />
                <span className="flex items-center gap-2 text-sm font-semibold">
                  {p.label}
                  {stored === p.name || (!stored && info?.defaultPreset === p.name) ? (
                    <Badge variant="secondary" className="px-1.5 text-[0.6875rem]">
                      default
                    </Badge>
                  ) : null}
                </span>
                <span id={`${id}-about`} className="flex flex-col text-xs text-muted-foreground">
                  <span>{p.short}</span>
                  <span>{info ? durationText(plan) : "Estimating..."}</span>
                </span>
              </label>
            );
          })}
        </div>
        {videoPlan ? <p className="m-0 text-xs text-muted-foreground">{videoPlan}</p> : null}
        <details className="group text-xs text-muted-foreground">
          <summary className="flex w-max cursor-pointer list-none items-center gap-1 rounded-sm py-0.5 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
            Compare presets
            <ChevronDownIcon className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="mt-2 flex flex-col gap-2">
            <table className="w-full border-collapse text-left">
              <caption className="sr-only">What each preset reads and its estimate</caption>
              <thead>
                <tr className="border-b">
                  <th scope="col" className="py-1.5 pr-3 font-medium text-foreground">
                    Preset
                  </th>
                  <th scope="col" className="py-1.5 pr-3 font-medium text-foreground">
                    Reads
                  </th>
                  <th scope="col" className="py-1.5 font-medium text-foreground">
                    Estimate
                  </th>
                </tr>
              </thead>
              <tbody>
                {PRESETS.map((p) => (
                  <tr key={p.name} className="border-b align-top last:border-0">
                    <th scope="row" className="py-1.5 pr-3 font-medium text-foreground">
                      {p.label}
                    </th>
                    <td className="py-1.5 pr-3">{p.reads}.</td>
                    <td className="py-1.5 first-letter:uppercase">
                      {info
                        ? estimateText(
                            info.presets.find((x) => x.name === p.name),
                            info.maxRequests,
                          )
                        : "Estimating..."}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="m-0">
              Estimates are upper bounds from the planner and the server's pace; a run stops at{" "}
              {formatNumber(info?.maxRequests ?? 300)} requests. Thumbnails come from YouTube's image host without your
              session and are not Studio requests.
            </p>
          </div>
        </details>
      </fieldset>

      {off ? (
        <Alert>
          <AlertTitle>Captures from the dashboard are off on this server</AlertTitle>
          <AlertDescription className="flex w-full min-w-0 flex-col gap-2">
            <p className="m-0">Start one in a terminal instead:</p>
            <CopyCommand command={command} className="w-full" />
          </AlertDescription>
        </Alert>
      ) : null}

      {busy || (here && run.phase === "ended") ? <CaptureRunStatus run={run} /> : null}

      <RecentRuns runs={runs} historyHref={href("/history")} />

      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline">Close</Button>
        </DialogClose>
        {dashboard ? (
          <Button onClick={() => void captureRuns.start(target)} disabled={busy || !info?.available}>
            {busy ? (
              <LoaderCircleIcon className="motion-safe:animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCwIcon aria-hidden="true" />
            )}
            {busy ? "Capturing..." : "Start capture"}
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}

/**
 * The capture icon button of the top bar with the freshness of the last run as a dot and in words, and the dialog it
 * opens: setup, presets with planned requests, progress and recent runs. The run is the page's shared one, so a
 * capture started from a "not captured yet" state shows here too. On the demo server only the freshness is shown.
 */
export function CaptureControl({ freshnessClassName }: { freshnessClassName?: string }) {
  const { channel } = useChannel();
  const health = useHealth();
  const run = useCaptureRun();
  const busy = isRunBusy(run);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  if (!channel) return null;
  const last = channel.lastRun;
  if (health?.demo)
    return (
      <span className={cn("text-xs whitespace-nowrap text-muted-foreground", freshnessClassName)}>
        <span className="sr-only">Last capture </span>
        {last ? formatAgo(last.startedAt, now) : "not captured"}
      </span>
    );
  const tone = busy ? "info" : FRESHNESS_TONE[freshness(last, now)];
  const label = busy ? `Capture, ${captureProgressText(run).replace(/\.$/, "")}` : captureButtonLabel(last, now);
  const fromHere = !run.target?.origin || run.target.origin === "dialog";

  return (
    <>
      <span className={cn("text-xs whitespace-nowrap text-muted-foreground", freshnessClassName)} aria-hidden="true">
        {busy
          ? "capturing"
          : last
            ? `${formatAgo(last.startedAt, now)}${last.trigger === "schedule" ? " (automatic)" : ""}`
            : "not captured"}
      </span>
      <Dialog open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DialogTrigger asChild>
              <Button variant="outline" size="icon" aria-label={label} data-slot="capture-trigger" className="relative">
                <RefreshCwIcon className={cn(busy && "motion-safe:animate-spin")} aria-hidden="true" />
                <StatusDot tone={tone} pulse={busy} className="absolute top-0.5 right-0.5" />
              </Button>
            </DialogTrigger>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
        <DialogContent className="sm:max-w-2xl">
          <CaptureDialogBody channel={channel} run={run} dashboard={Boolean(health?.capture.dashboard)} />
        </DialogContent>
      </Dialog>
      {!open && fromHere && run.phase !== "idle" ? (
        <span role="status" aria-live="polite" className="sr-only">
          {captureProgressText(run)}
        </span>
      ) : null}
    </>
  );
}
