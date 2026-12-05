import type { Metadata } from "next";
import { Suspense } from "react";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { HistoryView } from "@/components/views/history";

export const metadata: Metadata = { title: "Daily history" };

export default function Page() {
  return (
    <Suspense fallback={<ViewSkeleton variant="chart-table" />}>
      <HistoryView />
    </Suspense>
  );
}
