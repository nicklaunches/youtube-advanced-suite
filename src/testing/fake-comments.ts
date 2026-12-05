import { compactCount, type ProfileReply, type ProfileThread, relativeTime } from "./fake-profile.ts";
import type { FakeStudio } from "./fake-studio.ts";

/**
 * Answers of Studio's comment list (`comment/get_comments`) in the shape Studio uses, filled with made-up viewers and
 * words: three pages, newest first, the first two with a continuation token and the last without. Among them: threads
 * with inline replies, a reply by the channel, a hearted comment, a comment on a post, an image attachment, an
 * abbreviated like count, an edited comment and questions.
 */

export const fakeCommentId = (n: number) => `FakeComment${String(n).padStart(15, "0")}`;
export const fakeReplyId = (thread: number, n: number) =>
  `${fakeCommentId(thread)}.FakeReply${String(n).padStart(2, "0")}`;
export const FAKE_POST_ID = "FakePost0001";
export const FAKE_POST_TITLE = "Community post: which machine should we open up next?";
export const FAKE_COMMENT_PAGES = 3;
export const COMMENTS_PER_FAKE_PAGE = 10;
export const fakeCommentsToken = (page: number) => `fake-comments-page-${page}`;

interface ReplySeed {
  viewer: number | "owner";
  text: string;
  time: string;
  likes?: string;
}

interface ThreadSeed {
  viewer: number | "owner";
  text: string;
  time: string;
  likes?: string;
  hearted?: boolean;
  liked?: boolean;
  /** Index into the channel's videos, newest first, or "post". */
  on: number | "post";
  attachment?: boolean;
  /** Shown as the reply count; the inline replies below may be fewer, as in Studio. */
  replyCount?: number;
  replies?: ReplySeed[];
}

const VIEWERS = [
  "gear_curious",
  "Ada Tinkers",
  "Rotor Fan 42",
  "night shift welder",
  "Quiet Engineer",
  "Mila Builds Things",
  "pocket physics",
  "Old Lathe Club",
  "Sam from the workshop",
  "bridge spotter",
  "Turbine Tom",
  "Clockwork Kim",
];

const THREADS: ThreadSeed[] = [
  { viewer: 0, text: "How long did the cutaway model take to build?", time: "4 minutes ago", on: 0 },
  {
    viewer: 1,
    text: "The slow pan over the gear teeth was so satisfying. Finally understood how the ratios work.",
    time: "38 minutes ago",
    likes: "12",
    hearted: true,
    liked: true,
    on: 0,
    replyCount: 2,
    replies: [
      { viewer: 4, text: "Same here, the overlay with the numbers helped a lot.", time: "20 minutes ago", likes: "2" },
      { viewer: "owner", text: "Thank you! That shot took the longest to get right.", time: "12 minutes ago" },
    ],
  },
  {
    viewer: 2,
    text: "A jet engine teardown next, please! Or a steam locomotive.",
    time: "2 hours ago",
    likes: "7",
    on: "post",
  },
  {
    viewer: 3,
    text: "I work on these every night and never saw the inside this clearly. Sharing with the whole crew.",
    time: "5 hours ago",
    likes: "1.2K",
    hearted: true,
    on: 1,
    replyCount: 3,
    replies: [
      { viewer: 8, text: "Which plant do you work at?", time: "4 hours ago" },
      { viewer: 3, text: "A small one by the river, mostly pumps.", time: "3 hours ago", likes: "4" },
      { viewer: 5, text: "Respect to the night shift.", time: "2 hours ago", likes: "31" },
    ],
  },
  {
    viewer: 4,
    text: "Here is my own sketch of the bearing layout, is this right?",
    time: "11 hours ago",
    on: 0,
    attachment: true,
  },
  {
    viewer: "owner",
    text: "Next week: what is inside a lock that cannot be picked. Questions welcome below.",
    time: "1 day ago",
    likes: "54",
    on: 2,
    replyCount: 1,
    replies: [{ viewer: 6, text: "Can you show the pins moving in slow motion?", time: "1 day ago", likes: "9" }],
  },
  {
    viewer: 5,
    text: "Wait, so the planet gears never stop turning even when the car is parked?",
    time: "1 day ago (edited)",
    likes: "3",
    on: 1,
  },
  { viewer: 6, text: "The sound design is great. Subscribed.", time: "2 days ago", likes: "18", on: 3 },
  {
    viewer: 7,
    text: "Could you add metric units next time?\n\nGreat video otherwise.",
    time: "3 days ago",
    likes: "5",
    on: 2,
    replyCount: 1,
    replies: [{ viewer: "owner", text: "Good idea, both units from the next one on.", time: "2 days ago" }],
  },
  { viewer: 8, text: "Love how calm the narration is.", time: "4 days ago", likes: "2", on: 4 },
  {
    viewer: 9,
    text: "Does the same thing happen in a wind turbine, or is the gearbox different there?",
    time: "5 days ago",
    likes: "11",
    on: 4,
  },
  { viewer: 10, text: "Watched it twice. The cross section at 4:10 is the best part.", time: "6 days ago", on: 3 },
  {
    viewer: 11,
    text: "My grandfather repaired watches and this brings back memories of his bench. Thank you for making it.",
    time: "1 week ago",
    likes: "87",
    hearted: true,
    on: 5,
    replyCount: 1,
    replies: [{ viewer: "owner", text: "That is lovely to hear. Thank you for sharing it.", time: "6 days ago" }],
  },
  { viewer: 0, text: "Why does the escapement tick unevenly at the start?", time: "1 week ago", likes: "4", on: 5 },
  { viewer: 1, text: "Top tier explainer.", time: "2 weeks ago", likes: "6", on: 6 },
  {
    viewer: 2,
    text: "How much load can one of these bridge cables actually hold?",
    time: "2 weeks ago",
    likes: "15",
    on: 7,
    replyCount: 2,
    replies: [
      { viewer: 9, text: "I think it depends on the number of strands.", time: "2 weeks ago", likes: "3" },
      { viewer: 10, text: "There is a table for that in most design codes.", time: "1 week ago" },
    ],
  },
  { viewer: 3, text: "The fridge one made me check the coils on mine.", time: "3 weeks ago", likes: "9", on: 8 },
  {
    viewer: 4,
    text: "Small correction: the pump in that model is a gear pump, not a vane pump.",
    time: "3 weeks ago (edited)",
    likes: "22",
    liked: true,
    on: 9,
  },
  { viewer: 5, text: "Would love a long version of this.", time: "1 month ago", likes: "1", on: 10 },
  {
    viewer: 6,
    text: "What software do you use for the animations?",
    time: "1 month ago",
    likes: "13",
    on: 11,
    replyCount: 1,
    replies: [
      { viewer: "owner", text: "All of it is drawn in code. More on that in a future video.", time: "4 weeks ago" },
    ],
  },
  { viewer: 7, text: "Showed this to my physics class, they loved it.", time: "2 months ago", likes: "40", on: 12 },
  { viewer: 8, text: "The elevator brake explanation was eye opening.", time: "3 months ago", likes: "8", on: 13 },
  { viewer: 9, text: "Do ships float differently in fresh and salt water?", time: "4 months ago", likes: "5", on: 14 },
  { viewer: 10, text: "First!", time: "6 months ago", on: 15 },
  { viewer: 11, text: "This channel deserves way more views.", time: "8 months ago", likes: "2.5K", on: 16 },
  { viewer: 0, text: "Is the turbine model available somewhere?", time: "1 year ago", likes: "3", on: 17 },
];

