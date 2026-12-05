export type DemoVideoKind = "long" | "short";

export interface DemoVideo {
  /** 11 characters, `FakeVid` plus four digits, like `fakeVideoId` in the testing generators. */
  readonly videoId: string;
  readonly title: string;
  readonly kind: DemoVideoKind;
  readonly durationS: number;
  /** Days before "today" the video went public. */
  readonly publishedDaysAgo: number;
  /** Relative pull of the video: about 1 is average, one video is far above, a few are far below. */
  readonly strength: number;
  /** What a viewer would type into YouTube to find this video, 4 to 8 per video. */
  readonly searchTerms: readonly string[];
}

export interface DemoChannel {
  /** `UC` plus 22 characters, the shape of `fakeChannelId`. */
  readonly channelId: string;
  readonly title: string;
  readonly handle: string;
  readonly alias: string;
  /** Days of daily data the channel has, ending today. */
  readonly historyDays: number;
  /** Newest video first. Comment `videoIndex` values point into this list. */
  readonly videos: readonly DemoVideo[];
}

export interface DemoCreator {
  readonly name: string;
  readonly videoTitles: readonly string[];
}

export interface DemoPlace {
  readonly city: string;
  readonly country: string;
  readonly weight: number;
}

export interface DemoWeighted {
  readonly name: string;
  readonly weight: number;
}

export type DemoCommentTone = "question" | "praise" | "correction" | "criticism" | "timestamp" | "reaction";

export interface DemoComment {
  /** Index into the channel's `videos`. */
  readonly videoIndex: number;
  readonly tone: DemoCommentTone;
  readonly text: string;
  readonly likes?: number;
  readonly hearted?: boolean;
  /** Replies by other viewers, at most two. */
  readonly replies?: readonly string[];
  /** The channel's own answer. */
  readonly ownerReply?: string;
}

export interface DemoViewer {
  readonly name: string;
  readonly handle: string;
}
