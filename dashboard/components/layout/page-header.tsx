import type { ReactNode } from "react";
import { FactChips } from "@/components/vellum/fact-chips";
import { cn } from "@/lib/utils";

export interface PageHeaderProps {
  /** The view's name, or the tab's name on a video's pages; never the channel name, which the top bar shows. */
  title: ReactNode;
  /** Short facts shown as chips under the title, such as "39 videos" or "captured 2 h ago". */
  facts?: (ReactNode | null | undefined | false)[];
  /** A sentence under the chips, for context that does not fit in a chip. */
  description?: ReactNode;
  /** Controls on the right (period picker, selects, buttons); they wrap under the title on phones. */
  actions?: ReactNode;
  className?: string;
}

const H1 =
  "min-w-0 font-display text-2xl leading-tight font-semibold tracking-tight text-balance break-words sm:text-[1.875rem]";

/** The title block at the top of every view: the page's only h1. */
export function PageHeader({ title, facts, description, actions, className }: PageHeaderProps) {
  return (
    <div
      data-slot="page-header"
      className={cn("flex flex-wrap items-end justify-between gap-x-8 gap-y-4 px-1 pt-1 sm:pt-2", className)}
    >
      <div className="flex max-w-3xl min-w-0 flex-col gap-2">
        <h1 className={H1}>{title}</h1>
        {facts?.length ? <FactChips items={facts} aria-label="About this page" /> : null}
        {description ? (
          <div className="max-w-[72ch] text-sm leading-relaxed text-muted-foreground">{description}</div>
        ) : null}
      </div>
      {actions ? (
        <div className="flex min-w-0 flex-wrap items-end gap-3 sm:ml-auto sm:justify-end">{actions}</div>
      ) : null}
    </div>
  );
}
