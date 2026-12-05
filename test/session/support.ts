import { gunzipSync } from "node:zlib";
import type { StoredCookie } from "../../src/core/session/cookies.ts";
import { type ChannelSession, SavedSession } from "../../src/core/session/store.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import type { FakeStudio } from "../../src/testing/fake-studio.ts";
import { FAKE_CHANNEL_ID } from "../../src/testing/fake-studio.ts";

const YEAR = Math.floor(Date.now() / 1000) + 365 * 86_400;

/** Made-up cookie values, long and distinctive, so the guard tests can search every output for them. */
export const SECRET = {
  sapisid: "testsecret-SAPISID-0a1b2c3d4e5f",
  p1apisid: "testsecret-1PAPISID-6a7b8c9d0e1f",
  p3apisid: "testsecret-3PAPISID-2a3b4c5d6e7f",
  psid: "testsecret-1PSID-8a9b0c1d2e3f",
  psidts: "testsecret-1PSIDTS-4a5b6c7d8e9f",
  sid: "testsecret-SID-0f1e2d3c4b5a",
  ysc: "testsecret-YSC-9f8e7d6c5b4a",
  accounts: "testsecret-LSID-3f2e1d0c9b8a",
  other: "testsecret-OTHER-7f6e5d4c3b2a",
} as const;

const c = (name: string, value: string, domain: string, extra: Partial<StoredCookie> = {}): StoredCookie => ({
  name,
  value,
  domain,
  path: "/",
  expires: YEAR,
  secure: true,
  httpOnly: false,
  ...extra,
});

export function testCookies(): StoredCookie[] {
  return [
    c("SAPISID", SECRET.sapisid, ".youtube.com"),
    c("__Secure-1PAPISID", SECRET.p1apisid, ".youtube.com"),
    c("__Secure-3PAPISID", SECRET.p3apisid, ".youtube.com"),
    c("SID", SECRET.sid, ".youtube.com", { secure: false }),
    c("YSC", SECRET.ysc, ".youtube.com", { expires: -1 }),
    c("SAPISID", SECRET.sapisid, ".google.com"),
    c("__Secure-1PSID", SECRET.psid, ".google.com", { httpOnly: true }),
    c("__Secure-1PSIDTS", SECRET.psidts, ".google.com", { httpOnly: true }),
    c("LSID", SECRET.accounts, "accounts.google.com", { httpOnly: true }),
    c("OTHER", SECRET.other, ".example.com"),
  ];
}

export function testChannel(channelId = FAKE_CHANNEL_ID, extra: Partial<ChannelSession> = {}): ChannelSession {
  return {
    channelId,
    clientVersion: "1.20261201.00.00",
    uiLanguage: "en",
    user: {
      delegationContext: {
        externalChannelId: channelId,
        roleType: { channelRoleType: "CREATOR_CHANNEL_ROLE_TYPE_OWNER" },
      },
    },
    authUser: "0",
    pageId: null,
    search: "?alt=json",
    savedAt: new Date().toISOString(),
    ...extra,
  };
}

/** Writes a session file for the profile and returns it loaded. */
export function writeTestSession(
  home: string,
  profile: string,
  o: { cookies?: StoredCookie[]; channel?: ChannelSession } = {},
): SavedSession {
  const s = SavedSession.create(home, profile, {
    cookies: o.cookies ?? testCookies(),
    userAgent: "Mozilla/5.0 TestChrome",
    channel: o.channel ?? testChannel(),
  });
  s.save({ force: true });
  return SavedSession.load(home, profile) as SavedSession;
}

export interface SeenRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * A fetch that plays Google: studio.youtube.com answers from the fake Studio (with a changing YSC cookie), and
 * accounts.google.com/RotateCookies sets a new `__Secure-1PSIDTS`. Every request is recorded.
 */
export function googleFetch(
  studio: FakeStudio,
  o: { studioStatus?: (n: number) => number | null; rotateStatus?: number; seen?: SeenRequest[] } = {},
) {
  const seen = o.seen ?? [];
  let n = 0;
  let rotations = 0;
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = typeof init?.body === "string" ? init.body : "";
    let parsed: unknown = body;
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = body;
    }
    seen.push({ url: url.href, headers, body: parsed });
    if (url.hostname === "accounts.google.com") {
      rotations++;
      return new Response("", {
        status: o.rotateStatus ?? 200,
        headers: [
          [
            "set-cookie",
            `__Secure-1PSIDTS=testsecret-rotated-${rotations}; Domain=.google.com; Path=/; Secure; HttpOnly`,
          ],
        ],
      });
    }
    if (url.hostname !== "studio.youtube.com") throw new Error(`unexpected host ${url.hostname}`);
    const forced = o.studioStatus?.(n++);
    if (forced) return new Response(JSON.stringify({ error: { code: forced } }), { status: forced });
    const r = studio.handle(url.pathname, JSON.parse(body));
    return new Response(JSON.stringify(r.json), {
      status: r.status,
      headers: [["set-cookie", `YSC=testsecret-ysc-${n}; Domain=.youtube.com; Path=/; Secure; HttpOnly`]],
    });
  };
  return Object.assign(fn as typeof fetch, { seen });
}

/** Every value of every row of every table, compressed payloads inflated, for the leak checks. */
export function dbText(path: string): string {
  const db = openDatabase(path, { readOnly: true });
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all<{ name: string }>()
      .map((t) => t.name);
    const parts: string[] = [];
    for (const t of tables)
      for (const row of db.prepare(`SELECT * FROM "${t}"`).all<Record<string, unknown>>())
        for (const v of Object.values(row)) {
          if (v instanceof Uint8Array) parts.push(gunzipSync(v).toString("utf8"));
          else parts.push(String(v));
        }
    return parts.join("\n");
  } finally {
    db.close();
  }
}
