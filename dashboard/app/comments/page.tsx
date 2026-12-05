import type { Metadata } from "next";
import { Suspense } from "react";
import { ViewSkeleton } from "@/components/states/view-skeleton";
import { CommentsView } from "@/components/views/comments";

export const metadata: Metadata = { title: "Comments" };

export default function Page() {
  return (
    <Suspense fallback={<ViewSkeleton variant="comments" />}>
      <CommentsView />
    </Suspense>
  );
}
