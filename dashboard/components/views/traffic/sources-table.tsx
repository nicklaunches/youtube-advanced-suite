"use client";

import { CornerRightDownIcon } from "lucide-react";
import { type Column, DataTable } from "@/components/data/data-table";
import { ShareCell } from "@/components/data/share-cell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Meta, TrafficRow } from "@/lib/api";
import { sourceLabel } from "@/lib/format";
import { cn } from "@/lib/utils";
import { metricColumns } from "./metric-columns";

export interface SourcesTableProps {
  meta: Meta | null;
  sources: TrafficRow[];
  /** Source types that have a detail table; their names are buttons that pick it. */
  withDetails: string[];
  /** The source whose details are shown below. */
  selected: string | null;
  onSelect: (sourceType: string) => void;
  filename: string;
}

/**
 * The source types of a scope: each source with its share of the views and the metrics beside it. The source whose
 * details are shown below is the table's selected row, a pressed button and carries a "Shown below" badge, so the pick
 * never rests on colour alone. A click anywhere on a row with details picks it too; the name's button stays the
 * keyboard and screen reader path.
 */
export function SourcesTable({ meta, sources, withDetails, selected, onSelect, filename }: SourcesTableProps) {
  const name = (r: TrafficRow) => sourceLabel(meta, r.sourceType);
  const total = sources.reduce((sum, r) => sum + (r.views ?? 0), 0);
  const share = (r: TrafficRow) => (total > 0 && r.views !== null ? Math.round((r.views / total) * 1000) / 10 : null);
  const columns: Column<TrafficRow>[] = [
    {
      key: "source",
      label: "Source",
      value: name,
      className: "min-w-52",
      render: (r) => {
        if (!withDetails.includes(r.sourceType)) return <span className="font-medium">{name(r)}</span>;
        const picked = r.sourceType === selected;
        return (
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <Button
              type="button"
              variant="link"
              aria-pressed={picked}
              onClick={() => onSelect(r.sourceType)}
              className={cn(
                "h-auto p-0 text-left font-semibold underline",
                picked
                  ? "text-brand-soft-foreground decoration-2"
                  : "text-foreground decoration-muted-foreground/50 hover:decoration-foreground",
              )}
            >
              {name(r)}
            </Button>
            {picked ? (
              <Badge variant="outline" aria-hidden="true">
                <CornerRightDownIcon aria-hidden="true" />
                Shown below
              </Badge>
            ) : null}
          </span>
        );
      },
    },
    {
      key: "share",
      label: "Share of views",
      value: share,
      render: (r) => <ShareCell pct={share(r)} label={`${name(r)}, share of views`} />,
    },
    ...metricColumns<TrafficRow>(meta).map((c) => ({ ...c, bar: false })),
  ];
  return (
    <DataTable<TrafficRow>
      urlKey="sources"
      caption="Traffic source types"
      filename={filename}
      rows={sources}
      rowKey={(r) => r.sourceType}
      columns={columns}
      initialSort={{ key: "views", dir: "desc" }}
      selectedRowKey={selected}
      onRowClick={(r) => onSelect(r.sourceType)}
      rowClickable={(r) => withDetails.includes(r.sourceType)}
    />
  );
}
