import { PlayIcon } from "lucide-react";
import Link from "next/link";
import { enc } from "@/lib/api";
import { duration } from "@/lib/format";
import { cn } from "@/lib/utils";
import { cellLinkClass } from "./data-table";

/** The local URL of a stored thumbnail, changing with the picture; null when none is stored. */
export function thumbnailSrc(videoId: string, version: string | null | undefined): string | null {
  return version ? `/api/videos/${enc(videoId)}/thumbnail?v=${enc(version)}` : null;
}

export interface VideoThumbnailProps {
  videoId: string;
  /** The row's `thumbnailVersion`; without one the box shows a placeholder and asks for nothing. */
  version: string | null | undefined;
  durationS?: number | null | undefined;
  className?: string;
}

/**
 * A video's thumbnail in a 16:9 box with its length in a small chip in the corner, or a neutral tile with a play icon
 * when no picture is stored. Shorts get the same box, cropped, so rows keep one height. Decorative: the title beside it
 * names the video.
 */
export function VideoThumbnail({ videoId, version, durationS, className }: VideoThumbnailProps) {
  const src = thumbnailSrc(videoId, version);
  return (
    <span
      data-slot="video-thumbnail"
      aria-hidden="true"
      className={cn(
        "relative flex aspect-video w-16 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-inset text-muted-foreground ring-1 ring-border ring-inset",
        !src && durationS ? "justify-start pl-2.5" : null,
        className,
      )}
    >
      {src ? (
        // biome-ignore lint/performance/noImgElement: a static export serves the picture from the local API as it is.
        <img
          src={src}
          alt=""
          width={64}
          height={36}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        <PlayIcon className="size-3.5" />
      )}
      {durationS ? (
        <span className="absolute right-1 bottom-1 rounded-[0.25rem] bg-black/75 px-1 text-[0.625rem] leading-3.5 font-semibold text-white tabular-nums forced-colors:border forced-colors:border-[CanvasText]">
          {duration(durationS)}
        </span>
      ) : null}
    </span>
  );
}

export interface VideoCellProps {
  videoId: string;
  title: string;
  /** The page the title links to; without one the title is plain text. */
  href?: string | null;
  thumbnailVersion?: string | null | undefined;
  durationS?: number | null | undefined;
  className?: string;
}

/**
 * A table cell for a video: its thumbnail with the length, then its title, cut to one line, as a link when the video
 * has a page here. The thumbnail links to the same page but stays out of the tab order and the accessibility tree.
 */
export function VideoCell({ videoId, title, href, thumbnailVersion, durationS, className }: VideoCellProps) {
  const thumb = <VideoThumbnail videoId={videoId} version={thumbnailVersion} durationS={durationS} />;
  return (
    <span className={cn("flex min-w-0 items-center gap-3", className)}>
      {href ? (
        <Link href={href} tabIndex={-1} aria-hidden="true" className="shrink-0 rounded-sm">
          {thumb}
        </Link>
      ) : (
        thumb
      )}
      {href ? (
        <Link href={href} className={cellLinkClass("min-w-0")} title={title}>
          {title}
        </Link>
      ) : (
        <span className="block max-w-[22rem] min-w-0 truncate" title={title}>
          {title}
        </span>
      )}
      {durationS ? <span className="sr-only">, length {duration(durationS)}</span> : null}
    </span>
  );
}
