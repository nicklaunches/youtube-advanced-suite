import { SignedOutError } from "../browser/transport.ts";
import type { Transport, TransportResponse } from "../query/transport.ts";
import { sapisidHash } from "./auth.ts";
import { STUDIO_URL } from "./cookies.ts";
import { safeError } from "./redact.ts";
import { type RotateOutcome, rotateCookies } from "./rotate.ts";
import type { ChannelSession, SavedSession } from "./store.ts";

/** Used only when the session file has no user agent of the browser it came from. */
export const FALLBACK_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
/** Studio's web client id in the request context. */
const STUDIO_CLIENT_NAME = 62;

export interface HttpTransportOptions {
  fetch?: typeof fetch;
  now?: () => number;
  /** Turns cookie rotation off (`PLAUDO_NO_ROTATE=1`). */
  noRotate?: boolean;
  /** Each rotation attempt's outcome, without any cookie value. */
  onRotate?: (outcome: RotateOutcome) => void;
  timeoutMs?: number;
}

export interface PreparedChannel {
  channelId: string;
  clientVersion: string | null;
  uiLanguage: string | null;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * The plain HTTP Transport: Node's `fetch` to studio.youtube.com with the saved session's cookies and an
 * `authorization` header computed from them, no browser in the path. Same contract as the browser Transport: it
 * resolves for every HTTP answer and rejects only when none arrived. On 401 or 403 it rotates the cookies once and,
 * when that changed them, sends the request once more; otherwise the status goes back to the caller.
 */
export class HttpTransport implements Transport {
  readonly #session: SavedSession;
  readonly #channelId: string;
  readonly #opts: HttpTransportOptions;
  #rotation: Promise<RotateOutcome> | null = null;
  #authRotation: Promise<RotateOutcome> | null = null;
  #authRotationSettled = false;
  #requests = 0;

  constructor(session: SavedSession, channelId: string, options: HttpTransportOptions = {}) {
    this.#session = session;
    this.#channelId = channelId;
    this.#opts = options;
  }

  /** Requests sent to Studio, retries included. */
  get requests(): number {
    return this.#requests;
  }

  #channel(): ChannelSession {
    const c = this.#session.channel(this.#channelId);
    if (!c)
      throw new SignedOutError(
        `the saved session has no record of this channel; run \`plaudo-yt login --profile ${this.#session.profile}\` while Studio shows it`,
      );
    return c;
  }

  /** Checks that the session can sign requests for the channel, and rotates the cookies when they are due. */
  async prepare(): Promise<PreparedChannel> {
    const c = this.#channel();
    if (!this.#session.jar.has("SAPISID", STUDIO_URL, this.#now()))
      throw new SignedOutError("the saved session has no sign-in cookie left; run `plaudo-yt login` again");
    if (!this.#opts.noRotate) {
      try {
        this.#opts.onRotate?.(await this.#rotate());
      } catch {
        this.#opts.onRotate?.({ rotated: false, reason: "no_answer", changed: false, message: "rotation failed" });
      }
    }
    return { channelId: c.channelId, clientVersion: c.clientVersion, uiLanguage: c.uiLanguage };
  }

  #now(): number {
    return (this.#opts.now ?? Date.now)();
  }

  #rotateNow(): Promise<RotateOutcome> {
    return rotateCookies(this.#session, {
      ...(this.#opts.fetch ? { fetch: this.#opts.fetch } : {}),
      ...(this.#opts.now ? { now: this.#opts.now } : {}),
      disabled: this.#opts.noRotate === true,
    });
  }

  #rotate(): Promise<RotateOutcome> {
    this.#rotation ??= this.#rotateNow();
    return this.#rotation;
  }

  async #send(path: string, body: unknown, signal: AbortSignal | undefined): Promise<TransportResponse> {
    const c = this.#channel();
    const url = `${STUDIO_URL}${path}${c.search}`;
    const now = this.#now();
    const jar = this.#session.jar;
    const auth = sapisidHash((n) => jar.value(n, STUDIO_URL, now), STUDIO_URL, now);
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-origin": STUDIO_URL,
      origin: STUDIO_URL,
      "x-goog-authuser": c.authUser,
      cookie: jar.header(url, now),
      "user-agent": this.#session.userAgent ?? FALLBACK_USER_AGENT,
    };
    if (auth) headers.authorization = auth;
    if (c.pageId) headers["x-goog-pageid"] = c.pageId;
    const payload =
      isObj(body) && "context" in body
        ? body
        : {
            context: {
              client: {
                clientName: STUDIO_CLIENT_NAME,
                ...(c.clientVersion ? { clientVersion: c.clientVersion } : {}),
                ...(c.uiLanguage ? { hl: c.uiLanguage } : {}),
                utcOffsetMinutes: -new Date().getTimezoneOffset(),
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              },
              user: c.user,
            },
            ...(isObj(body) ? body : {}),
          };
    const timeout = AbortSignal.timeout(this.#opts.timeoutMs ?? 60_000);
    let res: Response;
    let text: string;
    this.#requests++;
    try {
      res = await (this.#opts.fetch ?? fetch)(url, {
        method: "POST",
        redirect: "manual",
        headers,
        body: JSON.stringify(payload),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      text = await res.text();
    } catch (e) {
      if (signal?.aborted) throw signal.reason;
      const code = (e as { cause?: { code?: unknown } }).cause?.code;
      const why = timeout.aborted
        ? "timed out"
        : typeof code === "string" && /^[A-Z_]+$/.test(code)
          ? code
          : "network error";
      throw safeError(`no answer from Studio (${why})`, [...jar.secrets(), ...(auth ? [auth] : [])]);
    }
    if (jar.apply(res.headers.getSetCookie(), url, this.#now())) this.#session.save();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: res.status, json };
  }

  async post(path: string, body: unknown, options: { signal?: AbortSignal } = {}): Promise<TransportResponse> {
    options.signal?.throwIfAborted();
    const first = await this.#send(path, body, options.signal);
    if (first.status !== 401 && first.status !== 403) return first;
    if (this.#opts.noRotate) return first;
    if (this.#authRotationSettled) return first;
    this.#authRotation ??= this.#rotateNow().then(
      (r) => {
        this.#authRotationSettled = true;
        this.#opts.onRotate?.(r);
        return r;
      },
      (e) => {
        this.#authRotationSettled = true;
        throw e;
      },
    );
    const r = await this.#authRotation.catch(() => null);
    if (!r?.changed) return first;
    options.signal?.throwIfAborted();
    return await this.#send(path, body, options.signal);
  }
}
