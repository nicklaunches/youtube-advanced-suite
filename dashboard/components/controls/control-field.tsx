import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** The caption above every header and field control. */
export const CAPTION = "text-xs leading-4 font-medium text-muted-foreground";

/**
 * A control with its small caption above it, the same for every select and toggle group. Pass `htmlFor` for a form
 * control (the caption is its label), or `labelId` for a group that names itself with `aria-labelledby`.
 */
export function ControlField({
  label,
  htmlFor,
  labelId,
  children,
  className,
}: {
  label: ReactNode;
  htmlFor?: string;
  labelId?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {htmlFor ? (
        <Label htmlFor={htmlFor} className={CAPTION}>
          {label}
        </Label>
      ) : (
        <span id={labelId} className={CAPTION}>
          {label}
        </span>
      )}
      {children}
    </div>
  );
}
