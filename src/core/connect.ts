import { type Attached, type AttachOptions, attachStudio } from "./browser/attach.ts";
import type { BrowserDriver } from "./browser/driver.ts";
import type { SignInState, StudioIdentity } from "./browser/session.ts";
import { SignedOutError } from "./browser/transport.ts";
import { STUDIO_HOME } from "./browser/urls.ts";
import { compileRequest, dateRange } from "./query/builder.ts";
import { JOIN_PATH, type Transport, type TransportResponse } from "./query/transport.ts";
import { saveSessionFromBrowser } from "./session/from-browser.ts";
import { HttpTransport } from "./session/http-transport.ts";
import { type RotateOutcome, rotationDisabled } from "./session/rotate.ts";
import { SavedSession } from "./session/store.ts";
import { addDays, localDay } from "./util/dates.ts";

export type CaptureMode = "http" | "browser" | "auto";
export const CAPTURE_MODES: readonly CaptureMode[] = ["http", "browser", "auto"];
export const isCaptureMode = (s: unknown): s is CaptureMode => CAPTURE_MODES.includes(s as CaptureMode);

export interface PreparedTransport {
  channelId: string | null;
  clientVersion?: string | null;
  uiLanguage?: string | null;
}

/** A Studio connection a capture runs through: a tab of the tool's own, or the saved session over plain HTTP. */
export interface StudioConnection {
  readonly mode?: "http" | "browser";
  /** Signed in or not, and the channel; in HTTP mode read from the session file for `channelId` (or its default). */
  identify(channelId?: string | null): Promise<SignInState>;
  /** The Transport for the channel; `prepare` checks it before the first query. */
  transport(channelId: string): Transport & { prepare?(): Promise<PreparedTransport> };
  /** Closes the tool's own tab, and stops Chrome only if this connection started it. HTTP mode has nothing to close. */
  release(options?: { keepOpen?: boolean }): Promise<void>;
}

/** HTTP mode was asked for, but the profile has no saved session. */
export class SessionMissingError extends SignedOutError {
  override name = "SessionMissingError";
}

export interface ConnectOptions {
  home: string;
  profile: string;
  /** Default `http`; with `cdpUrl` it is always `browser`. */
  mode?: CaptureMode | null;
  cdpUrl?: string | null;
  chromePath?: string | null;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  driver?: BrowserDriver;
  /** Opens a browser session; the only way this module starts or attaches to Chrome. Tests pass a spy. */
  attach?: (options: AttachOptions) => Promise<Attached>;
  /** `auto` only: how long to wait for a sign-in by hand in the window it opened (default 0: do not wait). */
  signInWaitMs?: number;
  /** Short lines for a person: rotation outcomes, the fallback to the browser. Never carries a secret. */
  onNotice?: (text: string) => void;
}

/**
 * The mode a capture runs in: `browser` with `cdpUrl`, the explicit mode when one is given, else `http`. Without a
 * saved session `http` ends as signed out; the profile's Chrome opens only when a browser mode is asked for.
 */
