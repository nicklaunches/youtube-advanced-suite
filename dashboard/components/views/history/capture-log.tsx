"use client";

import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleMinusIcon,
  CircleXIcon,
  LoaderCircleIcon,
  LogInIcon,
  type LucideIcon,
} from "lucide-react";
import { DataTable } from "@/components/data/data-table";
import { SectionCard } from "@/components/layout/section-card";
import { ErrorAlert } from "@/components/states/error-alert";
import { RowsSkeleton } from "@/components/states/view-skeleton";
import { Badge } from "@/components/ui/badge";
import { useApi } from "@/hooks/use-api";
import { type Channel, qs, type RunRow } from "@/lib/api";
import { triggerText } from "@/lib/auto-capture";
import { formatMoment } from "@/lib/format";
import { channelKey } from "@/lib/nav";

const STATUS: Record<string, { variant: "success" | "danger" | "warning" | "info" | "secondary"; icon: LucideIcon }> = {
  done: { variant: "success", icon: CircleCheckIcon },
  failed: { variant: "danger", icon: CircleXIcon },
  needs_login: { variant: "danger", icon: LogInIcon },
  partial: { variant: "warning", icon: CircleAlertIcon },
  running: { variant: "info", icon: LoaderCircleIcon },
  planned: { variant: "secondary", icon: CircleDashedIcon },
  cancelled: { variant: "secondary", icon: CircleMinusIcon },
};

function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { variant: "secondary", icon: CircleDashedIcon };
  const Icon = s.icon;
  return (
    <Badge variant={s.variant}>
      <Icon aria-hidden="true" />
      {status.replace("_", " ")}
    </Badge>
  );
}

export function CaptureLog({ channel }: { channel: Channel }) {
  const runs = useApi<{ runs: RunRow[] }>(`/api/runs${qs({ channel: channel.id, limit: 100 })}`);
  return (
    <SectionCard title="Capture log">
      {runs.error ? (
        <ErrorAlert error={runs.error} />
      ) : !runs.data ? (
        <RowsSkeleton label="Loading runs..." />
      ) : (
        <DataTable<RunRow>
          urlKey="runs"
          caption="Capture runs of this channel"
          filename={`${channelKey(channel)}-runs`}
          rows={runs.data.runs}
          rowKey={(r) => String(r.id)}
          initialSort={{ key: "id", dir: "desc" }}
          empty="No capture runs yet."
          columns={[
            { key: "id", label: "Run", numeric: true, value: (r) => r.id },
            { key: "started", label: "Started", value: (r) => r.startedAt, render: (r) => formatMoment(r.startedAt) },
            { key: "preset", label: "Preset", value: (r) => r.preset },
            { key: "trigger", label: "Trigger", value: (r) => triggerText(r.trigger) },
            {
              key: "status",
              label: "Status",
              value: (r) => r.status,
              render: (r) => <StatusBadge status={r.status} />,
            },
            { key: "tasks", label: "Tasks", numeric: true, value: (r) => r.tasks },
            { key: "failed", label: "Failed tasks", numeric: true, value: (r) => r.failedTasks },
          ]}
        />
      )}
    </SectionCard>
  );
}
