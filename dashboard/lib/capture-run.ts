import { formatNumber } from "./format.ts";

/**
 * The one capture and the one sign-in this server runs at a time, as stores the whole page shares: the top bar's
 * capture dialog, every "not captured yet" state and the Settings menu show the same run. No React and no DOM here;
 * the fetches and the timer are passed in, so the root test suite can drive the stores with fakes.
 */

/** What one "capture it" asks for: the channel with a preset, or named videos of the channel. */
export interface CaptureTarget {
  channelId: string;
  /** Alias or id, as the command names the channel. */
  channelKey: string;
  preset?: string;
  videoId?: string;
  /** Several videos, for one capture of them all (the Retention list's videos never captured). */
  videoIds?: string[];
  /** Which part of the page asked, so only that part announces the run; never sent to the server. */
  origin?: string;
}

/** The terminal command that captures the same thing, for scripts and servers without the button. */
export function captureCommand(t: CaptureTarget): string {
  const videos = targetVideos(t);
  if (videos.length) return `plaudo-yt capture --video ${videos.join(",")}`;
  return `plaudo-yt capture --channel ${t.channelKey}${t.preset ? ` --preset ${t.preset}` : ""}`;
}

/** The body of `POST /api/captures` for the target; the server's default preset is `quick`, as the CLI's. */
export function captureBody(t: CaptureTarget): { channel: string; preset?: string; videos?: string[] } {
  return {
    channel: t.channelId,
    ...(t.preset ? { preset: t.preset } : {}),
    ...(targetVideos(t).length ? { videos: targetVideos(t) } : {}),
  };
}

const targetVideos = (t: CaptureTarget): string[] => t.videoIds ?? (t.videoId ? [t.videoId] : []);

export interface RunDeps {
  /** Always a fresh fetch, never the page's cache; `headers` carries a one-time nonce. */
  getJson<T>(path: string, headers?: Record<string, string>): Promise<T>;
  postJson<T>(path: string, body: unknown, headers?: Record<string, string>): Promise<T>;
  /** Drops the page's cached answers so every view fetches again. */
  invalidate(): void;
  later(fn: () => void, ms: number): void;
}

/** An answer the server refused, with its status and `error` code (`ApiError` in the page). */
interface Refusal {
  status?: number;
  code?: string | null;
  body?: Record<string, unknown> | null;
  message?: string;
}

const refusal = (e: unknown): Refusal => (e && typeof e === "object" ? (e as Refusal) : {});

type Listener = () => void;

