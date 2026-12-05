"use client";

import {
  CheckCheckIcon,
  FilmIcon,
  MessageCircleQuestionIcon,
  MessageSquareIcon,
  MessageSquareOffIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { CAPTION, ControlField } from "@/components/controls/control-field";
import { PeriodPicker } from "@/components/controls/period-picker";
import { SelectField } from "@/components/controls/select-field";
import { CommentItem } from "@/components/data/comment-item";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { SectionGroup } from "@/components/layout/section-group";
import { ChannelGate } from "@/components/states/channel-gate";
import { EmptyState } from "@/components/states/empty-state";
import { ErrorAlert } from "@/components/states/error-alert";
import { NotCaptured } from "@/components/states/not-captured";
import { ViewError } from "@/components/states/view-error";
import { RowsSkeleton, ViewSkeleton } from "@/components/states/view-skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Toggle } from "@/components/ui/toggle";
import { IconTile } from "@/components/vellum/icon-tile";
import { StatList, StatListItem } from "@/components/vellum/stat-strip";
import { useApi } from "@/hooks/use-api";
import { useHideNames } from "@/hooks/use-hide-names";
import { useParam, useSetParams, useVideoHref } from "@/hooks/use-params";
import { usePeriod } from "@/hooks/use-period";
import { type Channel, type ChannelComments, type CommentSummary, type CommentThread, enc, qs } from "@/lib/api";
import type { CaptureTarget } from "@/lib/capture-run";
import { formatDay, formatMoment, formatNumber } from "@/lib/format";
import { channelKey } from "@/lib/nav";
import { cn } from "@/lib/utils";

const TITLE = "Comments";
const PAGE = 50;
const SKELETON = <ViewSkeleton variant="comments" />;
const FACTS = ["published comments only", "dates are approximate"];

type Query = Record<string, string | number | null>;

/** What an empty list says, without filters and with them. */
type Empty = { title: string; description?: string; filtered: string };

function percent(share: number | null): string {
  return share === null ? "n/a" : `${formatNumber(share * 100)}%`;
}

/** The search box: it writes `?q=` a moment after typing stops, and follows the URL when it changes elsewhere. */
function SearchField({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  const id = useId();
  const [text, setText] = useState(value);
  useEffect(() => {
    setText((t) => (t.trim() === value ? t : value));
  }, [value]);
  useEffect(() => {
    if (text.trim() === value) return;
    const timer = setTimeout(() => onChange(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text, value, onChange]);
  return (
    <ControlField label="Search" htmlFor={id} className="w-full sm:w-72">
      <Input
        id={id}
        type="search"
        value={text}
        maxLength={100}
        placeholder="Words or a name"
        autoComplete="off"
        onChange={(e) => setText(e.target.value)}
      />
    </ControlField>
  );
}

function ThreadList({
  threads,
  hideNames,
  videoHref,
}: {
  threads: CommentThread[];
  hideNames: boolean;
  videoHref: ((id: string) => string) | undefined;
}) {
  return (
    <ol className="m-0 flex list-none flex-col divide-y p-0">
      {threads.map((t) => (
        <li key={t.id} className="py-4 first:pt-0 last:pb-0">
          <CommentItem comment={t} hideNames={hideNames} videoHref={videoHref} />
        </li>
      ))}
    </ol>
  );
}

/** A further page of threads, fetched when "Show more" asks for it. */
function MoreThreads({
  path,
  hideNames,
  videoHref,
}: {
  path: string;
  hideNames: boolean;
  videoHref: ((id: string) => string) | undefined;
}) {
  const { data, error } = useApi<ChannelComments>(path);
  if (error) return <ErrorAlert error={error} />;
  if (!data) return <RowsSkeleton rows={4} label="Loading more comments..." />;
  return <ThreadList threads={data.threads} hideNames={hideNames} videoHref={videoHref} />;
}

function Threads({
  data,
  base,
  query,
  hideNames,
  filtered,
  empty,
  videoHref,
}: {
  data: ChannelComments;
  base: string;
  query: Query;
  hideNames: boolean;
  filtered: boolean;
  empty: Empty;
  videoHref: ((id: string) => string) | undefined;
}) {
  const [pages, setPages] = useState(1);
  if (!data.total)
    return filtered ? (
      <EmptyState compact title="No comments match these filters." description={empty.filtered} />
    ) : (
      <EmptyState compact title={empty.title} description={empty.description} />
    );
  const shown = Math.min(data.total, pages * PAGE);
  return (
    <div className="flex flex-col gap-4">
      <ThreadList threads={data.threads} hideNames={hideNames} videoHref={videoHref} />
      {Array.from({ length: pages - 1 }, (_, i) => i + 1).map((p) => (
        <div key={p} className="border-t pt-4">
          <MoreThreads
            path={`${base}${qs({ ...query, offset: p * PAGE })}`}
            hideNames={hideNames}
            videoHref={videoHref}
          />
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <p className="m-0 text-xs text-muted-foreground tabular-nums">
          {formatNumber(shown)} of {formatNumber(data.total)} threads
        </p>
        {shown < data.total ? (
          <Button variant="outline" onClick={() => setPages((p) => p + 1)}>
            Show {formatNumber(Math.min(PAGE, data.total - shown))} more
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** The thread filters in the URL that every thread list shares: `?q=`, `?unanswered=1` and `?questions=1`. */
function useThreadFilters() {
  const unanswered = useParam("unanswered") === "1";
  const questions = useParam("questions") === "1";
  const q = useParam("q") ?? "";
  return {
    unanswered,
    questions,
    q,
    active: unanswered || questions || Boolean(q),
    query: { unanswered: unanswered ? 1 : null, questions: questions ? 1 : null, q: q || null } as Query,
  };
}

/** The three-figure summary over the comments the list covers. */
function CommentStats({
  summary: s,
  title,
  description,
}: {
  summary: CommentSummary;
  title: string;
  description: ReactNode;
}) {
  return (
    <SectionGroup title={title} description={description}>
      <StatList>
        <StatListItem
          label="Comments by viewers"
          icon={
            <IconTile tone="brand" size="sm">
              <MessageSquareIcon />
            </IconTile>
          }
          value={formatNumber(s.comments)}
          note={`${formatNumber(s.threads)} threads, ${formatNumber(s.replies)} replies`}
        />
        <StatListItem
          label="Threads answered"
          icon={
            <IconTile tone="success" size="sm">
              <CheckCheckIcon />
            </IconTile>
          }
          value={percent(s.shareAnswered)}
          note={`${formatNumber(s.answered)} of ${formatNumber(s.threads)} have a reply from you`}
        />
        <StatListItem
          label="Not answered"
          icon={
            <IconTile tone="warning" size="sm">
              <MessageSquareOffIcon />
            </IconTile>
          }
          value={formatNumber(s.unanswered)}
          note="threads by viewers without your reply"
        />
      </StatList>
    </SectionGroup>
  );
}

/**
 * The "Threads" card: search, the optional video select, the Not answered and Questions toggles, then the threads,
 * dimmed while a filter loads, 50 at a time.
 */
function ThreadsCard({
  data,
  base,
  query,
  path,
  loading,
  filtered,
  extraFilters,
  empty,
  videoHref,
}: {
  data: ChannelComments;
  base: string;
  query: Query;
  path: string;
  loading: boolean;
  filtered: boolean;
  extraFilters?: ReactNode;
  empty: Empty;
  videoHref?: (id: string) => string;
}) {
  const set = useSetParams();
  const [hideNames] = useHideNames();
  const f = useThreadFilters();
  return (
    <SectionCard
      title="Threads"
      description="Newest first, with the replies Studio sends inline (up to 10 per thread). Times are Studio's own; hover one for its approximate date."
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end gap-3">
          <SearchField value={f.q} onChange={(next) => set({ q: next || null })} />
          {extraFilters}
          <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className={cn(CAPTION, "mb-1.5 p-0")}>Show only</legend>
            <div className="flex flex-wrap gap-2">
              <Toggle
                variant="outline"
                className="px-3"
                pressed={f.unanswered}
                onPressedChange={(on) => set({ unanswered: on ? 1 : null })}
              >
                <MessageSquareOffIcon aria-hidden="true" />
                Not answered
              </Toggle>
              <Toggle
                variant="outline"
                className="px-3"
                pressed={f.questions}
                onPressedChange={(on) => set({ questions: on ? 1 : null })}
              >
                <MessageCircleQuestionIcon aria-hidden="true" />
                Questions
              </Toggle>
            </div>
          </fieldset>
        </div>
        <div aria-busy={loading} className={cn("transition-opacity", loading && "opacity-60")}>
          <Threads
            key={path}
            data={data}
            base={base}
            query={query}
            hideNames={hideNames}
            filtered={filtered}
            empty={empty}
            videoHref={videoHref}
          />
        </div>
      </div>
    </SectionCard>
  );
}

function CommentsBody({ channel }: { channel: Channel }) {
  const set = useSetParams();
  const period = usePeriod();
  const videoHref = useVideoHref();
  const videoId = useParam("id");
  const filters = useThreadFilters();
  const base = `/api/channels/${enc(channel.id)}/comments`;
  const query: Query = { ...period.query, id: videoId, ...filters.query, limit: PAGE };
  const path = `${base}${qs(query)}`;
  const { data, error, loading } = useApi<ChannelComments>(path);
  if (error) return <ViewError title={TITLE} error={error} />;
  if (!data) return SKELETON;

  const d = data;
  const captureTarget: CaptureTarget = { channelId: channel.id, channelKey: channelKey(channel), preset: "quick" };
  const videoOptions = [
    { value: "", label: "All videos and posts" },
    ...(videoId && !d.videos.some((v) => v.id === videoId) ? [{ value: videoId, label: "This video" }] : []),
    ...d.videos.map((v) => ({
      value: v.id,
      label: `${v.contentKind === "post" ? "Post: " : ""}${v.title ?? v.id} (${formatNumber(v.comments)})`,
    })),
  ];

  return (
    <>
      <PageHeader
        title={TITLE}
        facts={[d.capturedAt ? `captured ${formatMoment(d.capturedAt)}` : "not captured yet", ...FACTS]}
        actions={<PeriodPicker range={d.range} bounds={d.span} />}
      />
      {!d.capturedAt ? (
        <NotCaptured
          what="No comments stored for this channel."
          capture={captureTarget}
          check={d.check}
          section="comments"
        />
      ) : (
        <>
          <CommentStats
            summary={d.summary}
            title="In this period"
            description={
              <>
                {d.range ? `${formatDay(d.range.from)} to ${formatDay(d.range.to)}` : "Every stored comment"}, by the
                day each comment was written. Studio shows only relative times such as &ldquo;3 days ago&rdquo;, so the
                days are estimates. Comments by your own channel are not counted.
              </>
            }
          />
          <ThreadsCard
            data={d}
            base={base}
            query={query}
            path={path}
            loading={loading}
            videoHref={videoHref}
            filtered={Boolean(videoId) || filters.active}
            empty={{
              title: "No comments in this period.",
              description: "Pick a longer period to see older ones.",
              filtered: "Clear a filter or pick a longer period.",
            }}
            extraFilters={
              <SelectField
                label="Video"
                icon={FilmIcon}
                value={videoId ?? ""}
                options={videoOptions}
                onChange={(v) => set({ id: v || null })}
              />
            }
          />
        </>
      )}
    </>
  );
}

export function CommentsView() {
  return <ChannelGate skeleton={SKELETON}>{(channel) => <CommentsBody channel={channel} />}</ChannelGate>;
}

/**
 * The video's Comments tab: every stored thread on the one video, whatever the period, with the same summary, search
 * and toggles as the Comments view but no video select.
 */
export function VideoCommentsTab({
  channelId,
  videoId,
  captureTarget,
}: {
  channelId: string;
  videoId: string;
  captureTarget: CaptureTarget;
}) {
  const filters = useThreadFilters();
  const base = `/api/channels/${enc(channelId)}/comments`;
  const query: Query = { days: 0, id: videoId, ...filters.query, limit: PAGE };
  const path = `${base}${qs(query)}`;
  const { data, error, loading } = useApi<ChannelComments>(path);
  if (error) return <ViewError title={TITLE} error={error} />;
  if (!data) return SKELETON;

  const d = data;
  return (
    <>
      <PageHeader
        title={TITLE}
        facts={[
          d.capturedAt ? `captured ${formatMoment(d.capturedAt)}` : "not captured yet",
          "every stored comment",
          ...FACTS,
        ]}
      />
      {!d.capturedAt ? (
        <NotCaptured
          what="No comments stored for this channel."
          capture={captureTarget}
          check={d.check}
          section="comments"
        />
      ) : (
        <>
          <CommentStats
            summary={d.summary}
            title="On this video"
            description={
              <>
                Every stored comment on this video, whatever the period. Studio shows only relative times such as
                &ldquo;3 days ago&rdquo;, so the dates are estimates. Comments by your own channel are not counted.
              </>
            }
          />
          <ThreadsCard
            data={d}
            base={base}
            query={query}
            path={path}
            loading={loading}
            filtered={filters.active}
            empty={{ title: "No comments stored for this video.", filtered: "Clear a filter to see them all." }}
          />
        </>
      )}
    </>
  );
}
