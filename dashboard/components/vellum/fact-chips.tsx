import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface FactChipsProps extends Omit<ComponentProps<"ul">, "children"> {
  /** Short facts such as "39 videos" or "captured 2 h ago"; falsy entries are skipped. */
  items: (ReactNode | null | undefined | false)[];
}

/** A row of small muted chips under a page title, one fact each. */
export function FactChips({ items, className, ...props }: FactChipsProps) {
  const shown = items.filter((item) => item !== null && item !== undefined && item !== false && item !== "");
  if (!shown.length) return null;
  return (
    <ul data-slot="fact-chips" className={cn("m-0 flex list-none flex-wrap gap-1.5 p-0", className)} {...props}>
      {shown.map((item, i) => (
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: the facts are a fixed, ordered list per render.
          key={i}
          className="inline-flex max-w-full min-w-0 items-center rounded-full bg-inset px-2.5 py-0.5 text-xs leading-5 font-medium text-muted-foreground [&_a]:truncate [&_a]:underline-offset-4 [&_a:hover]:underline [&_a:focus-visible]:rounded-full [&_a:focus-visible]:outline-none [&_a:focus-visible]:ring-[3px] [&_a:focus-visible]:ring-ring/50"
        >
          {item}
        </li>
      ))}
    </ul>
  );
}
