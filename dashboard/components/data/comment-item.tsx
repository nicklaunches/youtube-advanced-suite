"use client";

import { ExternalLinkIcon, HeartIcon, ImageIcon, MessageSquareIcon, ThumbsUpIcon, UserIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { IconTile } from "@/components/vellum/icon-tile";
import type { CommentRow, CommentThread } from "@/lib/api";
import { approximateTime, commentAuthor, initials, shownTime, studioCommentsUrl } from "@/lib/comments";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

const meta = "inline-flex items-center gap-1 [&_svg]:size-3.5 [&_svg]:shrink-0";
const textLink =
  "rounded-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** Comment text cut to four lines, with a button to show the rest when it is longer. */
function ClampedText({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open]);
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <p
        id={id}
        ref={ref}
        className={cn(
          "m-0 max-w-[72ch] text-sm leading-relaxed break-words whitespace-pre-line text-foreground",
          !open && "line-clamp-4",
        )}
      >
        {text || <span className="text-muted-foreground italic">No text</span>}
      </p>
      {overflows ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className={cn(textLink, "cursor-pointer text-xs text-muted-foreground hover:text-foreground")}
        >
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
    </div>
  );
}

/** The author's initials in a tile, never their picture; a plain person icon when names are hidden. */
function AuthorTile({ comment, hideNames }: { comment: CommentRow; hideNames: boolean }) {
  const hidden = hideNames && !comment.ownerAuthored;
  return (
    <IconTile tone={comment.ownerAuthored ? "brand" : "neutral"} size="sm" className="text-xs font-semibold">
      {hidden ? <UserIcon /> : initials(comment.authorName)}
    </IconTile>
  );
}

export interface CommentItemProps {
  comment: CommentRow | CommentThread;
  hideNames: boolean;
  /** A link to the dashboard's page for the video, when it has one; omit to leave the video out. */
  videoHref?: ((videoId: string) => string) | undefined;
  /** Shows the thread's replies under it, indented. */
  showReplies?: boolean;
}

/**
 * One comment as the Comments view and the Video view list it: author initials and name, Studio's relative time with
 * the approximate date on hover, the text cut to four lines, likes and replies, the hearted and answered badges, the
 * video it is on and a link to its comments in Studio.
 */
export function CommentItem({ comment: c, hideNames, videoHref, showReplies = true }: CommentItemProps) {
  const top = c.parentId === null;
  const studio = top ? studioCommentsUrl(c.videoId) : null;
  const replies = showReplies && "replies" in c ? c.replies : [];
  const title = c.videoTitle ?? c.videoId;
  return (
    <article className="flex min-w-0 gap-3" aria-label={`Comment by ${commentAuthor(c, hideNames)}`}>
      <AuthorTile comment={c} hideNames={hideNames} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <header className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="min-w-0 truncate text-sm font-semibold">{commentAuthor(c, hideNames)}</span>
          {c.ownerAuthored ? <Badge variant="outline">Your channel</Badge> : null}
          <time
            dateTime={c.publishedAt ?? c.firstSeenAt}
            title={approximateTime(c)}
            className="text-xs text-muted-foreground"
          >
            {shownTime(c)}
            <span className="sr-only">, {approximateTime(c)}</span>
          </time>
          {c.edited ? <span className="text-xs text-muted-foreground">(edited)</span> : null}
        </header>
        <ClampedText text={c.text} />
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground tabular-nums">
          <span className={meta}>
            <ThumbsUpIcon aria-hidden="true" />
            <span className="sr-only">Likes:</span>
            {formatNumber(c.likeCount)}
          </span>
          {top ? (
            <span className={meta}>
              <MessageSquareIcon aria-hidden="true" />
              {c.replyCount === 1 ? "1 reply" : `${formatNumber(c.replyCount)} replies`}
            </span>
          ) : null}
          {c.hearted ? (
            <Badge variant="brand">
              <HeartIcon aria-hidden="true" />
              Hearted
            </Badge>
          ) : null}
          {top && !c.ownerAuthored ? (
            c.answered ? (
              <Badge variant="success">Answered</Badge>
            ) : (
              <Badge variant="outline">Not answered</Badge>
            )
          ) : null}
          {c.hasAttachment ? (
            <Badge variant="outline">
              <ImageIcon aria-hidden="true" />
              Image not stored
            </Badge>
          ) : null}
          {top && videoHref && c.videoId ? (
            <span className="min-w-0 max-w-full truncate">
              {c.contentKind === "post" ? "on a post: " : "on "}
              {c.videoKnown ? (
                <Link href={videoHref(c.videoId)} className={textLink}>
                  {title}
                </Link>
              ) : (
                <span className="font-medium text-foreground">{title}</span>
              )}
            </span>
          ) : null}
          {studio ? (
            <a href={studio} target="_blank" rel="noopener noreferrer" className={cn(textLink, meta)}>
              Open in Studio
              <ExternalLinkIcon aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          ) : null}
        </div>
        {replies.length ? (
          <ol aria-label="Replies" className="m-0 mt-2 flex list-none flex-col gap-4 border-l p-0 pl-3 sm:pl-4">
            {replies.map((r) => (
              <li key={r.id}>
                <CommentItem comment={r} hideNames={hideNames} />
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </article>
  );
}
