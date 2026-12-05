import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { type AvatarOutcome, refreshChannelAvatar } from "../core/avatar.ts";
import { type Attached, type AttachOptions, attachStudio } from "../core/browser/attach.ts";
import { ChromeNotFoundError } from "../core/browser/chrome.ts";
import { BrowserStartError } from "../core/browser/launch.ts";
import { ProfileError, profilePaths } from "../core/browser/profile.ts";
import type { SignInState, StudioIdentity, StudioSession } from "../core/browser/session.ts";
import { termsAccepted, termsMessage } from "../core/browser/terms.ts";
import { SignedOutError } from "../core/browser/transport.ts";
import { isChannelId } from "../core/browser/urls.ts";
import type { SwitcherChannel } from "../core/parsers/account-switcher.ts";
import { saveSessionFromBrowser } from "../core/session/from-browser.ts";
import {
  type LoginChoice,
  type LoginChoiceReason,
  LoginError,
  type LoginHook,
  type LoginState,
  type LoginStatus,
} from "../server/login-hook.ts";
import type { Db } from "../storage/db.ts";
import { getChannel, listChannels } from "../storage/queries.ts";
import { ensureChannel } from "../storage/runs.ts";
import { ProfileLock } from "./profile-lock.ts";

/** How long a sign-in waits for the user, as `plaudo-yt login` without `--timeout`. */
export const DEFAULT_LOGIN_TIMEOUT_MS = 10 * 60_000;

/** The channel record could not be written after the sign-in. */
export class LoginStoreError extends Error {
  override name = "LoginStoreError";
}

export type AttachFn = (options: AttachOptions) => Promise<Attached>;

/** What `runLogin` knows when it needs the user to pick a channel; the caller decides what may be picked. */
export interface ChannelQuestion {
  reason: LoginChoiceReason;
  /** The account's channels as Studio's own switcher lists them; null when that list could not be read. */
  channels: SwitcherChannel[] | null;
  /** What Studio shows in the window now. */
  shown: StudioIdentity;
  /** The channel the sign-in is for, or the one picked last; null before any pick when no channel was named. */
  target: string | null;
}

/**
 * The user's answer: open a listed channel, look at the window again without navigating, keep the channel Studio
 * shows, or stop (cancelled, or no answer in time).
 */
export type ChannelReply = { pick: string } | { tryAgain: true } | { keepShown: true } | { stop: "cancel" | "timeout" };

export interface LoginProcedureOptions {
  db: Db;
  home: string;
  profile: string;
  /** Short name stored with the channel, as `login --alias`. */
  alias?: string | null;
  /**
   * The channel the sign-in is for. Once Studio shows a signed-in state on another channel, the tool's own tab is sent
   * to this channel's Studio page before the session is saved; nothing is clicked or typed.
   */
  channelId?: string | null;
  /** A running Chrome to sign in through instead of the profile's own (the CLI's `--cdp`). */
  cdpUrl?: string | null;
  chromePath?: string | null;
  env?: NodeJS.ProcessEnv;
  /** The fetch the channel picture is downloaded with; tests pass a fake. */
  fetch?: typeof fetch;
  timeoutMs: number;
  /** Leave the window open afterwards even when this sign-in started it. */
  keepOpen?: boolean;
  /** Save the session file (default true). */
  saveSession?: boolean;
  /** Stops the wait for the sign-in. */
  signal?: AbortSignal;
  /** Opens the profile's Studio tab; tests pass a fake browser. */
  attach?: AttachFn;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
  /** `waiting` once the window is open, `saving` once Studio shows a channel. */
  onPhase?: (phase: "waiting" | "saving") => void;
  /**
   * Asks the user to pick a channel while the window stays open: when no channel was named and the account lists
   * several, or when Studio shows another channel than the named one. Without it, the sign-in keeps what Studio shows,
   * as before, and the account's channel list is never read.
   */
  chooseChannel?: (question: ChannelQuestion) => Promise<ChannelReply>;
  /** Diagnostics for a person, never a secret. */
  onDebug?: (text: string) => void;
}

