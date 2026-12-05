import { JOIN_PATH, type Transport, type TransportResponse } from "../query/transport.ts";
import type { DriverPage, RecordedRequest } from "./driver.ts";

export class SignedOutError extends Error {
  override name = "SignedOutError";
}

/** What the tool keeps from the page's own request: never logged, never stored. */
export interface Recording {
  origin: string;
  /** Query string of the recorded URL (for example `?alt=json`), reused on every path. */
  search: string;
  headers: Record<string, string>;
  /** Studio's `context` block without the page-only fields. */
  context: Record<string, unknown>;
  /** The channel the session acts for, from the context's delegation block, when present. */
  channelId: string | null;
  clientVersion: string | null;
  uiLanguage: string | null;
}

const DROP_HEADER =
  /^(?::|sec-|user-agent$|referer$|cookie$|content-length$|content-encoding$|accept-encoding$|host$|origin$|connection$)/i;

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * Removes the fields a page adds for its own load (session token, experiment token, screen nonce, click tracking,
 * consistency tokens). Studio accepts the request without them [spike].
 */
export function stripPageOnlyContext(context: unknown): Record<string, unknown> {
  const c = structuredClone(isObj(context) ? context : {});
  if (isObj(c.request)) {
    delete c.request.sessionInfo;
    delete c.request.eats;
    delete c.request.consistencyTokenJars;
  }
  if (isObj(c.client)) delete c.client.experimentsToken;
  delete c.clickTracking;
  delete c.clientScreenNonce;
  return c;
}

export function recordingFrom(req: RecordedRequest): Recording {
  const u = new URL(req.url);
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) if (!DROP_HEADER.test(k)) headers[k.toLowerCase()] = v;
  headers["content-type"] = "application/json";
  let body: unknown;
  try {
    body = JSON.parse(req.body);
  } catch {
    body = undefined;
  }
  const context = stripPageOnlyContext(isObj(body) ? body.context : undefined);
  const user = isObj(context.user) ? context.user : {};
  const delegation = isObj(user.delegationContext) ? user.delegationContext : {};
  const client = isObj(context.client) ? context.client : {};
  return {
    origin: u.origin,
    search: u.search,
    headers,
    context,
    channelId: typeof delegation.externalChannelId === "string" ? delegation.externalChannelId : null,
    clientVersion: typeof client.clientVersion === "string" ? client.clientVersion : null,
    uiLanguage: typeof client.hl === "string" ? client.hl : null,
  };
}

export interface StudioTransportOptions {
  /** The page to load to record Studio's own join request. */
  recordUrl: string;
  recordTimeoutMs?: number;
  /** Called after each recording, for example to check the channel. */
  onRecording?: (r: Recording) => void;
}

/**
 * The browser Transport: requests are sent with `fetch` from inside a Studio page of the tool's own, with the context
 * block and headers copied from a `join` request the page made itself. On HTTP 401 or 403 it records again once and
 * retries; if that fails too, the 401 or 403 goes back to the caller, which treats the session as signed out.
 */
export class StudioTransport implements Transport {
  readonly #page: DriverPage;
  readonly #opts: StudioTransportOptions;
  #recording: Recording | null = null;
  #inFlight: Promise<Recording> | null = null;
  #generation = 0;
  #recordings = 0;

  constructor(page: DriverPage, options: StudioTransportOptions) {
    this.#page = page;
    this.#opts = options;
  }

  /** The current recording, made on first use. */
  get recording(): Recording | null {
    return this.#recording;
  }

  /** How many times the page was loaded to record. */
  get recordings(): number {
    return this.#recordings;
  }

  async prepare(): Promise<Recording> {
    return this.#recording ?? (await this.#record());
  }

  #record(): Promise<Recording> {
    this.#inFlight ??= (async () => {
      try {
        this.#recordings++;
        const r = await this.#page.recordRequest(this.#opts.recordUrl, JOIN_PATH, this.#opts.recordTimeoutMs ?? 45_000);
        if (!r.request) throw new SignedOutError("Studio sent the session to a sign-in page");
        const rec = recordingFrom(r.request);
        this.#recording = rec;
        this.#generation++;
        this.#opts.onRecording?.(rec);
        return rec;
      } finally {
        this.#inFlight = null;
      }
    })();
    return this.#inFlight;
  }

  async #send(rec: Recording, path: string, body: unknown): Promise<TransportResponse> {
    const payload = isObj(body) && "context" in body ? body : { context: rec.context, ...(isObj(body) ? body : {}) };
    const res = await this.#page.fetch(`${rec.origin}${path}${rec.search}`, rec.headers, JSON.stringify(payload));
    let json: unknown;
    try {
      json = JSON.parse(res.text);
    } catch {
      json = undefined;
    }
    return { status: res.status, json };
  }

  async post(path: string, body: unknown, options: { signal?: AbortSignal } = {}): Promise<TransportResponse> {
    options.signal?.throwIfAborted();
    const rec = this.#recording ?? (await this.#record());
    const generation = this.#generation;
    const first = await this.#send(rec, path, body);
    if (first.status !== 401 && first.status !== 403) return first;
    options.signal?.throwIfAborted();
    let fresh: Recording;
    try {
      fresh = this.#generation > generation && this.#recording ? this.#recording : await this.#record();
    } catch (e) {
      if (e instanceof SignedOutError) return first;
      throw e;
    }
    return await this.#send(fresh, path, body);
  }
}
