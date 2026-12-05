"use client";

import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { DataTable } from "@/components/data/data-table";
import { SectionCard } from "@/components/layout/section-card";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import type { RetentionCurve } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { type CurvePoint, positionFormat } from "./curve";

/** Every point of the curve as a table, folded away until asked for. */
export function AllPointsCard({ curve }: { curve: RetentionCurve }) {
  const [open, setOpen] = useState(false);
  const xFmt = positionFormat(curve);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="min-w-0">
      <SectionCard
        title="All points"
        contentClassName="has-[>[hidden]]:hidden"
        actions={
          <CollapsibleTrigger asChild>
            <Button type="button" variant="outline">
              <ChevronRightIcon aria-hidden="true" className={cn("transition-transform", open && "rotate-90")} />
              {open ? "Hide the table" : `Show the ${curve.points.length} points as a table`}
            </Button>
          </CollapsibleTrigger>
        }
      >
        <CollapsibleContent>
          <DataTable<CurvePoint>
            urlKey="points"
            caption="Retention curve points"
            filename={`${curve.videoId}-retention-${curve.snapshotDate}`}
            rows={curve.points}
            rowKey={(r) => String(r.idx)}
            limit={100}
            columns={[
              { key: "idx", label: "Point", numeric: true, value: (r) => r.idx },
              {
                key: "pos",
                label: curve.durationS ? "Position" : "Position (raw)",
                numeric: true,
                value: (r) => r.position,
                render: (r) => xFmt(r.position),
              },
              {
                key: "pct",
                label: "Still watching",
                numeric: true,
                value: (r) => r.pct,
                render: (r) => `${formatNumber(r.pct, 1)}%`,
              },
            ]}
          />
        </CollapsibleContent>
      </SectionCard>
    </Collapsible>
  );
}
