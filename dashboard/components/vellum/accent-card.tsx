import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface AccentCardProps extends Omit<ComponentProps<"div">, "title"> {
  /** A short label in a pill above the message, for example "Insight". */
  eyebrow?: ReactNode;
  /** A small icon before the eyebrow. */
  icon?: ReactNode;
  /** A link or button at the top right. */
  action?: ReactNode;
  /** The one highlighted message, set large. */
  children: ReactNode;
  /** Smaller supporting content at the foot of the card, such as the source of a number; it sits at the bottom when the
   * card is stretched taller than its content. */
  footer?: ReactNode;
}

/** A solid brand surface for one highlighted statement. Use at most one per view. */
export function AccentCard({ eyebrow, icon, action, children, footer, className, ...props }: AccentCardProps) {
  return (
    <div
      data-slot="accent-card"
      className={cn(
        "relative isolate flex min-w-0 flex-col gap-6 overflow-hidden rounded-lg bg-brand p-6 text-brand-foreground shadow-card",
        "before:absolute before:inset-0 before:-z-10 before:bg-radial-[at_100%_0%] before:from-brand-foreground/14 before:via-transparent before:to-transparent",
        className,
      )}
      {...props}
    >
      {eyebrow || action ? (
        <div className="flex items-start justify-between gap-3">
          {eyebrow ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-foreground/35 px-3 py-1 text-xs font-medium [&_svg]:size-3.5">
              {icon}
              {eyebrow}
            </span>
          ) : (
            <span />
          )}
          {action}
        </div>
      ) : null}
      <div className="font-display text-xl leading-snug font-medium text-balance">{children}</div>
      {footer ? <div className="mt-auto text-sm">{footer}</div> : null}
    </div>
  );
}