function emitter<T>(initial: T) {
  let value = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => value,
    set: (next: T) => {
      value = next;
      for (const l of listeners) l();
    },
    subscribe: (l: Listener) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

export const TERMINAL_RUN_STATES = new Set(["done", "partial", "failed", "cancelled", "needs_login"]);

export interface CaptureRun {
  phase: "idle" | "starting" | "running" | "ended";
  runId: number | null;
  /** The channel being captured, once known. */
  channelId: string | null;
  /** What this page asked for; null for a run it only follows. */
  target: CaptureTarget | null;
  state: string | null;
  progress: { done: number; total: number } | null;
  /** The server's short line about what the run does now, such as "opening YouTube Studio". */
  note: string | null;
  message: string | null;
  /**
   * `busy`: another capture or a sign-in held the server (a capture is then followed); `unavailable`: this server does
   * not start captures from the dashboard; `failed`: the start was refused for another reason.
   */
  problem: "busy" | "unavailable" | "failed" | null;
}

export const IDLE_RUN: CaptureRun = {
  phase: "idle",
  runId: null,
  channelId: null,
  target: null,
  state: null,
  progress: null,
  note: null,
  message: null,
  problem: null,
};

export const isRunBusy = (r: CaptureRun) => r.phase === "starting" || r.phase === "running";

interface CaptureStatusAnswer {
  live: { state: string; progress?: { done: number; total: number }; message?: string } | null;
  run: { status: string; error: string | null; channelId?: string } | null;
}

const CAPTURE_POLL_MS = 3000;
/** Failed status polls in a row that are retried before the page gives up on a run. */
const POLL_RETRIES = 1;

export interface CaptureRuns {
  get(): CaptureRun;
  subscribe(listener: Listener): () => void;
  /** Starts the capture with a one-time nonce; does nothing while a run is starting or running. */
  start(target: CaptureTarget): Promise<void>;
  /**
   * Follows a run the page did not start (a `plaudo-yt capture` in a terminal, an automatic capture), as it follows its
   * own: nothing happens while the page starts or follows a run, or when that run is the one that just ended here.
   */
  adopt(runId: number, channelId: string): void;
  /** Forgets a run that has ended (once its cause is fixed, such as the notice accepted), so the page offers it again. */
  clear(): void;
}

export function createCaptureRuns(deps: RunDeps): CaptureRuns {
  const store = emitter<CaptureRun>(IDLE_RUN);
  let generation = 0;

  const poll = (gen: number, runId: number, failures: number) => {
    deps.getJson<CaptureStatusAnswer>(`/api/captures/${runId}`).then(
      (r) => {
        if (gen !== generation) return;
        const prev = store.get();
        const state = r.live?.state ?? r.run?.status ?? "unknown";
        const ended = TERMINAL_RUN_STATES.has(state);
        store.set({
          ...prev,
          phase: ended ? "ended" : "running",
          runId,
          channelId: prev.channelId ?? r.run?.channelId ?? null,
          state,
          progress: r.live?.progress ?? prev.progress,
          note: ended ? null : (r.live?.message ?? null),
          message: ended ? (r.live?.message ?? r.run?.error ?? null) : prev.message,
        });
        if (ended) deps.invalidate();
        else deps.later(() => poll(gen, runId, 0), CAPTURE_POLL_MS);
      },
      () => {
        if (gen !== generation) return;
        if (failures < POLL_RETRIES) {
          deps.later(() => poll(gen, runId, failures + 1), CAPTURE_POLL_MS);
          return;
        }
        store.set({
          ...store.get(),
          phase: "ended",
          state: "unknown",
          note: null,
          message: "The run started, but its status is unavailable. Check History in a minute.",
        });
        deps.invalidate();
      },
    );
  };

  const follow = (gen: number, runId: number, base: Partial<CaptureRun>) => {
    store.set({ ...IDLE_RUN, ...base, phase: "running", runId, state: "running" });
    poll(gen, runId, 0);
  };

  return {
    get: store.get,
    subscribe: store.subscribe,
    adopt(runId, channelId) {
      const cur = store.get();
      if (isRunBusy(cur) || cur.runId === runId) return;
      follow(++generation, runId, { channelId });
    },
    clear() {
      if (store.get().phase !== "ended") return;
      generation++;
      store.set(IDLE_RUN);
    },
    async start(target) {
      if (isRunBusy(store.get())) return;
      const gen = ++generation;
      store.set({ ...IDLE_RUN, phase: "starting", channelId: target.channelId, target });
      try {
        const { nonce } = await deps.postJson<{ nonce: string }>("/api/capture/nonce", {});
        const { runId } = await deps.postJson<{ runId: number }>("/api/captures", captureBody(target), {
          "X-Capture-Nonce": nonce,
        });
        if (gen !== generation) return;
        follow(gen, runId, { channelId: target.channelId, target });
      } catch (e) {
        if (gen !== generation) return;
        const r = refusal(e);
        const busyRun = r.status === 409 && typeof r.body?.runId === "number" ? r.body.runId : null;
        if (busyRun !== null) {
          follow(gen, busyRun, {
            target,
            problem: "busy",
            message: "A capture was already running, so this page follows it.",
          });
          return;
        }
        store.set({
          ...IDLE_RUN,
          phase: "ended",
          channelId: target.channelId,
          target,
          state: "not_started",
          problem: r.status === 409 ? "busy" : r.status === 503 ? "unavailable" : "failed",
          message: r.message ?? "unknown error",
        });
      }
    },
  };
}

/** One line for the `aria-live` region: starting, running with counts and the server's note, or how it ended. */
export function progressText(run: CaptureRun, statusText: (s: string) => string): string {
  if (run.phase === "starting") return "Starting the capture...";
  if (run.phase === "running") {
    const p = run.progress;
    const counts = p ? `: ${formatNumber(p.done)} of ${formatNumber(p.total)} tasks` : "";
    const note = run.note ? `, ${run.note}` : "";
    const lead = run.problem === "busy" && run.message ? `${run.message} ` : "";
    return `${lead}Run ${run.runId} is running${counts}${note}.`;
  }
  if (run.phase === "ended") {
    if (run.state === "not_started") return `The capture did not start: ${run.message ?? "unknown error"}.`;
    if (run.state === "needs_login")
      return `Run ${run.runId} ended: ${statusText("needs_login")}. YouTube Studio answered as signed out.`;
    const tail = run.message && run.problem !== "busy" ? ` ${run.message}` : "";
    return `Run ${run.runId} ended: ${statusText(run.state ?? "unknown")}.${tail}`;
  }
  return "";
}

/** True when the run ended because Studio wants a sign-in (also when the profile has no saved session). */
export const runNeedsSignIn = (run: CaptureRun) => run.phase === "ended" && run.state === "needs_login";

export type LoginState =
  | "opening"
  | "waiting"
  | "choose_channel"
  | "saving"
  | "done"
  | "failed"
  | "cancelled"
  | "timed_out";

/** One channel of the signed-in Google account, as the server lists it while the sign-in waits for a choice. */
export interface LoginChoiceChannel {
  channelId: string;
  title: string | null;
  handle: string | null;
  /** Studio shows it in the window now. */
  shown: boolean;
  /** The stored channel the sign-in was started for. */
  requested: boolean;
  /** Already stored in this data folder. */
  added: boolean;
  /** The server accepts it as the answer. */
  pickable: boolean;
}

/** What the sign-in in `choose_channel` offers; `channels` is null when Studio's list could not be read. */
export interface LoginChoice {
  reason: "several_channels" | "other_channel" | "not_switched";
  channels: LoginChoiceChannel[] | null;
  shown: { channelId: string; title: string | null };
  canTryAgain: boolean;
  canAddShown: boolean;
}

/** The channel preselected in the list: the one the sign-in was for, else the only one that can be picked. */
export function defaultPick(channels: LoginChoiceChannel[]): string | null {
  const pickable = channels.filter((c) => c.pickable);
  return (pickable.find((c) => c.requested) ?? (pickable.length === 1 ? pickable[0] : undefined))?.channelId ?? null;
}

/** The short notes under a channel's name: whether Studio shows it, and why it cannot be picked. */
export function channelNotes(c: LoginChoiceChannel, isNew: boolean): string[] {
  return [
    ...(c.shown ? ["Shown in Studio now"] : []),
    ...(c.added && isNew ? ["Already added: use its own Sign in button"] : []),
  ];
}

export type LoginAnswer = { channelId: string } | { action: "try_again" | "add_shown" };

export interface LoginStatusAnswer {
  loginId: string;
  /** Null for a sign-in that adds a channel, until Studio shows one. */
  channelId: string | null;
  state: LoginState;
  message: string;
  sameChannel?: boolean;
  sessionSaved?: boolean;
  newChannel?: boolean;
  /** Present only in `choose_channel`. */
  choice?: LoginChoice;
  /** When `done` after "add the channel Studio shows": that channel. */
  addedChannelId?: string;
}

/** The `origin` of the capture that follows a channel added from the page. */
export const ADD_CHANNEL_ORIGIN = "add-channel";

/**
 * The preset of a channel's first capture: the one that follows adding it, and the one that starts after a sign-in
 * while the channel has no finished capture yet (as `plaudo-yt login` starts one).
 */
export const FIRST_CAPTURE_PRESET = "full";

const FINISHED_RUN_STATES = new Set(["done", "partial"]);

export interface LoginRun {
  phase: "idle" | "starting" | "active" | "ended";
  loginId: string | null;
  /** The channel signing in; for one being added, null until Studio shows it. */
  channelId: string | null;
  /** A sign-in that adds a channel (`startNew`). */
  isNew: boolean;
  /** For an added channel: the preset of the capture that starts once it is signed in. */
  captureAfter: string | null;
  state: LoginState | null;
  /** The server's fixed sentence for the state, or why the sign-in did not start. */
  message: string | null;
  /** The server cannot sign in from the page for this channel (turned off, notice not accepted, no profile): show the command. */
  fallback: boolean;
  /** The capture to start again once the sign-in is done. */
  retry: CaptureTarget | null;
  /** A cancel was asked for and is on its way. */
  cancelling: boolean;
  /** In `choose_channel`: the channels and actions the server offers. */
  choice: LoginChoice | null;
  /** An answer to the choice is on its way. */
  choosing: boolean;
}

export const IDLE_LOGIN: LoginRun = {
  phase: "idle",
  loginId: null,
  channelId: null,
  isNew: false,
  captureAfter: null,
  state: null,
  message: null,
  fallback: false,
  retry: null,
  cancelling: false,
  choice: null,
  choosing: false,
};

/** True while the sign-in waits for the user to pick a channel and the server sent what to pick from. */
export const isChoosing = (login: LoginRun) =>
  login.phase === "active" && login.state === "choose_channel" && login.choice !== null;

export const isLoginBusy = (l: LoginRun) => l.phase === "starting" || l.phase === "active";

const LOGIN_POLL_MS = 2000;
const LOGIN_TERMINAL = new Set<LoginState>(["done", "failed", "cancelled", "timed_out"]);
const FALLBACK_CODES = new Set(["login_unavailable", "terms_not_accepted", "no_profile"]);

export const LOGIN_CAPTURE_RUNNING = "A capture is running on this channel's profile. Sign in once it has ended.";

export interface LoginRuns {
  get(): LoginRun;
  subscribe(listener: Listener): () => void;
  /** Starts `plaudo-yt login` for the channel's profile; with `retry`, that capture starts again once it is done. */
  start(channelId: string, retry?: CaptureTarget | null): Promise<void>;
  /**
   * Signs a channel in that is not stored yet, on a profile of its own; with `capture`, a capture of that preset starts
   * once Studio has shown the channel.
   */
  startNew(options?: { capture?: string }): Promise<void>;
  cancel(): Promise<void>;
  /** Answers the sign-in that waits in `choose_channel`: a listed channel, Try again, or keep the channel Studio shows. */
  choose(answer: LoginAnswer): Promise<void>;
}

export function createLoginRuns(deps: RunDeps, captures: Pick<CaptureRuns, "start">): LoginRuns {
  const store = emitter<LoginRun>(IDLE_LOGIN);
  let generation = 0;

  const poll = (gen: number, loginId: string, failures: number) => {
    deps.getJson<LoginStatusAnswer>(`/api/logins/${loginId}`).then(
      (s) => {
        if (gen !== generation) return;
        const prev = store.get();
        const ended = LOGIN_TERMINAL.has(s.state);
        store.set({
          ...prev,
          phase: ended ? "ended" : "active",
          loginId,
          channelId: s.channelId ?? prev.channelId,
          isNew: s.newChannel === true,
          state: s.state,
          message: s.message,
          choice: s.state === "choose_channel" ? (s.choice ?? null) : null,
          cancelling: ended ? false : prev.cancelling,
          retry: ended ? null : prev.retry,
          captureAfter: ended ? null : prev.captureAfter,
        });
        if (!ended) {
          deps.later(() => poll(gen, loginId, 0), LOGIN_POLL_MS);
          return;
        }
        if (s.state !== "done") return;
        deps.invalidate();
        const retry = prev.retry;
        if (retry && s.sameChannel !== false && s.channelId === retry.channelId) void restart(retry);
        if (s.newChannel && prev.captureAfter && s.channelId)
          void captures.start({
            channelId: s.channelId,
            channelKey: s.channelId,
            preset: prev.captureAfter,
            origin: ADD_CHANNEL_ORIGIN,
          });
      },
      () => {
        if (gen !== generation) return;
        if (failures < POLL_RETRIES) {
          deps.later(() => poll(gen, loginId, failures + 1), LOGIN_POLL_MS);
          return;
        }
        store.set({
          ...store.get(),
          phase: "ended",
          state: "failed",
          message: "The sign-in started, but its status is unavailable.",
          retry: null,
          cancelling: false,
        });
      },
    );
  };

  /**
   * Starts the capture that needed the sign-in again; for a channel with no finished capture yet, a capture of the
   * whole channel with FIRST_CAPTURE_PRESET instead. When the runs cannot be read, the capture asked for.
   */
  const restart = async (retry: CaptureTarget) => {
    let first = false;
    try {
      const { runs } = await deps.getJson<{ runs: { status: string }[] }>(
        `/api/runs?channel=${encodeURIComponent(retry.channelId)}&limit=500`,
      );
      first = !runs.some((r) => FINISHED_RUN_STATES.has(r.status));
    } catch {
      first = false;
    }
    await captures.start(
      first
        ? {
            channelId: retry.channelId,
            channelKey: retry.channelKey,
            preset: FIRST_CAPTURE_PRESET,
            ...(retry.origin ? { origin: retry.origin } : {}),
          }
        : retry,
    );
  };

  const begin = async (body: { channel: string } | { new: true }, first: LoginRun) => {
    if (isLoginBusy(store.get())) return;
    const gen = ++generation;
    store.set(first);
    try {
      const { nonce } = await deps.postJson<{ nonce: string }>("/api/capture/nonce", {});
      const { loginId } = await deps.postJson<{ loginId: string }>("/api/logins", body, { "X-Capture-Nonce": nonce });
      if (gen !== generation) return;
      store.set({ ...store.get(), phase: "active", loginId, state: "opening" });
      poll(gen, loginId, 0);
    } catch (e) {
      if (gen !== generation) return;
      const r = refusal(e);
      const other = r.code === "busy" && typeof r.body?.loginId === "string" ? r.body.loginId : null;
      if (other) {
        store.set({ ...store.get(), phase: "active", loginId: other, retry: null, captureAfter: null });
        poll(gen, other, 0);
        return;
      }
      store.set({
        ...IDLE_LOGIN,
        phase: "ended",
        channelId: first.channelId,
        isNew: first.isNew,
        state: "failed",
        fallback: r.status === 503 || FALLBACK_CODES.has(r.code ?? ""),
        message: r.code === "capture_running" ? LOGIN_CAPTURE_RUNNING : (r.message ?? "unknown error"),
      });
    }
  };

  return {
    get: store.get,
    subscribe: store.subscribe,
    async start(channelId, retry = null) {
      await begin({ channel: channelId }, { ...IDLE_LOGIN, phase: "starting", channelId, retry });
    },
    async startNew(options = {}) {
      await begin(
        { new: true },
        { ...IDLE_LOGIN, phase: "starting", isNew: true, captureAfter: options.capture ?? null },
      );
    },
    async cancel() {
      const cur = store.get();
      if (cur.phase !== "active" || !cur.loginId || cur.cancelling) return;
      store.set({ ...cur, cancelling: true });
      try {
        const { nonce } = await deps.postJson<{ nonce: string }>("/api/capture/nonce", {});
        await deps.postJson(`/api/logins/${cur.loginId}/cancel`, {}, { "X-Capture-Nonce": nonce });
      } catch (e) {
        const now = store.get();
        if (now.loginId === cur.loginId)
          store.set({ ...now, cancelling: false, message: `The cancel did not go through: ${refusal(e).message}.` });
      }
    },
    async choose(answer) {
      const cur = store.get();
      if (cur.phase !== "active" || !cur.loginId || cur.choosing || cur.state !== "choose_channel") return;
      store.set({ ...cur, choosing: true });
      try {
        const { nonce } = await deps.postJson<{ nonce: string }>("/api/capture/nonce", {});
        const s = await deps.postJson<LoginStatusAnswer>(`/api/logins/${cur.loginId}/choose`, answer, {
          "X-Capture-Nonce": nonce,
        });
        const now = store.get();
        if (now.loginId === cur.loginId && now.phase === "active")
          store.set({
            ...now,
            choosing: false,
            state: s.state,
            message: s.message,
            choice: s.state === "choose_channel" ? (s.choice ?? null) : null,
          });
      } catch (e) {
        const now = store.get();
        if (now.loginId === cur.loginId)
          store.set({ ...now, choosing: false, message: `The choice did not go through: ${refusal(e).message}.` });
      }
    },
  };
}
