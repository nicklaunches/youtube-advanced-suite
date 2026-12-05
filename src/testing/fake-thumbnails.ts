import { demoThumbnailPng } from "./demo-avatar.ts";

const THUMBNAIL_PATH = /^\/vi\/([A-Za-z0-9_-]{11})\/mqdefault\.jpg$/;

export interface FakeThumbnailHostOptions {
  /** Videos the host has no picture for: they get a 404. */
  missing?: (videoId: string) => boolean;
  /** The picture for a video. Default: `demoThumbnailPng`. */
  draw?: (videoId: string) => Uint8Array;
}

export type FakeThumbnailFetch = typeof fetch & {
  /** Every URL asked for, in order. */
  seen: string[];
};

/**
 * A stand-in for YouTube's thumbnail host, for tests and the demo database: `https://i.ytimg.com/vi/<id>/mqdefault.jpg`
 * answers a placeholder PNG drawn in code for that id, anything else a 404. It never touches the network.
 */
export function fakeThumbnailHost(options: FakeThumbnailHostOptions = {}): FakeThumbnailFetch {
  const seen: string[] = [];
  const fn = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    seen.push(url.href);
    const id = url.hostname === "i.ytimg.com" ? THUMBNAIL_PATH.exec(url.pathname)?.[1] : undefined;
    if (!id || options.missing?.(id)) return new Response("", { status: 404 });
    return new Response((options.draw ?? demoThumbnailPng)(id), { headers: { "content-type": "image/png" } });
  };
  return Object.assign(fn as typeof fetch, { seen });
}
