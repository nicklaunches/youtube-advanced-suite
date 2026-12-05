import type { Metadata } from "next";
import { Suspense } from "react";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { RetentionView } from "@/components/views/retention";

export const metadata: Metadata = { title: "Audience retention" };

export default function Page() {
  return (
    <Suspense fallback={<ViewSkeleton variant="table" />}>
      <RetentionView />
    </Suspense>
  );
}
