import { createInterface, type Interface } from "node:readline/promises";
import { ChromeNotFoundError } from "../../core/browser/chrome.ts";
import { BrowserStartError } from "../../core/browser/launch.ts";
import { ProfileError } from "../../core/browser/profile.ts";
import { termsAccepted, termsMessage } from "../../core/browser/terms.ts";
import {
  type ChannelQuestion,
  type ChannelReply,
  type LoginOutcome,
  LoginStoreError,
  runLogin,
} from "../../service/login-service.ts";
import type { Db } from "../../storage/db.ts";
import { getChannel } from "../../storage/queries.ts";
import { getRun } from "../../storage/views.ts";
import { CliError, type CommandContext, ExitCode, wrapDbErrors } from "../context.ts";
import { defineCommand } from "../registry.ts";

export function browserError(e: unknown): CliError | null {
  if (e instanceof ChromeNotFoundError || e instanceof BrowserStartError)
    return new CliError(e.message, ExitCode.chrome);
  if (e instanceof ProfileError) return new CliError(e.message, ExitCode.chrome);
  return null;
}

/** Reads answers line by line from a terminal; null once the input ends, the signal aborts or the time is up. */
function terminalLines(input: NodeJS.ReadableStream, signal: AbortSignal, timeoutMs: number) {
  let rl: Interface | null = null;
  let lines: AsyncIterator<string> | null = null;
  return {
    async next(): Promise<string | "timeout" | null> {
      rl ??= createInterface({ input, terminal: false, crlfDelay: Number.POSITIVE_INFINITY });
      lines ??= rl[Symbol.asyncIterator]();
      let timer: NodeJS.Timeout | undefined;
      let onAbort = () => {};
      const stop = new Promise<"timeout" | null>((resolve) => {
        timer = setTimeout(() => resolve("timeout"), timeoutMs);
        timer.unref?.();
        onAbort = () => resolve(null);
        if (signal.aborted) resolve(null);
        else signal.addEventListener("abort", onAbort, { once: true });
      });
      try {
        return await Promise.race([lines.next().then((r) => (r.done ? null : r.value.trim())), stop]);
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
      }
    },
    close() {
      rl?.close();
    },
  };
}

function channelLine(c: { channelId: string; title: string | null; handle: string | null }, shown: string): string {
  const name = `${c.title ?? "(no name)"}${c.handle ? ` (${c.handle})` : ""} [${c.channelId}]`;
  return c.channelId === shown ? `${name}, shown in Studio now` : name;
}

/**
 * Asks in the terminal which of the account's channels to sign in: Enter keeps the one Studio shows, a number opens
 * that channel in the tool's tab. After a pick Studio did not follow, Enter looks at the window again.
 */
function terminalChooser(
  lines: ReturnType<typeof terminalLines>,
  print: (text: string) => void,
  onEnd: () => void,
): (q: ChannelQuestion) => Promise<ChannelReply> {
  return async (q) => {
    const list = q.channels ?? [];
    if (q.reason === "not_switched") {
      const picked = list.find((c) => c.channelId === q.target);
      print(
        `Studio still shows another channel after opening ${picked?.title ?? q.target}. Switch channels in the Chrome window, then press Enter to look again, or type another number:`,
      );
    } else {
      print(`This Google account manages ${list.length} channels:`);
      list.forEach((c, i) => {
        print(`  ${i + 1}. ${channelLine(c, q.shown.channelId)}`);
      });
      print("Type the number of the channel to sign in, or press Enter to keep the one Studio shows:");
    }
    for (;;) {
      const answer = await lines.next();
      if (answer === null) {
        onEnd();
        return { stop: "cancel" };
      }
      if (answer === "timeout") return { stop: "timeout" };
      if (answer === "") return q.reason === "not_switched" ? { tryAgain: true } : { keepShown: true };
      const n = Number(answer);
      const c = Number.isInteger(n) ? list[n - 1] : undefined;
      if (c) return { pick: c.channelId };
      print(`Type a number from 1 to ${list.length}, or press Enter.`);
    }
  };
}

/** What `login --json` reports about the capture after the sign-in. */
interface LoginCapture {
  runId: number | null;
  status: string;
  requests: number;
  error?: string;
}

