import assert from "node:assert/strict";
import type { Attached, AttachOptions } from "../../src/core/browser/attach.ts";
import type {
  BrowserCookie,
  BrowserDriver,
  DriverConnection,
  DriverPage,
  FetchResult,
  RecordedRequest,
} from "../../src/core/browser/driver.ts";
import { StudioSession } from "../../src/core/browser/session.ts";
import { JOIN_PATH } from "../../src/core/query/transport.ts";
import { FAKE_CHANNEL_ID } from "../../src/testing/fake-studio.ts";

export const STUDIO = "https://studio.youtube.com";
export const SIGN_IN = "https://accounts.google.com/v3/signin/identifier";

export function pageRequest(overrides: { channel?: string; version?: string } = {}): RecordedRequest {
  return {
    url: `${STUDIO}${JOIN_PATH}?alt=json`,
    headers: {
      authorization: "SAPISIDHASH test",
      cookie: "SECRET=1",
      "user-agent": "UA",
      referer: `${STUDIO}/`,
      "sec-ch-ua": "x",
      "x-goog-authuser": "0",
      "x-youtube-client-version": overrides.version ?? "1.0",
      "Content-Type": "application/json+protobuf",
    },
    body: JSON.stringify({
      nodes: [],
      context: {
        client: { clientName: 62, clientVersion: overrides.version ?? "1.0", hl: "en", experimentsToken: "e" },
        request: { returnLogEntry: true, sessionInfo: { token: "s" }, eats: "x", consistencyTokenJars: [] },
        user: { delegationContext: { externalChannelId: overrides.channel ?? FAKE_CHANNEL_ID } },
        clickTracking: { clickTrackingParams: "c" },
        clientScreenNonce: "n",
      },
    }),
  };
}

/** Made-up values in a switcher answer that must never leave the parser: account, tokens, sign-in URLs, bylines. */
export const SWITCHER_SECRET = "SECRET-";

/**
 * An answer of Studio's account switcher in the recorded shape, with the `)]}'` line, for the given channels: the
 * Google account header, the tokens, the sign-in URL and the byline of every entry hold SWITCHER_SECRET markers, and
 * a link entry follows the accounts.
 */
