import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface AppShellProps extends ComponentProps<"div"> {
  /** The bar at the top of the panel, usually a `TopNav`. */
  header?: ReactNode;
  /** A quiet line at the foot of the panel, usually a `<footer>` with the product name and version. */
  footer?: ReactNode;
  /** The faint warm glows drifting on the backdrop around the panel. Default true. */
  glow?: boolean;
}

/**
 * The page backdrop and the floating panel that holds the whole app. On phones the panel fills the screen; from the
 * `sm` breakpoint it floats on the backdrop with a large radius and a soft outer ring, and the backdrop carries a few
 * slow, soft glows in `--backdrop-glow-1` to `--backdrop-glow-3` (pure CSS, see `.vellum-backdrop`), which never reach the panel.
 */
export function AppShell({ header, footer, glow = true, children, className, ...props }: AppShellProps) {
  return (
    <div data-slot="app-shell" className={cn("isolate min-h-dvh bg-background sm:p-3 lg:p-5", className)} {...props}>
      {glow ? (
        <div data-slot="app-shell-backdrop" aria-hidden="true" className="vellum-backdrop">
          <span className="vellum-glow" />
          <span className="vellum-glow" />
          <span className="vellum-glow" />
        </div>
      ) : null}
      <div
        data-slot="app-shell-panel"
        className="mx-auto flex min-h-dvh max-w-[1680px] min-w-0 flex-col bg-panel text-panel-foreground sm:min-h-[calc(100dvh-1.5rem)] sm:rounded-xl sm:border sm:shadow-panel lg:min-h-[calc(100dvh-2.5rem)]"
      >
        {header}
        {children}
        {footer}
      </div>
    </div>
  );
}
