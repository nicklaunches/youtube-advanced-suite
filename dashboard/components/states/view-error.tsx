import type { ReactNode } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorAlert } from "./error-alert";

/** A view whose data failed to load: its title, so the page keeps its h1, and the error. */
export function ViewError({ title, description, error }: { title: ReactNode; description?: ReactNode; error: Error }) {
  return (
    <>
      <PageHeader title={title} description={description} />
      <ErrorAlert error={error} />
    </>
  );
}
