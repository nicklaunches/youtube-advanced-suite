import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const statusDotVariants = cva(
  "inline-block size-2 shrink-0 rounded-full ring-[3px] forced-colors:bg-[CanvasText] forced-colors:ring-0",
  {
    variants: {
      tone: {
        success: "bg-success ring-success-soft",
        warning: "bg-warning ring-warning-soft",
        danger: "bg-danger ring-danger-soft",
        info: "bg-info ring-info-soft",
        neutral: "bg-muted-foreground ring-inset",
      },
      pulse: {
        true: "motion-safe:animate-pulse",
        false: "",
      },
    },
    defaultVariants: { tone: "neutral", pulse: false },
  },
);

export interface StatusDotProps extends ComponentProps<"span">, VariantProps<typeof statusDotVariants> {}

/**
 * A small coloured dot for a state such as fresh, stale or failed. It is decorative: always say the state in text too,
 * for example in the accessible name or tooltip of the control it sits on.
 */
export function StatusDot({ tone, pulse, className, ...props }: StatusDotProps) {
  return (
    <span
      data-slot="status-dot"
      data-tone={tone ?? "neutral"}
      aria-hidden="true"
      className={cn(statusDotVariants({ tone, pulse }), className)}
      {...props}
    />
  );
}
