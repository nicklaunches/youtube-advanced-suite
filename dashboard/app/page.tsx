import { Suspense } from "react";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { OverviewView } from "@/components/views/overview";

export default function Page() {
  return (
    <Suspense fallback={<ViewSkeleton variant="cards-chart-table" />}>
      <OverviewView />
    </Suspense>
  );
}
