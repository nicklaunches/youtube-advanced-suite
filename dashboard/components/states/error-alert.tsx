import { CircleAlertIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ApiError } from "@/lib/api";

/** A failed request. A 404 reads "Not found."; a network failure hints that the server may have stopped. */
export function ErrorAlert({ error, title }: { error: Error; title?: string }) {
  const status = error instanceof ApiError ? error.status : null;
  return (
    <Alert className="border-danger/30 bg-danger-soft px-5 py-4 text-danger-soft-foreground">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle className="font-semibold">
        {title ?? (status === 404 ? "Not found." : "Could not load this view.")}
      </AlertTitle>
      <AlertDescription className="text-danger-soft-foreground">
        <p>
          {error.message}
          {status === null ? (
            <>
              {" "}
              Is{" "}
              <code className="rounded-sm bg-card px-1.5 py-0.5 font-mono text-xs text-foreground">
                plaudo-yt serve
              </code>{" "}
              still running?
            </>
          ) : null}
        </p>
      </AlertDescription>
    </Alert>
  );
}
