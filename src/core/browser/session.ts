import { ACCOUNT_SWITCHER_URL, parseAccountSwitcherText, type SwitcherChannel } from "../parsers/account-switcher.ts";
import type { BrowserDriver, DriverConnection, DriverPage } from "./driver.ts";
import { StudioTransport } from "./transport.ts";
import {
  channelExploreUrl,
  channelIdFromStudioUrl,
  isChannelId,
  isSignInUrl,
  STUDIO_HOME,
  studioChannelUrl,
} from "./urls.ts";

export interface StudioIdentity {
  channelId: string;
  /** The channel name shown in Studio's side panel, when the page shows one. */
  channelTitle: string | null;
  uiLanguage: string | null;
  clientVersion: string | null;
}

export type SignInState =
  | { state: "signed_in"; identity: StudioIdentity }
  | { state: "signed_out"; host: string }
  | { state: "unknown"; host: string };

const IDENTITY_SCRIPT = `(() => {
  const c = (window.ytcfg && window.ytcfg.data_) || {};
  const name = document.querySelector("#entity-name");
  return {
    channelId: typeof c.CHANNEL_ID === "string" ? c.CHANNEL_ID : null,
    hl: typeof c.HL === "string" ? c.HL : null,
    clientVersion: typeof c.INNERTUBE_CLIENT_VERSION === "string" ? c.INNERTUBE_CLIENT_VERSION : null,
    title: name && name.textContent ? name.textContent.trim() || null : null,
  };
})()`;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

/**
 * One tab of the tool's own in an attached Chrome. It reads what Studio shows about the session (signed in or not,
 * the active channel) and gives the Transport that sends requests from inside the page. It only navigates its own tab
 * to Studio pages; it never types, clicks or touches another tab. `close` closes only its own tab and drops the
 * connection.
 */
export class StudioSession {
  readonly #conn: DriverConnection;
  readonly page: DriverPage;
  #closed = false;

  private constructor(conn: DriverConnection, page: DriverPage) {
    this.#conn = conn;
    this.page = page;
  }

  static async open(driver: BrowserDriver, cdpUrl: string, options: { timeoutMs?: number } = {}) {
    const conn = await driver.connect(cdpUrl, options.timeoutMs ?? 15_000);
    try {
      return new StudioSession(conn, await conn.newPage());
    } catch (e) {
      await conn.detach();
      throw e;
    }
  }

  /** Reads the state of the page as it is, without navigating. */
  async currentState(): Promise<SignInState> {
    const url = await this.page.url();
    if (isSignInUrl(url)) return { state: "signed_out", host: hostOf(url) };
    const fromUrl = channelIdFromStudioUrl(url);
    if (!fromUrl) return { state: "unknown", host: hostOf(url) };
    let info: { channelId: string | null; hl: string | null; clientVersion: string | null; title: string | null };
    try {
      info = await this.page.evaluate(IDENTITY_SCRIPT);
    } catch {
      info = { channelId: null, hl: null, clientVersion: null, title: null };
    }
    const channelId = info.channelId && isChannelId(info.channelId) ? info.channelId : fromUrl;
    return {
      state: "signed_in",
      identity: { channelId, channelTitle: info.title, uiLanguage: info.hl, clientVersion: info.clientVersion },
    };
  }

  /** Loads Studio's start page and waits until it shows a channel or a sign-in page. */
  async identify(options: { timeoutMs?: number } = {}): Promise<SignInState> {
    await this.page.goto(STUDIO_HOME, 45_000);
    return await this.#settle(options.timeoutMs ?? 20_000);
  }

  /**
   * Loads the channel's own Studio page in this tab and waits as `identify` does. Studio shows that channel when the
   * signed-in account can open it, else the account's own; the caller compares.
   */
  async showChannel(channelId: string, options: { timeoutMs?: number } = {}): Promise<SignInState> {
    await this.page.goto(studioChannelUrl(channelId), 45_000);
    return await this.#settle(options.timeoutMs ?? 20_000);
  }

  /**
   * The channels the signed-in Google account can open, read with the request Studio's own channel switcher sends,
   * from this tab while it is on Studio, so the browser adds its own cookies. Null when the tab is not on a Studio
   * channel page, the request fails, or the answer has no channel. The answer is parsed here and dropped: only the
   * fields of SwitcherChannel leave this method.
   */
  async accountChannels(options: { timeoutMs?: number } = {}): Promise<SwitcherChannel[] | null> {
    try {
      if (!channelIdFromStudioUrl(await this.page.url())) return null;
      const r = await this.page.get(ACCOUNT_SWITCHER_URL, options.timeoutMs ?? 15_000);
      if (r.status !== 200 || typeof r.text !== "string") return null;
      const list = parseAccountSwitcherText(r.text);
      return list?.length ? list : null;
    } catch {
      return null;
    }
  }

  async #settle(timeoutMs: number): Promise<SignInState> {
    const deadline = Date.now() + timeoutMs;
    let state = await this.currentState();
    while (state.state === "unknown" && Date.now() < deadline) {
      await sleep(500);
      state = await this.currentState();
    }
    if (state.state === "signed_in" && !state.identity.channelTitle) {
      for (let i = 0; i < 6 && state.state === "signed_in" && !state.identity.channelTitle; i++) {
        await sleep(500);
        const again = await this.currentState();
        if (again.state === "signed_in") state = again;
      }
    }
    return state;
  }

  /** The browser Transport for the channel, recording from the channel's own explore page. */
  transport(channelId: string, options: { recordTimeoutMs?: number } = {}): StudioTransport {
    return new StudioTransport(this.page, {
      recordUrl: channelExploreUrl(channelId),
      ...(options.recordTimeoutMs ? { recordTimeoutMs: options.recordTimeoutMs } : {}),
    });
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await this.#conn.detach();
  }
}
