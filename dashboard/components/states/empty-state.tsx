import { InboxIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { IconTile } from "@/components/vellum/icon-tile";
import { cn } from "@/lib/utils";

/**
 * Nothing to show, said plainly, with an optional next step. `compact` is the one-line form used inside a card, for
 * an empty table or a chart with nothing picked.
 */
export function EmptyState({
  title,
  description,
  action,
  compact,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  if (compact)
    return (
      <Empty className={cn("gap-1.5 rounded-md bg-inset p-6 md:p-8", className)}>
        <EmptyDescription>{title}</EmptyDescription>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </Empty>
    );
  return (
    <Empty className={cn("gap-4 border border-dashed bg-card md:p-10", className)}>
      <EmptyHeader>
        <EmptyMedia>
          <IconTile tone="neutral" size="lg">
            <InboxIcon />
          </IconTile>
        </EmptyMedia>
        <EmptyTitle className="font-display text-base font-semibold">{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}
