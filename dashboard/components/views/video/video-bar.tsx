"use client";

import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { VideoThumbnail } from "@/components/data/video-cell";
import { Button } from "@/components/ui/button";
import type { Video } from "@/lib/api";
import { VIDEO_TABS, type VideoTab, videoBackLink, videoTabHref } from "@/lib/nav";

const tabLink =
  "inline-flex h-7 items-center rounded-full px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground aria-[current=page]:shadow-control forced-colors:aria-[current=page]:border forced-colors:aria-[current=page]:border-[Highlight]";

/**
 * The bar on every page of one video, under the top bar: a back pill to the channel view the video was opened from,
 * the video's thumbnail and title, and its tabs as links. On phones the tabs take a second line that scrolls sideways,
 * with the current tab scrolled into view.
 */
export function VideoBar({
  video,
  tab,
}: {
  video: Pick<Video, "id" | "title" | "thumbnailVersion" | "durationS">;
  tab: VideoTab;
}) {
  const search = useSearchParams();
  const back = videoBackLink(search);
  const title = video.title ?? video.id;
  const strip = useRef<HTMLUListElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `tab` is the trigger; the current link is read from the DOM.
  useEffect(() => {
    const list = strip.current;
    const current = list?.querySelector<HTMLElement>("[aria-current=page]");
    if (!list || !current || list.scrollWidth <= list.clientWidth) return;
    list.scrollLeft = current.offsetLeft - (list.clientWidth - current.offsetWidth) / 2;
  }, [tab]);

  return (
    <div data-slot="video-bar" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-3">
      <Button asChild variant="outline" className="shrink-0">
        <Link href={back.href} aria-label={`Back to ${back.label}`}>
          <ArrowLeftIcon aria-hidden="true" />
          {back.label}
        </Link>
      </Button>
      <p className="m-0 flex min-w-0 flex-1 basis-40 items-center gap-2.5">
        <VideoThumbnail videoId={video.id} version={video.thumbnailVersion} className="w-14" />
        <span className="min-w-0 truncate text-sm font-semibold" title={title}>
          {title}
        </span>
      </p>
      <nav aria-label="This video" className="w-full min-w-0 lg:w-auto">
        <ul
          ref={strip}
          className="relative m-0 flex w-max max-w-full list-none items-center gap-0.5 overflow-x-auto rounded-full border bg-card p-1 shadow-control [scrollbar-width:none]"
        >
          {VIDEO_TABS.map((t) => (
            <li key={t.key} className="shrink-0">
              <Link
                href={videoTabHref(search, t.key)}
                aria-current={t.key === tab ? "page" : undefined}
                className={tabLink}
              >
                {t.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
