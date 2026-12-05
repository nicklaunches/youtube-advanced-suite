import { type ReactNode, useId } from "react";
import { cn } from "@/lib/utils";

/** A titled part of a view that holds several cards; its title is an h2, so the cards inside use level 3. */
export function SectionGroup({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** Controls on the right of the title, such as a CSV button; they wrap below it on phones. */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("flex min-w-0 flex-col gap-4", className)}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-1">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={id} className="m-0 font-display text-lg leading-snug font-semibold tracking-tight text-balance">
            {title}
          </h2>
          {description ? (
            <p className="m-0 max-w-[68ch] text-sm leading-relaxed text-pretty text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap items-end gap-3 sm:ml-auto">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}
