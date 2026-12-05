import type { DriverPage } from "../browser/driver.ts";
import type { Recording } from "../browser/transport.ts";
import { ACCOUNTS_URL, STUDIO_URL } from "./cookies.ts";
import { type ChannelSession, SavedSession, SessionFileError } from "./store.ts";

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * Writes the session file from a signed-in Studio tab: the browser's cookies for Studio and Google's sign-in host, and
 * what the channel's own `join` request carried (client version, language, delegation context, account index).
 * Earlier channels of the same profile are kept.
 */
export async function saveSessionFromBrowser(o: {
  home: string;
  profile: string;
  page: DriverPage;
  recording: Recording;
  channelId: string;
  now?: Date;
}): Promise<SavedSession> {
  const cookies = await o.page.cookies([STUDIO_URL, ACCOUNTS_URL]);
  let userAgent: string | null = null;
  try {
    const ua = await o.page.evaluate<unknown>("navigator.userAgent");
    if (typeof ua === "string" && ua) userAgent = ua;
  } catch {
    userAgent = null;
  }
  const rec = o.recording;
  const channel: ChannelSession = {
    channelId: rec.channelId ?? o.channelId,
    clientVersion: rec.clientVersion,
    uiLanguage: rec.uiLanguage,
    user: isObj(rec.context.user) ? structuredClone(rec.context.user) : {},
    authUser: rec.headers["x-goog-authuser"] ?? "0",
    pageId: rec.headers["x-goog-pageid"] ?? null,
    search: rec.search,
    savedAt: (o.now ?? new Date()).toISOString(),
  };
  let previous: SavedSession | null = null;
  try {
    previous = SavedSession.load(o.home, o.profile);
  } catch (e) {
    if (!(e instanceof SessionFileError)) throw e;
  }
  const s = SavedSession.create(o.home, o.profile, { cookies, userAgent, channel, previous });
  s.save({ force: true });
  return s;
}
