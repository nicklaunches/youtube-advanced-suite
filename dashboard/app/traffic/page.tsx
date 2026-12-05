import type { Metadata } from "next";
import { Suspense } from "react";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { TrafficView } from "@/components/views/traffic";

export const metadata: Metadata = { title: "Traffic sources" };

export default function Page() {
  return (
    <Suspense fallback={<ViewSkeleton variant="table" />}>
      <TrafficView />
    </Suspense>
  );
}
