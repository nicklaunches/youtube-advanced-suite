import type { Metadata } from "next";
import { Suspense } from "react";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { VideoView } from "@/components/views/video";

export const metadata: Metadata = { title: "Video" };

export default function Page() {
  return (
    <Suspense fallback={<ViewSkeleton variant="grid" />}>
      <VideoView />
    </Suspense>
  );
}
