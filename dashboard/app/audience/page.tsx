import type { Metadata } from "next";
import { Suspense } from "react";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { AudienceView } from "@/components/views/audience";

export const metadata: Metadata = { title: "Audience" };

export default function Page() {
  return (
    <Suspense fallback={<ViewSkeleton variant="audience" />}>
      <AudienceView />
    </Suspense>
  );
}
