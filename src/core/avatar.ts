import { avatarSourceHash, avatarState, recordAvatarCheck, saveAvatar } from "../storage/avatars.ts";
import type { Db } from "../storage/db.ts";
import { ensureChannel } from "../storage/runs.ts";
import { downloadImage, type ImageErrorCode, ImageFetchError, isAllowedImageUrl } from "./image-download.ts";
import type { Transport } from "./query/transport.ts";

/** Studio's own request for a channel's name, handle and picture. */
export const CREATOR_CHANNELS_PATH = "/youtubei/v1/creator/get_creator_channels";

/** The only hosts an avatar is downloaded from: the ones YouTube serves channel pictures from. */
export const AVATAR_HOSTS: readonly string[] = [
  "yt3.ggpht.com",
  "yt4.ggpht.com",
  "yt3.googleusercontent.com",
  "yt4.googleusercontent.com",
];
export const AVATAR_MAX_BYTES = 1024 * 1024;
export const AVATAR_TIMEOUT_MS = 10_000;
export const AVATAR_MAX_REDIRECTS = 3;
/** A capture asks Studio for the picture at most this often per channel; `login` always asks. */
export const AVATAR_RECHECK_MS = 24 * 60 * 60 * 1000;
/** Twice the largest size the dashboard draws an avatar at. */
const WANTED_WIDTH = 64;

export interface ChannelProfile {
  channelId: string;
  title: string | null;
  handle: string | null;
  /** The picture closest above WANTED_WIDTH, as Studio named it; not yet checked against AVATAR_HOSTS. */
  avatarUrl: string | null;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);

export function creatorChannelsBody(channelId: string): Record<string, unknown> {
  return {
    channelIds: [channelId],
    mask: { channelId: true, title: true, channelHandle: true, thumbnailDetails: { all: true } },
  };
}

/** The channel's entry of a `get_creator_channels` answer, or null when it holds none. */
export function parseCreatorChannels(json: unknown, channelId: string): ChannelProfile | null {
  const list = isObj(json) && Array.isArray(json.channels) ? json.channels : [];
  const entry = list.find((c) => isObj(c) && c.channelId === channelId);
  if (!isObj(entry)) return null;
  const details = isObj(entry.thumbnailDetails) ? entry.thumbnailDetails : {};
  const thumbs = (Array.isArray(details.thumbnails) ? details.thumbnails : [])
    .filter(isObj)
    .map((t) => ({ url: str(t.url), width: typeof t.width === "number" ? t.width : 0 }))
    .filter((t): t is { url: string; width: number } => t.url !== null)
    .sort((a, b) => a.width - b.width);
  const pick = thumbs.find((t) => t.width >= WANTED_WIDTH) ?? thumbs.at(-1);
  const url = pick ? (pick.url.startsWith("//") ? `https:${pick.url}` : pick.url) : null;
  return { channelId, title: str(entry.title), handle: str(entry.channelHandle), avatarUrl: url };
}

/** Asks Studio for the channel's profile through the capture's own Transport; null when it does not answer with one. */
export async function fetchChannelProfile(
  transport: Transport,
  channelId: string,
  options: { signal?: AbortSignal } = {},
): Promise<ChannelProfile | null> {
  const r = await transport.post(CREATOR_CHANNELS_PATH, creatorChannelsBody(channelId), options);
  return r.status === 200 ? parseCreatorChannels(r.json, channelId) : null;
}

export type AvatarErrorCode = ImageErrorCode;
export { ImageFetchError as AvatarFetchError };

/** True for an https URL on one of AVATAR_HOSTS, on the default port, without credentials. */
export const isAvatarUrl = (url: string): boolean => isAllowedImageUrl(url, AVATAR_HOSTS);

export interface DownloadOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
}

/**
 * Downloads a channel picture with `downloadImage`'s guards: a plain request without cookies, authorization or
 * referrer, only from AVATAR_HOSTS, raster types only, at most AVATAR_MAX_BYTES, within AVATAR_TIMEOUT_MS.
 */
export function downloadAvatar(
  url: string,
  options: DownloadOptions = {},
): Promise<{ bytes: Uint8Array; contentType: string }> {
  return downloadImage(url, {
    hosts: AVATAR_HOSTS,
    maxBytes: options.maxBytes ?? AVATAR_MAX_BYTES,
    timeoutMs: options.timeoutMs ?? AVATAR_TIMEOUT_MS,
    maxRedirects: options.maxRedirects ?? AVATAR_MAX_REDIRECTS,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

export type AvatarOutcome =
  | { status: "skipped" }
  | { status: "stored" }
  | { status: "unchanged" }
  | { status: "none" }
  | { status: "failed"; reason: string };

export interface RefreshAvatarOptions extends Omit<DownloadOptions, "signal"> {
  db: Db;
  transport: Transport;
  channelId: string;
  /** Ask Studio even when the last check is recent, as `login` does. */
  force?: boolean;
  recheckMs?: number;
  now?: () => Date;
  signal?: AbortSignal;
}

/**
 * Keeps the stored avatar of a channel current: at most once per `recheckMs` (unless forced) it asks Studio for the
 * picture's URL, and downloads it when the stored copy is missing or came from another URL. Also stores the handle
 * Studio reports. Never throws: a capture or a sign-in must not fail because of the picture.
 */
export async function refreshChannelAvatar(o: RefreshAvatarOptions): Promise<AvatarOutcome> {
  const now = o.now ?? (() => new Date());
  try {
    const state = avatarState(o.db, o.channelId);
    if (!o.force && state && now().getTime() - Date.parse(state.checkedAt) < (o.recheckMs ?? AVATAR_RECHECK_MS))
      return { status: "skipped" };
    let profile: ChannelProfile | null;
    try {
      profile = await fetchChannelProfile(o.transport, o.channelId, o.signal ? { signal: o.signal } : {});
    } catch {
      recordAvatarCheck(o.db, o.channelId, { error: "studio" }, now().toISOString());
      return { status: "failed", reason: "studio" };
    }
    if (profile?.handle) ensureChannel(o.db, { id: o.channelId, handle: profile.handle });
    if (!profile?.avatarUrl) {
      recordAvatarCheck(o.db, o.channelId, { error: profile ? "no_avatar" : "studio" }, now().toISOString());
      return profile ? { status: "none" } : { status: "failed", reason: "studio" };
    }
    const sourceHash = avatarSourceHash(profile.avatarUrl);
    if (state?.hasBytes && state.sourceHash === sourceHash) {
      recordAvatarCheck(o.db, o.channelId, { sourceHash, error: null }, now().toISOString());
      return { status: "unchanged" };
    }
    try {
      const image = await downloadAvatar(profile.avatarUrl, {
        ...(o.fetch ? { fetch: o.fetch } : {}),
        ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
        ...(o.maxBytes ? { maxBytes: o.maxBytes } : {}),
        ...(o.maxRedirects !== undefined ? { maxRedirects: o.maxRedirects } : {}),
        ...(o.signal ? { signal: o.signal } : {}),
      });
      saveAvatar(o.db, o.channelId, { ...image, sourceHash }, now().toISOString());
      return { status: "stored" };
    } catch (e) {
      const reason = e instanceof ImageFetchError ? e.code : "network";
      recordAvatarCheck(o.db, o.channelId, { error: reason }, now().toISOString());
      return { status: "failed", reason };
    }
  } catch {
    return { status: "failed", reason: "internal" };
  }
}
