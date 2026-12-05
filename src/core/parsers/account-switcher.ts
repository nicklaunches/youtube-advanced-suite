import { channelIdFromStudioUrl, isChannelId, STUDIO_ORIGIN } from "../browser/urls.ts";

/**
 * Studio's own request for its account switcher: a GET with the browser's cookies and no body, answered with JSON
 * behind a `)]}'` line. It lists the channels the signed-in Google account can open in Studio.
 */
export const ACCOUNT_SWITCHER_URL = `${STUDIO_ORIGIN}/getAccountSwitcherEndpoint`;

/** Answers larger than this are not parsed. */
export const ACCOUNT_SWITCHER_MAX_CHARS = 2 * 1024 * 1024;

/** One channel of the signed-in account, with only the fields the tool keeps. */
export interface SwitcherChannel {
  channelId: string;
  title: string | null;
  handle: string | null;
  /** The picture Studio names (https only); never loaded by the dashboard. */
  avatarUrl: string | null;
  /** Studio marks it as the channel it shows now. */
  selected: boolean;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const at = (x: unknown, ...keys: string[]): unknown => {
  let cur = x;
  for (const k of keys) cur = isObj(cur) ? cur[k] : undefined;
  return cur;
};

/** `simpleText`, or the joined `runs[].text`, trimmed; null when empty. */
function text(x: unknown): string | null {
  if (!isObj(x)) return null;
  const raw =
    typeof x.simpleText === "string"
      ? x.simpleText
      : arr(x.runs)
          .map((r) => (isObj(r) && typeof r.text === "string" ? r.text : ""))
          .join("");
  const t = raw.trim();
  return t ? t.slice(0, 200) : null;
}

const WANTED_WIDTH = 64;

function picture(x: unknown): string | null {
  const thumbs = arr(at(x, "thumbnails"))
    .filter(isObj)
    .map((t) => ({
      url: typeof t.url === "string" ? t.url.trim() : "",
      width: typeof t.width === "number" ? t.width : 0,
    }))
    .map((t) => ({ ...t, url: t.url.startsWith("//") ? `https:${t.url}` : t.url }))
    .filter((t) => {
      try {
        return new URL(t.url).protocol === "https:";
      } catch {
        return false;
      }
    })
    .sort((a, b) => a.width - b.width);
  return (thumbs.find((t) => t.width >= WANTED_WIDTH) ?? thumbs.at(-1))?.url ?? null;
}

/** The channel id of the Studio page the entry switches to; relative paths count as Studio's own. */
function channelOf(item: Record<string, unknown>): string | null {
  const url = at(
    item,
    "serviceEndpoint",
    "selectActiveIdentityEndpoint",
    "nextNavigationEndpoint",
    "urlEndpoint",
    "url",
  );
  if (typeof url !== "string" || !url) return null;
  let absolute: string;
  try {
    absolute = new URL(url, STUDIO_ORIGIN).href;
  } catch {
    return null;
  }
  const id = channelIdFromStudioUrl(absolute);
  return id && isChannelId(id) ? id : null;
}

/** The entries under `sections[].accountSectionListRenderer.contents[].accountItemSectionRenderer.contents[]`. */
function entries(json: unknown): unknown[] | null {
  const actions = arr(at(json, "data", "actions") ?? at(json, "actions"));
  let found = false;
  const out: unknown[] = [];
  for (const action of actions) {
    const sections = at(action, "getMultiPageMenuAction", "menu", "multiPageMenuRenderer", "sections");
    if (!Array.isArray(sections)) continue;
    found = true;
    for (const section of sections)
      for (const group of arr(at(section, "accountSectionListRenderer", "contents")))
        out.push(...arr(at(group, "accountItemSectionRenderer", "contents")));
  }
  return found ? out : null;
}

/**
 * The account's channels from a parsed switcher answer, or null when the answer does not have the switcher's shape.
 * Only `accountItem` entries with a channel are read, and of those only the channel id (from the Studio page the entry
 * switches to), the name, the handle, the picture and whether it is selected; disabled entries are skipped. The Google
 * account header and every token and sign-in URL of the answer are never read.
 */
export function parseAccountSwitcher(json: unknown): SwitcherChannel[] | null {
  const list = entries(json);
  if (!list) return null;
  const out: SwitcherChannel[] = [];
  const seen = new Map<string, SwitcherChannel>();
  for (const entry of list) {
    const item = at(entry, "accountItem");
    if (!isObj(item)) continue;
    if (item.isDisabled === true || item.hasChannel === false) continue;
    const channelId = channelOf(item);
    if (!channelId) continue;
    const selected = item.isSelected === true;
    const prev = seen.get(channelId);
    if (prev) {
      prev.selected ||= selected;
      continue;
    }
    const c: SwitcherChannel = {
      channelId,
      title: text(item.accountName),
      handle: text(item.channelHandle),
      avatarUrl: picture(item.accountPhoto),
      selected,
    };
    seen.set(channelId, c);
    out.push(c);
  }
  return out;
}

/** The same from the answer's text: the `)]}'` line removed, then JSON. Null when it is not JSON of that shape. */
export function parseAccountSwitcherText(body: string): SwitcherChannel[] | null {
  if (body.length > ACCOUNT_SWITCHER_MAX_CHARS) return null;
  const json = body.replace(/^\s*\)\]\}'[^\n]*\n?/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  return parseAccountSwitcher(parsed);
}