export interface LoginOutcome {
  identity: StudioIdentity | null;
  /** The signal stopped the wait. */
  cancelled: boolean;
  sessionFile: string | null;
  sessionError: string | null;
  avatar: AvatarOutcome | null;
  /** The user kept the channel Studio shows instead of the named one (`keepShown`). */
  keptShown: boolean;
  /** Nobody picked a channel before the deadline. */
  choiceTimedOut: boolean;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** Resolves with the promise's value, or with null as soon as the signal aborts. */
function unlessAborted<T>(p: Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (!signal) return p;
  if (signal.aborted) {
    p.catch(() => {});
    return Promise.resolve(null);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      p.catch(() => {});
      resolve(null);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}

/**
 * What `plaudo-yt login` does, for the CLI and the server alike: opens the profile's own Chrome on Studio (or attaches
 * to it when it already runs), waits until the user has signed in by hand, saves the session file, records the channel
 * with its picture, and closes the window again if it opened it. It never types into the window. Errors from opening
 * the browser are thrown as they are; a failed database write is a LoginStoreError.
 */
export async function runLogin(o: LoginProcedureOptions): Promise<LoginOutcome> {
  const sleep = o.sleep ?? abortableSleep;
  const now = o.now ?? Date.now;
  const attached = await (o.attach ?? attachStudio)({
    home: o.home,
    profile: o.profile,
    cdpUrl: o.cdpUrl ?? null,
    chromePath: o.chromePath ?? null,
    ...(o.env ? { env: o.env } : {}),
  });
  let identity: StudioIdentity | null = null;
  let sessionFile: string | null = null;
  let sessionError: string | null = null;
  let avatar: AvatarOutcome | null = null;
  let keptShown = false;
  let choiceTimedOut = false;
  try {
    o.onPhase?.("waiting");
    const first: SignInState | null = await unlessAborted(attached.session.identify({ timeoutMs: 15_000 }), o.signal);
    if (first?.state === "signed_in") identity = first.identity;
    const deadline = now() + o.timeoutMs;
    let lastHost = "";
    while (!identity && !o.signal?.aborted && now() < deadline) {
      await sleep(2000, o.signal);
      if (o.signal?.aborted) break;
      const s = await attached.session.currentState();
      if (s.state === "signed_in") identity = s.identity;
      else if (s.host !== lastHost) {
        lastHost = s.host;
        o.onDebug?.(`waiting: the tab is on ${s.host || "a blank page"}`);
      }
    }
    if (identity && o.channelId && identity.channelId !== o.channelId && isChannelId(o.channelId)) {
      o.onDebug?.("opening the requested channel in Studio");
      const shown = await unlessAborted(attached.session.showChannel(o.channelId, { timeoutMs: 15_000 }), o.signal);
      if (!shown) identity = null;
      else if (shown.state === "signed_in") identity = shown.identity;
    }
    if (identity && o.chooseChannel) {
      const chosen = await settleChoice(attached.session, identity, o);
      identity = chosen.identity;
      keptShown = chosen.keptShown;
      choiceTimedOut = chosen.timedOut;
    }
    if (identity && !identity.channelTitle) {
      await sleep(1500);
      const s = await attached.session.currentState();
      if (s.state === "signed_in") identity = s.identity;
    }
    if (identity) o.onPhase?.("saving");
    const transport = identity ? attached.session.transport(identity.channelId) : null;
    if (identity && transport && o.saveSession !== false) {
      try {
        const recording = await transport.prepare();
        if (recording.channelId && recording.channelId !== identity.channelId)
          throw new SignedOutError("Studio's own request acts for another channel");
        const saved = await saveSessionFromBrowser({
          home: o.home,
          profile: o.profile,
          page: attached.session.page,
          recording,
          channelId: identity.channelId,
        });
        sessionFile = saved.file;
      } catch (e) {
        sessionError = e instanceof SignedOutError ? e.message : "the session could not be read from the browser";
      }
    }
    if (identity && transport) {
      try {
        ensureChannel(o.db, {
          id: identity.channelId,
          title: identity.channelTitle,
          profile: o.profile,
          alias: o.alias ?? null,
        });
      } catch (e) {
        throw new LoginStoreError(e instanceof Error ? e.message : String(e));
      }
      avatar = await refreshChannelAvatar({
        db: o.db,
        transport,
        channelId: identity.channelId,
        force: true,
        ...(o.fetch ? { fetch: o.fetch } : {}),
      });
    }
  } finally {
    await attached.release({ keepOpen: o.keepOpen === true });
  }
  return {
    identity,
    cancelled: o.signal?.aborted === true,
    sessionFile,
    sessionError,
    avatar,
    keptShown,
    choiceTimedOut,
  };
}

/**
 * Asks for a channel until Studio shows the one picked (or named), the user keeps the one shown, or the question ends
 * unanswered. A pick only sends the tool's own tab to that channel's Studio page; when Studio stays on another
 * channel, the question comes back as `not_switched`, so the user can switch in the window by hand and try again.
 */
async function settleChoice(
  session: StudioSession,
  first: StudioIdentity,
  o: LoginProcedureOptions,
): Promise<{ identity: StudioIdentity | null; keptShown: boolean; timedOut: boolean }> {
  const ask = o.chooseChannel;
  let identity = first;
  let target = o.channelId && isChannelId(o.channelId) ? o.channelId : null;
  if (!ask || (target && identity.channelId === target)) return { identity, keptShown: false, timedOut: false };
  const channels = await unlessAborted(session.accountChannels({ timeoutMs: 15_000 }), o.signal);
  let reason: LoginChoiceReason = "other_channel";
  if (!target) {
    if (!channels || channels.length < 2) return { identity, keptShown: false, timedOut: false };
    reason = "several_channels";
  }
  let picked = false;
  for (let round = 0; round < 1000; round++) {
    if (o.signal?.aborted) break;
    const reply = await ask({ reason, channels, shown: identity, target });
    if (o.signal?.aborted) break;
    if ("stop" in reply) return { identity: null, keptShown: false, timedOut: reply.stop === "timeout" };
    if ("keepShown" in reply)
      return { identity, keptShown: target !== null && identity.channelId !== target, timedOut: false };
    if ("pick" in reply) {
      if (!isChannelId(reply.pick) || !channels?.some((c) => c.channelId === reply.pick)) continue;
      target = reply.pick;
      picked = true;
      o.onDebug?.("opening the picked channel in Studio");
      const shown = await unlessAborted(session.showChannel(reply.pick, { timeoutMs: 15_000 }), o.signal);
      if (!shown) break;
      if (shown.state === "signed_in") identity = shown.identity;
    } else {
      const now = await session.currentState();
      if (now.state === "signed_in") identity = now.identity;
    }
    if (target && identity.channelId === target) return { identity, keptShown: false, timedOut: false };
    if (picked) reason = "not_switched";
  }
  return { identity: null, keptShown: false, timedOut: false };
}

export interface LoginServiceOptions {
  db: Db;
  home: string;
  /** The profile of the first channel added from the dashboard. Default "main", as the CLI. */
  profile?: string;
  chromePath?: string | null;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  /** Shared with the capture service, so a sign-in and a capture never use the same profile at once. */
  lock?: ProfileLock;
  /** The capture run in progress, named in the answer when it holds the profile. */
  activeCaptureRun?: () => number | null;
  /** Default 10 minutes, as the CLI. */
  timeoutMs?: number;
  attach?: AttachFn;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
  /** Every change of a sign-in's state. */
  onState?: (status: LoginStatus) => void;
}

export interface LoginService extends LoginHook {
  readonly activeLoginId: string | null;
  /** Resolves when no sign-in is in progress. */
  idle(): Promise<void>;
  /** Stops the sign-in in progress and waits until its window is released. */
  close(): Promise<void>;
}

const KEEP_FINISHED = 20;

export const LOGIN_MESSAGES = {
  opening: "Opening the profile's Chrome window on YouTube Studio.",
  waiting: "A Chrome window opened. Sign in there by hand; this page waits.",
  saving: "Signed in. Saving the session on this computer.",
  done: "Signed in.",
  doneNoSession: "Signed in, but the session could not be saved: captures cannot run until it is. Sign in again.",
  otherChannel:
    "Signed in, but Studio shows another channel than this one. Switch channels in the Chrome window, then sign in again.",
  cancelled: "Cancelled before Studio showed a signed-in channel.",
  timedOut: "Timed out waiting for the sign-in.",
  noChrome: "Google Chrome was not found on this computer. Start the server with --chrome <path>, then try again.",
  chromeStart: "Chrome could not be started for this profile.",
  profileInUse: "The profile is open in a Chrome window this tool did not start. Close that window, then try again.",
  database: "Signed in, but the channel could not be saved in the database.",
  chooseSeveral:
    "This Google account manages several channels. Pick the one to add; the Chrome window stays open until you do.",
  chooseAllAdded:
    "Every channel this Google account lists is already added. Cancel, then use a channel's own Sign in button to sign it in again.",
  chooseOther: "Studio shows another channel than this one. Pick this channel below to open it in the Chrome window.",
  chooseUnlisted:
    "This Google account does not list this channel. Sign in with the account that manages it in the Chrome window, then press Try again.",
  chooseNoList:
    "Studio shows another channel than this one, and its list of channels could not be read. Switch channels in the Chrome window, then press Try again.",
  chooseNoListAdd:
    "Studio shows another channel than this one, and its list of channels could not be read. Switch channels in the Chrome window and press Try again, or add the channel Studio shows as a new channel.",
  notSwitched:
    "Studio still shows another channel after opening the one you picked. Switch channels in the Chrome window by hand, then press Try again.",
  openingPick: "Opening the channel you picked in Studio.",
  tryingAgain: "Looking at the Chrome window again.",
  addedShown: "Added the channel Studio shows as a new channel. This channel is still not signed in.",
  choiceTimedOut: "Timed out waiting for a channel to be picked.",
  failed: "The sign-in failed. Run plaudo-yt login in a terminal to see why.",
} as const;

function failureMessage(e: unknown): string {
  if (e instanceof ChromeNotFoundError) return LOGIN_MESSAGES.noChrome;
  if (e instanceof BrowserStartError) return LOGIN_MESSAGES.chromeStart;
  if (e instanceof ProfileError) return LOGIN_MESSAGES.profileInUse;
  if (e instanceof LoginStoreError) return LOGIN_MESSAGES.database;
  return LOGIN_MESSAGES.failed;
}

/**
 * The profile for a channel added from the dashboard: `first` when the database has no channel yet, else the first
 * `channel-<n>` that no stored channel uses and that has no folder under `<home>/profiles/`.
 */
export function newProfileName(db: Db, home: string, first = "main"): string {
  const channels = listChannels(db, { includeArchived: true });
  if (!channels.length) return profilePaths(home, first).name;
  const used = new Set(channels.map((c) => c.profile ?? "main"));
  for (let n = channels.length + 1; n < channels.length + 1000; n++) {
    const paths = profilePaths(home, `channel-${n}`);
    if (!used.has(paths.name) && !existsSync(paths.dir)) return paths.name;
  }
  throw new ProfileError("no free profile name for a new channel");
}

/**
 * The sign-in behind the server's LoginHook: one at a time, for a channel already stored with its profile or for a new
 * channel on a profile of its own, in the background of the process that serves the dashboard, through the same
 * `runLogin` as `plaudo-yt login`.
 */
export function createLoginService(options: LoginServiceOptions): LoginService {
  const { db } = options;
  const lock = options.lock ?? new ProfileLock(options.home);
  const statuses = new Map<string, LoginStatus>();
  let active: { loginId: string; done: Promise<void>; controller: AbortController } | null = null;
  const stamp = () => new Date(options.now?.() ?? Date.now()).toISOString();

  const setStatus = (s: LoginStatus) => {
    statuses.delete(s.loginId);
    statuses.set(s.loginId, s);
    while (statuses.size > KEEP_FINISHED) {
      const oldest = statuses.keys().next().value as string;
      if (oldest === active?.loginId) break;
      statuses.delete(oldest);
    }
    options.onState?.(s);
  };

  const update = (loginId: string, state: LoginState, message: string, extra: Partial<LoginStatus> = {}) => {
    const prev = statuses.get(loginId);
    if (!prev) return;
    const ended = state === "done" || state === "failed" || state === "cancelled" || state === "timed_out";
    const { choice: _choice, ...rest } = prev;
    setStatus({ ...rest, ...extra, state, message, finishedAt: ended ? stamp() : null });
  };

  let pending: { loginId: string; choice: LoginChoice; reply: ChannelReply | null; wake: AbortController } | null =
    null;

  /** The question as the dashboard sees it: who may be picked, and which actions are offered. */
  const choiceFor = (q: ChannelQuestion, requested: string | null): { choice: LoginChoice; message: string } => {
    const stored = new Set(listChannels(db, { includeArchived: true }).map((c) => c.id));
    const channels =
      q.channels?.map((c) => {
        const added = stored.has(c.channelId);
        const isRequested = requested !== null && c.channelId === requested;
        return {
          channelId: c.channelId,
          title: c.title,
          handle: c.handle,
          shown: c.channelId === q.shown.channelId,
          requested: isRequested,
          added,
          pickable: requested !== null ? isRequested : !added,
        };
      }) ?? null;
    const listed = channels?.some((c) => c.requested) === true;
    const canTryAgain = q.reason === "not_switched" || (requested !== null && !listed);
    const canAddShown = requested !== null && !listed && !stored.has(q.shown.channelId);
    const choice: LoginChoice = {
      reason: q.reason,
      channels,
      shown: { channelId: q.shown.channelId, title: q.shown.channelTitle },
      canTryAgain,
      canAddShown,
    };
    const message =
      q.reason === "not_switched"
        ? LOGIN_MESSAGES.notSwitched
        : q.reason === "several_channels"
          ? channels?.some((c) => c.pickable)
            ? LOGIN_MESSAGES.chooseSeveral
            : LOGIN_MESSAGES.chooseAllAdded
          : channels === null
            ? canAddShown
              ? LOGIN_MESSAGES.chooseNoListAdd
              : LOGIN_MESSAGES.chooseNoList
            : listed
              ? LOGIN_MESSAGES.chooseOther
              : LOGIN_MESSAGES.chooseUnlisted;
    return { choice, message };
  };

  /** Shows the question and waits for `choose`, the cancel, or the deadline, with the window left open. */
  async function ask(
    loginId: string,
    requested: string | null,
    q: ChannelQuestion,
    controller: AbortController,
  ): Promise<ChannelReply> {
    const sleep = options.sleep ?? abortableSleep;
    const now = options.now ?? Date.now;
    const { choice, message } = choiceFor(q, requested);
    const wake = new AbortController();
    const mine = { loginId, choice, reply: null as ChannelReply | null, wake };
    pending = mine;
    update(loginId, "choose_channel", message, { choice });
    const signal = AbortSignal.any([controller.signal, wake.signal]);
    const deadline = now() + (options.timeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS);
    try {
      while (!mine.reply && !controller.signal.aborted && now() < deadline) await sleep(1000, signal);
    } finally {
      if (pending === mine) pending = null;
    }
    if (mine.reply) return mine.reply;
    return { stop: controller.signal.aborted ? "cancel" : "timeout" };
  }

  async function execute(loginId: string, channelId: string | null, profile: string, controller: AbortController) {
    try {
      const outcome = await runLogin({
        db,
        home: options.home,
        profile,
        channelId,
        chromePath: options.chromePath ?? null,
        ...(options.env ? { env: options.env } : {}),
        ...(options.fetch ? { fetch: options.fetch } : {}),
        timeoutMs: options.timeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS,
        signal: controller.signal,
        ...(options.attach ? { attach: options.attach } : {}),
        ...(options.sleep ? { sleep: options.sleep } : {}),
        ...(options.now ? { now: options.now } : {}),
        onPhase: (phase) => update(loginId, phase, LOGIN_MESSAGES[phase]),
        chooseChannel: (q) => ask(loginId, channelId, q, controller),
      });
      if (!outcome.identity) {
        if (outcome.cancelled) update(loginId, "cancelled", LOGIN_MESSAGES.cancelled);
        else
          update(
            loginId,
            "timed_out",
            outcome.choiceTimedOut ? LOGIN_MESSAGES.choiceTimedOut : LOGIN_MESSAGES.timedOut,
          );
        return;
      }
      const sameChannel = channelId === null || outcome.identity.channelId === channelId;
      const sessionSaved = outcome.sessionFile !== null;
      update(
        loginId,
        "done",
        outcome.keptShown
          ? LOGIN_MESSAGES.addedShown
          : !sameChannel
            ? LOGIN_MESSAGES.otherChannel
            : sessionSaved
              ? LOGIN_MESSAGES.done
              : LOGIN_MESSAGES.doneNoSession,
        {
          sameChannel,
          sessionSaved,
          ...(channelId === null ? { channelId: outcome.identity.channelId } : {}),
          ...(outcome.keptShown ? { addedChannelId: outcome.identity.channelId } : {}),
        },
      );
    } catch (e) {
      update(loginId, "failed", failureMessage(e));
    }
  }

  return {
    available: true,

    get activeLoginId() {
      return active?.loginId ?? null;
    },

    async startLogin(start) {
      if (active)
        throw new LoginError("busy", "a sign-in is already in progress; wait for it to finish", {
          loginId: active.loginId,
        });
      if (!termsAccepted(options.home)) throw new LoginError("terms_not_accepted", termsMessage(options.home));
      let channelId: string | null = null;
      let profile: string;
      if ("new" in start) {
        try {
          profile = newProfileName(db, options.home, options.profile ?? "main");
        } catch (e) {
          if (!(e instanceof ProfileError)) throw e;
          throw new LoginError("no_profile", "no profile name is free for a new channel: sign in with plaudo-yt login");
        }
      } else {
        const channel = getChannel(db, start.channel);
        if (!channel?.profile)
          throw new LoginError("no_profile", "this channel has no stored profile: sign in with plaudo-yt login");
        channelId = channel.id;
        profile = channel.profile;
      }
      if (lock.holder(profile) === "capture") {
        const runId = options.activeCaptureRun?.() ?? null;
        throw new LoginError(
          "capture_running",
          "a capture is running on this channel's profile; wait for it to finish",
          runId === null ? {} : { runId },
        );
      }
      const release = lock.take(profile, "login");
      if (!release) throw new LoginError("busy", "this channel's profile is in use; wait for it to be free");
      const loginId = randomBytes(8).toString("hex");
      const controller = new AbortController();
      setStatus({
        loginId,
        channelId,
        ...(channelId === null ? { newChannel: true } : {}),
        state: "opening",
        message: LOGIN_MESSAGES.opening,
        startedAt: stamp(),
        finishedAt: null,
      });
      const done = execute(loginId, channelId, profile, controller).finally(() => {
        release();
        if (active?.loginId === loginId) active = null;
      });
      active = { loginId, done, controller };
      return { loginId };
    },

    async status(loginId) {
      return statuses.get(loginId) ?? null;
    },

    async cancel(loginId) {
      if (!statuses.has(loginId)) return false;
      if (active?.loginId === loginId) active.controller.abort();
      return true;
    },

    async choose(loginId, answer) {
      const status = statuses.get(loginId);
      if (!status) return null;
      const p = pending;
      if (!p || p.loginId !== loginId || p.reply || status.state !== "choose_channel")
        throw new LoginError("not_choosing", "this sign-in is not waiting for a channel to be picked");
      if ("channelId" in answer) {
        if (!p.choice.channels?.some((c) => c.pickable && c.channelId === answer.channelId))
          throw new LoginError("not_listed", "pick one of the channels this sign-in offers");
        p.reply = { pick: answer.channelId };
        update(loginId, "waiting", LOGIN_MESSAGES.openingPick);
      } else if (answer.action === "try_again") {
        if (!p.choice.canTryAgain) throw new LoginError("not_offered", "this sign-in does not offer Try again now");
        p.reply = { tryAgain: true };
        update(loginId, "waiting", LOGIN_MESSAGES.tryingAgain);
      } else {
        if (!p.choice.canAddShown)
          throw new LoginError("not_offered", "this sign-in does not offer adding the channel Studio shows");
        p.reply = { keepShown: true };
        update(loginId, "saving", LOGIN_MESSAGES.saving);
      }
      p.wake.abort();
      return statuses.get(loginId) ?? null;
    },

    async idle() {
      await active?.done;
    },

    async close() {
      if (!active) return;
      active.controller.abort();
      await active.done;
    },
  };
}