const handle = (viewer: number) => `/@demo-viewer-${String(viewer + 1).padStart(2, "0")}`;

interface Author {
  name: string;
  url: string;
  owner: boolean;
}

function author(studio: FakeStudio, who: number | "owner"): Author {
  if (who === "owner") return { name: studio.channelTitle, url: "/@demochannel", owner: true };
  return { name: VIEWERS[who % VIEWERS.length] as string, url: handle(who), owner: false };
}

function renderer(
  a: Author,
  id: string,
  c: Omit<ReplySeed, "viewer"> & Partial<Omit<ThreadSeed, "viewer">>,
  video: { videoId: string; title: string } | null,
) {
  const [first, ...rest] = c.text.split("\n");
  return {
    authorText: { simpleText: a.name },
    authorThumbnail: { thumbnails: [{ url: "https://avatar.example/fake-viewer=s48", width: 48, height: 48 }] },
    authorEndpoint: { urlEndpoint: { url: a.url, target: "TARGET_NEW_WINDOW" } },
    contentText: { runs: [{ text: first }, ...(rest.length ? [{ text: `\n${rest.join("\n")}` }] : [])] },
    publishedTimeText: { simpleText: c.time },
    isLiked: c.liked === true,
    commentId: id,
    actionButtons: {
      commentActionButtonsRenderer: {
        creatorHeart: { creatorHeartRenderer: { isHearted: c.hearted === true, isEnabled: true } },
      },
    },
    authorIsChannelOwner: a.owner,
    trackingParams: "fake-tracking",
    videoThumbnail: {
      commentVideoThumbnailRenderer: video
        ? {
            thumbnail: { thumbnails: [{ url: "https://thumbnail.example/fake.jpg", width: 120, height: 68 }] },
            title: { simpleText: video.title },
            videoId: video.videoId,
          }
        : {},
    },
    ...(c.attachment
      ? {
          imageAttachmentViewModel: {
            commentImageAttachmentViewModel: {
              width: 640,
              height: 360,
              image: { sources: [{ url: "https://image.example/fake-sketch.jpg", width: 640, height: 360 }] },
            },
          },
        }
      : {}),
    ...(c.likes ? { voteCount: { simpleText: c.likes } } : {}),
    ...(c.replyCount ? { replyCount: c.replyCount } : {}),
    viewerIsAuthor: a.owner,
  };
}

