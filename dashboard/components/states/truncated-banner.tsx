import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { formatNumber } from "@/lib/format";

/** The capture recorded that Studio filled the page for this table, so rows further down are missing. */
export function TruncatedBanner({ rowCount, children }: { rowCount?: number; children?: ReactNode }) {
  return (
    <Alert role="note" className="border-notice-border/60 bg-notice px-4 py-3 text-notice-foreground">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertDescription className="text-notice-foreground">
        <p>
          Studio returned as many rows as the capture asked for
          {rowCount ? ` (${formatNumber(rowCount)})` : ""}, so this table is cut off and rows further down are missing.
          {children ? <> {children}</> : null}
        </p>
      </AlertDescription>
    </Alert>
  );
}
