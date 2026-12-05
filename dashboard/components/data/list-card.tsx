"use client";

import {
  CalendarIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  RepeatIcon,
  UserIcon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import Link from "next/link";
import { useId } from "react";
import { CsvButton } from "@/components/data/csv-button";
import { type Column, cellLinkClass, DataTable } from "@/components/data/data-table";
import { VideoCell } from "@/components/data/video-cell";
import { EmptyState } from "@/components/states/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { IconTile } from "@/components/vellum/icon-tile";
import { ProgressMeter } from "@/components/vellum/progress-meter";
import { StatList, StatListItem } from "@/components/vellum/stat-strip";
import { useVideoHref } from "@/hooks/use-params";
import { useUrlChoice, useUrlFlag } from "@/hooks/use-url-state";
import type { InsightList, InsightListRow } from "@/lib/api";
import type { CsvCell } from "@/lib/csv";
import { cardPeriodLabel } from "@/lib/format";
import { tableParam, variantValues } from "@/lib/url-state";

/** True when the row's figure is only its share written out, so a second column would repeat it. */
const valueIsShare = (r: InsightListRow) =>
  r.share !== null && r.value !== null && /%$/.test(r.valueText ?? "") && Math.abs(r.value - r.share * 100) < 0.6;

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const shareText = (share: number) => `${(share * 100).toFixed(1)}%`;

const na = <span className="text-muted-foreground">n/a</span>;

const LIMIT = 10;

function listColumns(l: InsightList, videoHref: (id: string) => string): Column<InsightListRow>[] {
  const rows = l.rows;
  const kind = rows.find((r) => r.itemKind)?.itemKind;
  const research = l.tab === "research";
  const columns: Column<InsightListRow>[] = [
    {
      key: "item",
      label: kind === "video" ? "Video" : kind === "channel" ? "Channel" : "Name",
      value: (r) => r.title ?? r.itemId ?? "",
      render: (r) =>
        r.own && r.itemKind === "video" && r.itemId ? (
          <VideoCell
            videoId={r.itemId}
            title={r.title ?? r.itemId}
            href={videoHref(r.itemId)}
            thumbnailVersion={r.thumbnailVersion}
          />
        ) : r.own && r.itemId ? (
          <Link className={cellLinkClass()} href={videoHref(r.itemId)} title={r.title ?? r.itemId}>
            {r.title ?? r.itemId}
          </Link>
        ) : (
          (r.title ?? r.itemId ?? na)
        ),
    },
  ];
  if (rows.some((r) => r.subtitle))
    columns.push({ key: "details", label: research ? "Channel and details" : "Details", value: (r) => r.subtitle });
  if (rows.some((r) => r.valueText) && !rows.every((r) => r.valueText === null || valueIsShare(r)))
    columns.push({
      key: "value",
      label: research ? "Outlier" : "Value",
      numeric: true,
      value: (r) => r.value ?? r.valueText,
      render: (r) => r.valueText ?? na,
    });
  if (rows.some((r) => r.share !== null))
    columns.push({
      key: "share",
      label: "Share",
      numeric: true,
      bar: true,
      value: (r) => (r.share === null ? null : Math.round(r.share * 10000) / 100),
      render: (r) => (r.share === null ? na : shareText(r.share)),
    });
  return columns;
}

/** A segment's icon by what it names (new, casual, returning viewers), for the headline list. */
function segmentIcon(title: string | null) {
  const t = (title ?? "").toLowerCase();
  if (/new/.test(t)) return UserPlusIcon;
  if (/regular|returning|loyal/.test(t)) return RepeatIcon;
  if (/casual/.test(t)) return UserIcon;
  return UsersIcon;
}

const SEGMENT_TONES = ["brand", "info", "success"] as const;

/** Two or three figures that split one whole (returning and new viewers), as a headline list with share bars. */
function SegmentList({ list, caption }: { list: InsightList; caption: string }) {
  return (
    <StatList aria-label={caption} className="shadow-control">
      {list.rows.map((r, i) => {
        const Icon = segmentIcon(r.title);
        const name = r.title ?? r.itemId ?? "n/a";
        return (
          <StatListItem
            key={r.idx}
            label={name}
            value={r.valueText ?? (r.share === null ? "n/a" : shareText(r.share))}
            icon={
              <IconTile size="sm" tone={SEGMENT_TONES[i % SEGMENT_TONES.length]}>
                <Icon />
              </IconTile>
            }
            note={
              r.share === null ? null : (
                <ProgressMeter
                  size="sm"
                  value={r.share * 100}
                  label={`${name}, share`}
                  valueText={shareText(r.share)}
                  className="mt-1.5"
                />
              )
            }
          />
        );
      })}
    </StatList>
  );
}

function ListToolbar({
  rows,
  columns,
  filename,
}: {
  rows: InsightListRow[];
  columns: Column<InsightListRow>[];
  filename: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="text-xs text-muted-foreground tabular-nums">
        {rows.length} {rows.length === 1 ? "row" : "rows"}
      </span>
      <CsvButton
        className="ml-auto"
        filename={filename}
        disabled={!rows.length}
        columns={columns.map((c) => c.label)}
        rows={() => rows.map((r) => columns.map((c) => c.value(r) as CsvCell))}
      />
    </div>
  );
}

/** Studio's ranked rows: rank, name with its details, a plain value where there is one, a meter where it is a share. */
function RankedRows({
  list,
  columns,
  caption,
  filename,
  urlKey,
}: {
  list: InsightList;
  columns: Column<InsightListRow>[];
  caption: string;
  filename: string;
  urlKey: string;
}) {
  const [all, setAll] = useUrlFlag(tableParam(urlKey, "all"));
  const rows = list.rows;
  const item = columns[0] as Column<InsightListRow>;
  const value = columns.find((c) => c.key === "value");
  const withShare = columns.some((c) => c.key === "share");
  const visible = all ? rows : rows.slice(0, LIMIT);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ListToolbar rows={rows} columns={columns} filename={filename} />
      {rows.length === 0 ? (
        <EmptyState compact title="No rows." />
      ) : (
        <ol aria-label={caption} className="m-0 flex list-none flex-col gap-1.5 p-0">
          {visible.map((r, i) => (
            <li
              key={r.idx}
              className="flex min-h-12 min-w-0 items-center gap-3 rounded-sm bg-card px-3 py-2 text-card-foreground shadow-control forced-colors:border"
            >
              <span
                aria-hidden="true"
                className="w-5 shrink-0 text-xs font-semibold text-muted-foreground tabular-nums"
              >
                {i + 1}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="min-w-0 truncate text-sm font-medium">{item.render?.(r)}</span>
                {r.subtitle ? (
                  <span className="min-w-0 truncate text-xs text-muted-foreground" title={r.subtitle}>
                    {r.subtitle}
                  </span>
                ) : null}
              </span>
              {value ? (
                <span className="shrink-0 text-right text-sm font-semibold tabular-nums">
                  <span className="sr-only">{value.label}: </span>
                  {r.valueText ?? na}
                </span>
              ) : null}
              {withShare ? (
                r.share === null ? (
                  <span className="w-[min(11rem,42%)] shrink-0 text-right text-sm">{na}</span>
                ) : (
                  <ProgressMeter
                    value={r.share * 100}
                    label={`${r.title ?? r.itemId ?? "Row"}, share`}
                    valueText={shareText(r.share)}
                    className="w-[min(11rem,42%)] shrink-0"
                  />
                )
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {rows.length > LIMIT ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-1 w-fit text-muted-foreground hover:text-foreground"
          onClick={() => setAll(!all)}
        >
          {all ? <ChevronUpIcon aria-hidden="true" /> : <ChevronDownIcon aria-hidden="true" />}
          {all ? `Show the first ${LIMIT}` : `Show all ${rows.length} rows`}
        </Button>
      ) : null}
    </div>
  );
}

export interface ListCardProps {
  title: string;
  /** The card's variants in the order their chips appear; one list shows no chips. */
  lists: InsightList[];
  variantLabel: (l: InsightList) => string;
  /** CSV file name of a variant, without ".csv". */
  filename: (l: InsightList) => string;
  /** Show a list of two or three parts of one whole (returning and new viewers) as a headline list. */
  segments?: boolean;
  /**
   * The card's name in the URL: the picked variant goes in `?<urlKey>.v=` (the first one writes nothing), "Show all"
   * in `.all=1`, and a research table's sort and filter in `.sort=` and `.q=`.
   */
  urlKey: string;
}

/**
 * One of Studio's list cards (top geographies, channels your audience watches, ...): ranked rows with share meters,
 * chips for the card's variants, the card's own period as a badge and a CSV file of the variant on screen. Research
 * lists, which are long and filtered, stay a table.
 */
export function ListCard({ title, lists, variantLabel, filename, segments, urlKey }: ListCardProps) {
  const videoHref = useVideoHref();
  const headingId = useId();
  const values = variantValues(lists.map(variantLabel));
  const [picked, setPicked] = useUrlChoice(`${urlKey}.v`, values);
  const index = Math.max(0, values.indexOf(picked ?? ""));
  const l = lists[index] as InsightList;
  const research = l.tab === "research";
  const caption = lists.length > 1 ? `${title}: ${variantLabel(l)}` : title;
  const columns = listColumns(l, videoHref);
  const asSegments =
    segments &&
    l.rows.length >= 2 &&
    l.rows.length <= 3 &&
    l.rows.every((r) => r.valueText !== null || r.share !== null);
  return (
    <Card variant="inset" role="region" aria-labelledby={headingId} className="min-w-0 gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h3
            id={headingId}
            data-slot="card-title"
            className="m-0 font-display text-base leading-snug font-semibold tracking-tight text-balance"
          >
            {title}
          </h3>
          {l.sublabel ? <p className="m-0 text-sm text-muted-foreground">{l.sublabel}</p> : null}
        </div>
        {l.timePeriod ? (
          <Badge variant="brand">
            <CalendarIcon aria-hidden="true" />
            {upperFirst(cardPeriodLabel(l.timePeriod))}
          </Badge>
        ) : null}
      </div>
      {lists.length > 1 ? (
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-label={`Show ${title}`}
          value={String(index)}
          onValueChange={(v) => {
            const next = values[Number(v)];
            if (v && next) setPicked(next);
          }}
          className="flex-wrap"
        >
          {lists.map((x, i) => (
            <ToggleGroupItem key={`${x.cardKey}-${x.variant}`} value={String(i)}>
              {variantLabel(x)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : null}
      {research ? (
        <DataTable<InsightListRow>
          key={`${l.cardKey}-${l.variant}`}
          urlKey={urlKey}
          caption={caption}
          filename={filename(l)}
          rows={l.rows}
          rowKey={(r) => String(r.idx)}
          columns={columns}
          limit={25}
          filterText={(r: InsightListRow) => `${r.title ?? ""} ${r.subtitle ?? ""}`}
        />
      ) : asSegments ? (
        <div className="flex min-w-0 flex-col gap-3">
          <ListToolbar rows={l.rows} columns={columns} filename={filename(l)} />
          <SegmentList list={l} caption={caption} />
        </div>
      ) : (
        <RankedRows
          key={`${l.cardKey}-${l.variant}`}
          list={l}
          columns={columns}
          caption={caption}
          filename={filename(l)}
          urlKey={urlKey}
        />
      )}
    </Card>
  );
}
