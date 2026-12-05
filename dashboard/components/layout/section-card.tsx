import { type ReactNode, useId } from "react";
import { Card, CardContent, CardDescription } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface SectionCardProps {
  title: ReactNode;
  description?: ReactNode;
  /** Controls on the right of the title (selects, toggles, buttons); they wrap below it on phones. */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  /** Heading level of the title: 2 for a part of the page, 3 for a card inside a titled group. */
  level?: 2 | 3;
}

/** A titled card that holds one part of a view; its title is an h2 and names the region. */
export function SectionCard({
  title,
  description,
  actions,
  children,
  className,
  contentClassName,
  level = 2,
}: SectionCardProps) {
  const id = useId();
  const Heading = level === 3 ? "h3" : "h2";
  return (
    <Card role="region" aria-labelledby={id} className={cn("min-w-0 gap-5 py-5 sm:py-6", className)}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-4 sm:px-6">
        <div className="flex min-w-0 flex-col gap-1">
          <Heading
            id={id}
            data-slot="card-title"
            className={cn(
              "font-display leading-snug font-semibold tracking-tight text-balance",
              level === 3 ? "text-base" : "text-lg",
            )}
          >
            {title}
          </Heading>
          {description ? (
            <CardDescription className="max-w-[68ch] leading-relaxed text-pretty">{description}</CardDescription>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap items-end gap-3 sm:ml-auto">{actions}</div> : null}
      </div>
      <CardContent className={cn("min-w-0 px-4 sm:px-6", contentClassName)}>{children}</CardContent>
    </Card>
  );
}