export function switcherAnswer(channels: { id: string; title: string; handle?: string; selected?: boolean }[]) {
  const items = channels.map((c, i) => ({
    accountItem: {
      accountName: { simpleText: c.title },
      ...(c.handle ? { channelHandle: { simpleText: c.handle } } : {}),
      accountByline: { simpleText: `${SWITCHER_SECRET}BYLINE-${i}` },
      accountPhoto: { thumbnails: [{ url: `https://avatar.example/p${i}=s88`, width: 88, height: 88 }] },
      isSelected: c.selected === true,
      isDisabled: false,
      hasChannel: true,
      serviceEndpoint: {
        selectActiveIdentityEndpoint: {
          nextNavigationEndpoint: { urlEndpoint: { url: `${STUDIO}/channel/${c.id}` } },
          supportedTokens: [
            { accountStateToken: { hasChannel: true, obfuscatedGaiaId: `${SWITCHER_SECRET}GAIA-${i}` } },
            { offlineCacheKeyToken: { clientCacheKey: `${SWITCHER_SECRET}CACHE-${i}` } },
            { accountSigninToken: { signinUrl: `https://accounts.example/${SWITCHER_SECRET}SIGNIN-${i}` } },
            { datasyncIdToken: { datasyncIdToken: `${SWITCHER_SECRET}DATASYNC-${i}` } },
          ],
        },
      },
    },
  }));
  const json = {
    code: "SUCCESS",
    data: {
      actions: [
        {
          getMultiPageMenuAction: {
            menu: {
              multiPageMenuRenderer: {
                sections: [
                  {
                    accountSectionListRenderer: {
                      header: {
                        googleAccountHeaderRenderer: {
                          name: { simpleText: `${SWITCHER_SECRET}ACCOUNT-NAME` },
                          email: { simpleText: `${SWITCHER_SECRET}ACCOUNT-EMAIL` },
                        },
                      },
                      contents: [
                        {
                          accountItemSectionRenderer: {
                            contents: [
                              ...items,
                              {
                                compactLinkRenderer: {
                                  navigationEndpoint: {
                                    urlEndpoint: { url: `https://accounts.example/${SWITCHER_SECRET}ADD` },
                                  },
                                },
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          },
        },
      ],
    },
  };
  return `)]}'\n${JSON.stringify(json)}`;
}

/** A page whose network and navigation are scripted. */
export class FakePage implements DriverPage {
  current = "about:blank";
  closed = false;
  records = 0;
  sent: { url: string; headers: Record<string, string>; body: unknown }[] = [];
  identity: Record<string, unknown> = { channelId: FAKE_CHANNEL_ID, hl: "en", clientVersion: "1.0", title: "Demo" };
  script: {
    afterGoto?: (url: string) => string;
    record?: (n: number) => RecordedRequest | null;
    fetch?: (n: number, url: string) => FetchResult;
    /** Answers GET requests, such as the account switcher; without it every GET gets a 404. */
    get?: (n: number, url: string) => FetchResult;
  };
  constructor(script: FakePage["script"] = {}) {
    this.script = script;
  }
  async goto(url: string) {
    this.current = this.script.afterGoto ? this.script.afterGoto(url) : url;
    return this.current;
  }
  async url() {
    return this.current;
  }
  async recordRequest(url: string, pathPart: string) {
    assert.equal(pathPart, JOIN_PATH);
    this.current = url;
    const r = this.script.record ? this.script.record(this.records++) : pageRequest();
    if (!r) this.current = SIGN_IN;
    return { request: r, finalUrl: this.current };
  }
  async fetch(url: string, headers: Record<string, string>, body: string) {
    this.sent.push({ url, headers, body: JSON.parse(body) });
    return this.script.fetch
      ? this.script.fetch(this.sent.length - 1, url)
      : { status: 200, text: JSON.stringify({ ok: true }) };
  }
  gets: string[] = [];
  async get(url: string) {
    this.gets.push(url);
    return this.script.get ? this.script.get(this.gets.length - 1, url) : { status: 404, text: "" };
  }
  cookieJar: BrowserCookie[] = [];
  cookieCalls: string[][] = [];
  async cookies(urls: string[]) {
    this.cookieCalls.push(urls);
    return structuredClone(this.cookieJar);
  }
  userAgent = "Mozilla/5.0 FakeChrome";
  async evaluate<T>(expression?: string) {
    if (expression === "navigator.userAgent") return this.userAgent as T;
    return this.identity as T;
  }
  async close() {
    this.closed = true;
  }
}

export class FakeDriver implements BrowserDriver {
  pages: FakePage[] = [];
  detached = 0;
  makePage: () => FakePage;
  constructor(makePage: () => FakePage = () => new FakePage()) {
    this.makePage = makePage;
  }
  async connect(): Promise<DriverConnection> {
    return {
      newPage: async () => {
        const p = this.makePage();
        this.pages.push(p);
        return p;
      },
      detach: async () => {
        this.detached++;
        for (const p of this.pages) await p.close();
      },
    };
  }
}

/**
 * An `attach` that opens the tool's tab on a FakeDriver instead of a Chrome: records each call and each release, and
 * says whether the window counts as opened now (a window that was already open is attached to, not started).
 */
export function fakeAttach(makePage: () => FakePage, o: { startedNow?: boolean } = {}) {
  const driver = new FakeDriver(makePage);
  const calls: AttachOptions[] = [];
  const releases: { keepOpen?: boolean }[] = [];
  const attach = async (options: AttachOptions): Promise<Attached> => {
    calls.push(options);
    const session = await StudioSession.open(driver, "http://127.0.0.1:1");
    return {
      session,
      cdpUrl: "http://127.0.0.1:1",
      startedNow: o.startedNow ?? true,
      paths: null,
      release: async (r = {}) => {
        releases.push(r);
        await session.close();
      },
    };
  };
  return { driver, calls, releases, attach };
}

/** A sleep that waits until the test calls `tick`, with a clock that moves by the time slept. */
export function steppedClock(start = Date.parse("2026-12-01T12:00:00Z")) {
  let t = start;
  const waiting: (() => void)[] = [];
  const sleep = (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        t += ms;
        resolve();
      };
      if (signal?.aborted) return done();
      waiting.push(done);
      signal?.addEventListener("abort", done, { once: true });
    });
  return {
    now: () => t,
    sleep,
    sleeping: () => waiting.length,
    /** Ends every pending sleep. */
    tick: () => {
      for (const w of waiting.splice(0)) w();
    },
  };
}