export function resolveMode(o: Pick<ConnectOptions, "mode" | "cdpUrl">): CaptureMode {
  if (o.cdpUrl) return "browser";
  if (o.mode) return o.mode;
  return "http";
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function browserConnection(attached: Attached): StudioConnection {
  return {
    mode: "browser",
    identify: () => attached.session.identify(),
    transport: (channelId) => attached.session.transport(channelId),
    release: (o) => attached.release(o),
  };
}

function httpIdentity(session: SavedSession, channelId?: string | null): SignInState {
  if (!session.jar.has("SAPISID")) return { state: "signed_out", host: "accounts.google.com" };
  const c = session.channel(channelId ?? null);
  if (!c) {
    if (channelId)
      throw new SignedOutError(
        `the saved session of profile ${session.profile} has no record of this channel; run \`plaudo-yt login --profile ${session.profile}\` while Studio shows it`,
      );
    return { state: "unknown", host: "studio.youtube.com" };
  }
  const identity: StudioIdentity = {
    channelId: c.channelId,
    channelTitle: null,
    uiLanguage: c.uiLanguage,
    clientVersion: c.clientVersion,
  };
  return { state: "signed_in", identity };
}

function rotationNotice(onNotice?: (t: string) => void) {
  return (r: RotateOutcome) => {
    if (r.reason !== "recent") onNotice?.(`session: ${r.message}`);
  };
}

function loadSession(o: ConnectOptions): SavedSession {
  const s = SavedSession.load(o.home, o.profile);
  if (!s)
    throw new SessionMissingError(
      `profile ${o.profile} has no saved session: run \`plaudo-yt login --profile ${o.profile}\`, or capture with --mode browser`,
    );
  return s;
}

function httpConnection(o: ConnectOptions, session: SavedSession): StudioConnection {
  const noRotate = rotationDisabled(o.env ?? process.env);
  return {
    mode: "http",
    identify: async (channelId) => httpIdentity(session, channelId),
    transport: (channelId) =>
      new HttpTransport(session, channelId, {
        ...(o.fetch ? { fetch: o.fetch } : {}),
        noRotate,
        onRotate: rotationNotice(o.onNotice),
      }),
    release: async () => {},
  };
}

/** One small query: the channel's views for the last seven days. */
async function probe(t: Transport): Promise<TransportResponse> {
  const today = localDay();
  const { body } = compileRequest([
    { id: "probe", dimensions: [], metrics: ["EXTERNAL_VIEWS"], range: dateRange(addDays(today, -6), today) },
  ]);
  return await t.post(JOIN_PATH, body);
}

/**
 * `auto`: the saved session over HTTP; when Studio answers it as signed out, the profile's own Chrome opens, the
 * session is saved again from it (after a sign-in by hand when `signInWaitMs` allows one) and the run goes on over HTTP.
 */
function autoConnection(o: ConnectOptions, first: SavedSession): StudioConnection {
  let session = first;
  let attached: Attached | null = null;
  const attach = o.attach ?? attachStudio;
  const http = () => httpConnection(o, session);

  async function refreshFromBrowser(channelId: string): Promise<void> {
    o.onNotice?.("the saved session is signed out: opening the profile's Chrome to refresh it");
    attached = await attach({
      home: o.home,
      profile: o.profile,
      chromePath: o.chromePath ?? null,
      startUrl: STUDIO_HOME,
      ...(o.env ? { env: o.env } : {}),
      ...(o.driver ? { driver: o.driver } : {}),
    });
    let state = await attached.session.identify();
    const deadline = Date.now() + (o.signInWaitMs ?? 0);
    if (state.state !== "signed_in" && o.signInWaitMs)
      o.onNotice?.("sign in to YouTube Studio in the Chrome window that opened; waiting");
    while (state.state !== "signed_in" && Date.now() < deadline) {
      await sleep(2000);
      state = await attached.session.currentState();
    }
    if (state.state !== "signed_in") throw new SignedOutError("Studio is signed out in the profile's Chrome too");
    if (state.identity.channelId !== channelId)
      throw new SignedOutError("the profile's Chrome shows another channel; switch channels there first");
    const rec = await attached.session.transport(channelId).prepare();
    session = await saveSessionFromBrowser({
      home: o.home,
      profile: o.profile,
      page: attached.session.page,
      recording: rec,
      channelId,
    });
    o.onNotice?.(`session saved again to ${session.file}`);
  }

  return {
    mode: "http",
    identify: async (channelId) => httpIdentity(session, channelId),
    transport: (channelId) => {
      let current = http().transport(channelId) as HttpTransport;
      return {
        post: (path, body, options) => current.post(path, body, options),
        prepare: async () => {
          let signedOut = false;
          try {
            await current.prepare();
            const r = await probe(current);
            signedOut = r.status === 401 || r.status === 403;
          } catch (e) {
            if (!(e instanceof SignedOutError)) throw e;
            signedOut = true;
          }
          if (signedOut) {
            await refreshFromBrowser(channelId);
            current = http().transport(channelId) as HttpTransport;
          }
          return await current.prepare();
        },
      };
    },
    release: async (r) => {
      await (attached as Attached | null)?.release(r);
    },
  };
}

/**
 * Opens the connection a capture, `doctor --live` or the capture service runs through. `http` never starts or
 * contacts a browser; `browser` is the tool's own tab in the profile's Chrome (or the Chrome given with `cdpUrl`);
 * `auto` is `http` with a fallback to the profile's Chrome on sign-out.
 */
export async function connectStudio(o: ConnectOptions): Promise<StudioConnection> {
  const mode = resolveMode(o);
  if (mode === "http") return httpConnection(o, loadSession(o));
  if (mode === "auto") {
    const s = SavedSession.load(o.home, o.profile);
    if (s) return autoConnection(o, s);
    o.onNotice?.(`profile ${o.profile} has no saved session yet: using its Chrome`);
  }
  const attached = await (o.attach ?? attachStudio)({
    home: o.home,
    profile: o.profile,
    cdpUrl: o.cdpUrl ?? null,
    chromePath: o.chromePath ?? null,
    ...(o.env ? { env: o.env } : {}),
    ...(o.driver ? { driver: o.driver } : {}),
  });
  return browserConnection(attached);
}