/** The thread seeds of one page (1 to FAKE_COMMENT_PAGES). */
export function fakeCommentThreads(page: number): number[] {
  const start = (page - 1) * COMMENTS_PER_FAKE_PAGE;
  return Array.from({ length: COMMENTS_PER_FAKE_PAGE }, (_, i) => start + i).filter((i) => i < THREADS.length);
}

/** Every thread and reply the fake list holds, for assertions. */
export function fakeCommentCounts(): { threads: number; replies: number; ownerReplies: number } {
  const replies = THREADS.flatMap((t) => t.replies ?? []);
  return {
    threads: THREADS.length,
    replies: replies.length,
    ownerReplies: replies.filter((r) => r.viewer === "owner").length,
  };
}

/** Pages the channel's comment list has: FAKE_COMMENT_PAGES, or as many as a profile's threads fill. */
export function fakeCommentPageCount(studio: FakeStudio): number {
  return studio.profile
    ? Math.max(1, Math.ceil(studio.profile.threads.length / COMMENTS_PER_FAKE_PAGE))
    : FAKE_COMMENT_PAGES;
}

function profileAuthor(studio: FakeStudio, r: ProfileReply): Author {
  return r.author
    ? { name: r.author.name, url: `/${r.author.handle}`, owner: false }
    : { name: studio.channelTitle, url: `/${studio.channelHandle}`, owner: true };
}

/** A page of a profile's threads, newest first, with the times written as Studio writes them on the profile's day. */
function profileCommentContents(studio: FakeStudio, page: number): unknown[] {
  const profile = studio.profile;
  if (!profile) return [];
  const threads = [...profile.threads]
    .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
    .slice((page - 1) * COMMENTS_PER_FAKE_PAGE, page * COMMENTS_PER_FAKE_PAGE);
  const seed = (r: ProfileReply) => ({
    text: r.text,
    time: relativeTime(r.at, profile.now),
    ...(r.likes ? { likes: compactCount(r.likes) } : {}),
  });
  return threads.map((t: ProfileThread) => {
    const v = studio.video(t.videoId);
    return {
      commentThreadRenderer: {
        comment: {
          commentRenderer: renderer(
            profileAuthor(studio, t),
            t.id,
            {
              ...seed(t),
              ...(t.hearted ? { hearted: true } : {}),
              ...(t.liked ? { liked: true } : {}),
              ...(t.replies.length ? { replyCount: t.replies.length } : {}),
            },
            v ? { videoId: v.videoId, title: v.title } : null,
          ),
        },
        ...(t.replies.length
          ? {
              replies: {
                commentRepliesRenderer: {
                  contents: t.replies.map((r) => ({
                    commentRenderer: renderer(profileAuthor(studio, r), r.id, seed(r), null),
                  })),
                },
              },
            }
          : {}),
        renderingPriority: "RENDERING_PRIORITY_UNKNOWN",
      },
    };
  });
}

/** One page of the channel's comment list, 1 to `fakeCommentPageCount`, the way `get_comments` answers it. */
export function fakeCommentsPage(studio: FakeStudio, page: number): unknown {
  const pages = fakeCommentPageCount(studio);
  const newest = [...studio.videos].sort(
    (a, b) => b.publishedDay.localeCompare(a.publishedDay) || b.videoId.localeCompare(a.videoId),
  );
  const contents: unknown[] = studio.profile
    ? profileCommentContents(studio, page)
    : fakeCommentThreads(page).map((n) => {
        const t = THREADS[n] as ThreadSeed;
        const v = t.on === "post" ? null : newest[t.on % Math.max(1, newest.length)];
        const video =
          t.on === "post"
            ? { videoId: FAKE_POST_ID, title: FAKE_POST_TITLE }
            : v
              ? { videoId: v.videoId, title: v.title }
              : null;
        const id = fakeCommentId(n + 1);
        return {
          commentThreadRenderer: {
            comment: { commentRenderer: renderer(author(studio, t.viewer), id, t, video) },
            ...(t.replies?.length
              ? {
                  replies: {
                    commentRepliesRenderer: {
                      contents: t.replies.map((r, i) => ({
                        commentRenderer: renderer(author(studio, r.viewer), fakeReplyId(n + 1, i + 1), r, null),
                      })),
                    },
                  },
                }
              : {}),
            renderingPriority: "RENDERING_PRIORITY_UNKNOWN",
          },
        };
      });
  if (page === 1) contents.push({ messageRenderer: { trackingParams: "fake-tracking" } });
  const section = {
    contents,
    ...(page < pages
      ? { continuations: [{ nextContinuationData: { continuation: fakeCommentsToken(page + 1) } }] }
      : {}),
  };
  return page === 1
    ? { contents: { itemSectionRenderer: { ...section, sectionIdentifier: "comment-item-section" } } }
    : { continuationContents: { itemSectionContinuation: section } };
}
