"use client";

import { ChipPicker } from "@/components/controls/chip-picker";
import { DataTable, type DataTableSort } from "@/components/data/data-table";
import { KindBadge } from "@/components/data/kind-badge";
import { VideoCell } from "@/components/data/video-cell";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { ViewError } from "@/components/states/view-error";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { useApi } from "@/hooks/use-api";
import { useVideoHref } from "@/hooks/use-params";
import { useUrlSort } from "@/hooks/use-url-state";
import { type Channel, enc, type RetentionList, type RetentionListRow } from "@/lib/api";
import { anyKnownKind, duration, formatNumber, knownKind } from "@/lib/format";
import { tableParam } from "@/lib/url-state";
import { MissingCurves } from "./missing-curves";

/** Every sort of the sortable columns, so the select and the column headers always agree. */
const SORTS: { value: string; label: string; short: string; sort: DataTableSort }[] = [
  { value: "newest", label: "Newest first", short: "Newest", sort: { key: "published", dir: "desc" } },
  { value: "oldest", label: "Oldest first", short: "Oldest", sort: { key: "published", dir: "asc" } },
  { value: "title", label: "Title, A to Z", short: "Title A to Z", sort: { key: "title", dir: "asc" } },
  { value: "title-desc", label: "Title, Z to A", short: "Title Z to A", sort: { key: "title", dir: "desc" } },
  { value: "longest", label: "Longest first", short: "Longest", sort: { key: "length", dir: "desc" } },
  { value: "shortest", label: "Shortest first", short: "Shortest", sort: { key: "length", dir: "asc" } },
];

/** The sorts shown as chips; the other two are in More. */
const PINNED_SORTS = ["newest", "oldest", "longest", "title"];

const DEFAULT_SORT: DataTableSort = { key: "published", dir: "desc" };
const SORT_KEYS = ["published", "title", "length"];

const sortValue = (s: DataTableSort) =>
  SORTS.find((o) => o.sort.key === s.key && o.sort.dir === s.dir)?.value ?? "newest";

/**
 * The channel Retention view: its videos with a stored curve as a table, newest first, each title a link to the video's
 * Retention tab, and under it one quiet line on the videos without a curve.
 */
export function VideoList({ channel }: { channel: Channel }) {
  const videoHref = useVideoHref();
  const [urlSort, setSort] = useUrlSort(tableParam("list", "sort"), SORT_KEYS, DEFAULT_SORT);
  const sort = urlSort ?? DEFAULT_SORT;
  const { data, error, loading } = useApi<RetentionList>(`/api/channels/${enc(channel.id)}/retention`);
  if (error) return <ViewError title="Retention" error={error} />;
  if (loading || !data) return <ViewSkeleton variant="table" />;

  const rows = data.videos;
  const withCurve = data.counts.withCurve;
  return (
    <>
      <PageHeader
        title="Retention"
        facts={[
          `${formatNumber(withCurve)} ${withCurve === 1 ? "video" : "videos"} with a curve`,
          rows.length ? "pick one to see its curve" : null,
        ]}
      />
      <SectionCard
        title="Pick a video"
        actions={
          <ChipPicker
            label="Sort by"
            value={sortValue(sort)}
            options={SORTS.map((s) => ({ value: s.value, label: s.label, short: s.short }))}
            onChange={(v) => setSort(SORTS.find((s) => s.value === v)?.sort ?? sort)}
            pinned={PINNED_SORTS}
            moreName="more sort orders"
            listLabel="Sort orders"
            searchLabel="Find a sort order"
            emptyText="No sort order matches"
          />
        }
      >
        <DataTable<RetentionListRow>
          urlKey="list"
          caption="Videos of the channel with a retention curve"
          filename="videos"
          rows={rows}
          rowKey={(r) => r.id}
          filterText={(r) => `${r.title ?? ""} ${r.id}`}
          filterLabel="Find a video"
          sort={sort}
          onSortChange={setSort}
          limit={30}
          empty={data.counts.missing ? "No video has a retention curve yet." : "This channel has no videos stored."}
          columns={[
            {
              key: "title",
              label: "Video",
              value: (r) => r.title ?? r.id,
              render: (r) => (
                <VideoCell
                  videoId={r.id}
                  title={r.title ?? r.id}
                  href={videoHref(r.id)}
                  thumbnailVersion={r.thumbnailVersion}
                  durationS={r.durationS}
                />
              ),
            },
            ...(anyKnownKind(rows)
              ? [
                  {
                    key: "kind",
                    label: "Kind",
                    sortable: false,
                    value: (r: RetentionListRow) => knownKind(r.kind),
                    render: (r: RetentionListRow) => <KindBadge kind={r.kind} />,
                  },
                ]
              : []),
            {
              key: "length",
              label: "Length",
              numeric: true,
              value: (r) => r.durationS,
              render: (r) => (r.durationS ? duration(r.durationS) : <span className="text-muted-foreground">n/a</span>),
            },
            { key: "published", label: "Published", value: (r) => r.publishedAt?.slice(0, 10) ?? null },
          ]}
        />
        <MissingCurves channel={channel} list={data} />
      </SectionCard>
    </>
  );
}