/**
 * The full capture that follows a sign-in, in this process and over the session just saved. Whatever happens to it is
 * printed and returned, never thrown, so the sign-in's own result stands.
 */
async function captureAfterLogin(
  ctx: CommandContext,
  db: Db,
  profile: string,
  id: { channelId: string; channelTitle: string | null },
): Promise<LoginCapture> {
  const { captureChannel, presetRequest } = await import("./capture.ts");
  ctx.out.error(`Starting a full capture of ${id.channelTitle ?? id.channelId}. Ctrl+C stops it; the sign-in is kept.`);
  try {
    const o = await captureChannel(ctx, {
      db,
      request: presetRequest("full"),
      channelId: id.channelId,
      profile,
      mode: null,
    });
    if (o.result) return { runId: o.result.runId, status: o.result.status, requests: o.result.requests };
    let stored: { status: string; requests: number } | null = null;
    try {
      stored = o.runId !== null ? getRun(db, o.runId) : null;
    } catch {
      stored = null;
    }
    return {
      runId: o.runId,
      status: stored?.status ?? "failed",
      requests: stored?.requests ?? 0,
      ...(o.error ? { error: o.error } : {}),
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    ctx.out.error(`capture failed: ${message}`);
    return { runId: null, status: "not_started", requests: 0, error: message };
  }
}

export default defineCommand({
  name: "login",
  summary: "Open the profile's Chrome window on Studio and wait until you have signed in",
  usage:
    "login [--profile <name>] [--alias <name>] [--channel <alias|id>] [--timeout <minutes>] [--keep-open] [--no-session] [--no-capture] [--cdp <url>]",
  description: [
    "Sign in by hand in the window that opens; the tool types nothing. It waits until Studio shows a channel, then records",
    "it with its picture (downloaded once, kept in the database for the dashboard), and saves the session (the Google",
    "cookies for Studio and the sign-in host, owner-only) to",
    "<home>/profiles/<name>/session.json, so captures can run over plain HTTP without a browser. `plaudo-yt logout`",
    "deletes that file. Ctrl+C stops waiting. The dashboard's Sign in button (`plaudo-yt serve`) runs the same steps",
    "for a channel stored with its profile.",
    "",
    "--channel names a stored channel: once you are signed in, the tool's own tab opens that channel's Studio page (it",
    "only navigates, it clicks nothing), so the session is saved for it; without --profile it uses the channel's profile.",
    "",
    "Without --channel, in a terminal, when the Google account manages several channels, the tool lists them (read with",
    "the request Studio's own channel switcher sends) and asks which one to sign in; Enter keeps the one Studio shows.",
    "When the input is not a terminal it keeps the one Studio shows.",
    "",
    "Once the session is saved for the channel, a full capture of it starts in the same process, as",
    "`plaudo-yt capture --preset full` would run it, with its progress and summary below. Ctrl+C stops the capture and",
    "keeps the sign-in; `plaudo-yt capture --resume` continues it. A capture that fails or stops early is reported but",
    "never fails the sign-in. --no-capture skips it, and none starts when the session was not saved.",
  ].join("\n"),
  options: {
    timeout: { type: "string", value: "<minutes>", description: "How long to wait for the sign-in (default 10)" },
    "keep-open": { type: "boolean", description: "Leave the Chrome window open afterwards" },
    "no-session": {
      type: "boolean",
      description: "Do not save the session file (captures then need --mode browser explicitly)",
    },
    "no-capture": { type: "boolean", description: "Do not start the full capture after the sign-in" },
    channel: {
      type: "string",
      value: "<alias|id>",
      description: "Open this stored channel in Studio after the sign-in, and save the session for it",
    },
    alias: { type: "string", value: "<name>", description: "Short name for the channel in other commands" },
    chrome: { type: "string", value: "<path>", description: "Google Chrome binary" },
    cdp: {
      type: "string",
      value: "<url>",
      description: "Use this already running Chrome instead of the profile's own",
    },
  },
  async run(ctx) {
    if (!termsAccepted(ctx.home)) throw new CliError(termsMessage(ctx.home));
    const minutes = Number(ctx.options.timeout ?? 10);
    if (!(minutes > 0)) throw new CliError("--timeout takes a number of minutes");
    const db = ctx.openDb();
    const named = ctx.options.channel as string | undefined;
    const wanted = named ? wrapDbErrors(() => getChannel(db, named)) : null;
    if (named && !wanted)
      throw new CliError(
        `unknown channel: ${named} (sign in without --channel first, then switch to it in Studio)`,
        ExitCode.usage,
      );
    const profile = ctx.profileSet ? ctx.profile : (wanted?.profile ?? ctx.profile);
    const stop = new AbortController();
    const onSigint = () => stop.abort();
    const interactive = !wanted && (ctx.stdin as { isTTY?: boolean }).isTTY === true;
    const lines = interactive ? terminalLines(ctx.stdin, stop.signal, minutes * 60_000) : null;
    let outcome: LoginOutcome;
    try {
      outcome = await runLogin({
        db,
        home: ctx.home,
        profile,
        channelId: wanted?.id ?? null,
        alias: (ctx.options.alias as string | undefined) ?? null,
        cdpUrl: (ctx.options.cdp as string | undefined) ?? null,
        chromePath: (ctx.options.chrome as string | undefined) ?? null,
        env: ctx.env,
        ...(ctx.fetch ? { fetch: ctx.fetch } : {}),
        ...(ctx.attach ? { attach: ctx.attach } : {}),
        timeoutMs: minutes * 60_000,
        keepOpen: ctx.options["keep-open"] === true,
        saveSession: ctx.options["no-session"] !== true,
        signal: stop.signal,
        onPhase: (phase) => {
          if (phase !== "waiting") return;
          process.once("SIGINT", onSigint);
          ctx.out.error(
            "Opening YouTube Studio. Sign in in the Chrome window; this waits until Studio shows your channel.",
          );
        },
        onDebug: (text) => ctx.out.debug(text),
        ...(lines
          ? {
              chooseChannel: terminalChooser(
                lines,
                (text) => ctx.out.error(text),
                () => stop.abort(),
              ),
            }
          : {}),
      });
    } catch (e) {
      if (e instanceof LoginStoreError) throw new CliError(`database error: ${e.message}`, ExitCode.database);
      throw browserError(e) ?? e;
    } finally {
      process.removeListener("SIGINT", onSigint);
      lines?.close();
    }
    const { identity, cancelled, sessionFile, sessionError, avatar, choiceTimedOut } = outcome;
    if (avatar) ctx.out.debug(`avatar: ${avatar.status}${avatar.status === "failed" ? ` (${avatar.reason})` : ""}`);
    if (!identity) {
      ctx.out.json({ ok: false, signedIn: false, cancelled });
      throw new CliError(
        cancelled
          ? "stopped before Studio showed a signed-in channel"
          : choiceTimedOut
            ? "timed out waiting for a channel to be picked"
            : "timed out waiting for the sign-in",
        ExitCode.signedOut,
      );
    }
    const id = identity;
    const sameChannel = !wanted || wanted.id === id.channelId;
    ctx.out.line(`signed in: ${id.channelTitle ?? "(channel name not shown)"} [${id.channelId}]`);
    if (sessionFile)
      ctx.out.line(`session saved to ${sessionFile}; remove it with: plaudo-yt logout --profile ${profile}`);
    else if (sessionError)
      ctx.out.error(
        `session not saved: ${sessionError}; captures need it: run login again (or capture with --mode browser)`,
      );
    if (!sameChannel)
      ctx.out.error(
        "Studio shows another channel than --channel; switch channels in the Chrome window, then sign in again",
      );
    const willCapture = sessionFile !== null && sameChannel && ctx.options["no-capture"] !== true;
    ctx.out.line(willCapture ? `profile ${profile}` : `profile ${profile}; next: plaudo-yt capture --preset full`);
    const capture = willCapture ? await captureAfterLogin(ctx, db, profile, id) : null;
    ctx.out.json({
      ok: sameChannel,
      signedIn: true,
      channelId: id.channelId,
      title: id.channelTitle,
      profile,
      ...(wanted ? { requestedChannel: wanted.id, sameChannel } : {}),
      session: sessionFile ? { saved: true, file: sessionFile } : { saved: false, error: sessionError },
      avatar: avatar?.status ?? null,
      capture,
    });
    return sameChannel ? ExitCode.ok : ExitCode.signedOut;
  },
});
