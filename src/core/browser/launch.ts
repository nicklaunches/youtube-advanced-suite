import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { readlinkSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { chromeVersion, versionFromBrowserField } from "./chrome.ts";
import {
  type BrowserState,
  clearBrowserState,
  ensureProfileDirs,
  ProfileError,
  type ProfilePaths,
  readBrowserState,
  writeBrowserState,
} from "./profile.ts";

export class BrowserStartError extends Error {
  override name = "BrowserStartError";
}

/**
 * Flags for a normally started Chrome with its own profile. The throttling flags keep a window that sits behind
 * others working; no automation flag is passed, so Google sign-in sees an ordinary browser.
 */
export const CHROME_FLAGS: readonly string[] = [
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-background-timer-throttling",
  "--hide-crash-restore-bubble",
];

/** A free TCP port on the loopback interface. */
export async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => (port ? resolve(port) : reject(new Error("no free port"))));
    });
  });
}

export interface CdpVersion {
  Browser?: string;
  webSocketDebuggerUrl?: string;
}

/** The `/json/version` answer of a debugging endpoint, or null when nothing answers. */
export async function cdpVersion(cdpUrl: string, timeoutMs = 2000): Promise<CdpVersion | null> {
  try {
    const res = await fetch(new URL("/json/version", cdpUrl), { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return (await res.json()) as CdpVersion;
  } catch {
    return null;
  }
}

export const cdpUrlOf = (port: number) => `http://127.0.0.1:${port}`;

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The command line of a process, or null when it cannot be read (Windows, or the process is gone). */
export function processCommandLine(pid: number): string | null {
  if (process.platform === "win32") return null;
  try {
    return (
      execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8", timeout: 5000 }).trim() || null
    );
  } catch {
    return null;
  }
}

/** True when the process is a Chrome started with this user data directory (or when that cannot be checked). */
function ownsProfile(pid: number, userDataDir: string): boolean {
  const cmd = processCommandLine(pid);
  return cmd === null || cmd.includes(`--user-data-dir=${userDataDir}`);
}

/** Chrome marks a profile in use with a `SingletonLock` link to "<host>-<pid>". The pid, when that process lives. */
export function profileLockPid(userDataDir: string): number | null {
  try {
    const pid = Number(/-(\d+)$/.exec(readlinkSync(join(userDataDir, "SingletonLock")))?.[1]);
    return Number.isInteger(pid) && pid > 0 && isProcessAlive(pid) ? pid : null;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface LaunchOptions {
  chromePath: string;
  paths: ProfilePaths;
  /** First page to show. Default about:blank, so a page exists to attach to. */
  url?: string;
  port?: number;
  startTimeoutMs?: number;
  spawnFn?: typeof spawn;
}

/** Starts Chrome as a normal application with the profile's own data directory and a loopback debugging port. */
export async function launchChrome(options: LaunchOptions): Promise<BrowserState> {
  const { paths, chromePath } = options;
  ensureProfileDirs(paths);
  const lockedBy = profileLockPid(paths.userDataDir);
  if (lockedBy) throw new ProfileError(`profile ${paths.name} is already open in another Chrome (pid ${lockedBy})`);
  const port = options.port ?? (await freePort());
  const args = [
    `--user-data-dir=${paths.userDataDir}`,
    `--remote-debugging-port=${port}`,
    ...CHROME_FLAGS,
    options.url ?? "about:blank",
  ];
  let child: ChildProcess;
  try {
    child = (options.spawnFn ?? spawn)(chromePath, args, { detached: true, stdio: "ignore" });
  } catch (e) {
    throw new BrowserStartError(`could not start Chrome: ${e instanceof Error ? e.message : String(e)}`);
  }
  let spawnError: Error | null = null;
  child.on("error", (e) => {
    spawnError = e;
  });
  child.unref();
  const deadline = Date.now() + (options.startTimeoutMs ?? 20_000);
  while (Date.now() < deadline) {
    if (spawnError) throw new BrowserStartError(`could not start Chrome: ${(spawnError as Error).message}`);
    if (await cdpVersion(cdpUrlOf(port), 1000)) {
      const state: BrowserState = {
        pid: child.pid as number,
        port,
        chromePath,
        userDataDir: paths.userDataDir,
        version: await chromeVersion(chromePath),
        startedAt: new Date().toISOString(),
      };
      writeBrowserState(paths, state);
      return state;
    }
    await sleep(250);
  }
  if (child.pid) {
    try {
      process.kill(child.pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
  throw new BrowserStartError("Chrome did not open its debugging port in time");
}

/**
 * Stops a Chrome this tool started for the profile, after checking that the pid still belongs to a Chrome with the
 * profile's data directory. Returns false when there was nothing of ours to stop.
 */
export async function stopChrome(paths: ProfilePaths, options: { timeoutMs?: number } = {}): Promise<boolean> {
  const state = readBrowserState(paths);
  if (!state) return false;
  if (!isProcessAlive(state.pid) || !ownsProfile(state.pid, state.userDataDir)) {
    clearBrowserState(paths);
    return false;
  }
  process.kill(state.pid, "SIGTERM");
  const deadline = Date.now() + (options.timeoutMs ?? 10_000);
  while (isProcessAlive(state.pid) && Date.now() < deadline) await sleep(200);
  if (isProcessAlive(state.pid)) {
    process.kill(state.pid, "SIGKILL");
    for (let i = 0; i < 25 && isProcessAlive(state.pid); i++) await sleep(200);
  }
  clearBrowserState(paths);
  return true;
}

export interface RunningBrowser {
  cdpUrl: string;
  state: BrowserState;
  /** True when this call started Chrome, so the caller may stop it again when done. */
  startedNow: boolean;
  /** Why an already running window was restarted, if it was. */
  restarted?: string;
}

/** The profile's state when its Chrome is running and answering, else null (and a stale state file is removed). */
export async function runningBrowser(paths: ProfilePaths): Promise<{ state: BrowserState; browser: string } | null> {
  const state = readBrowserState(paths);
  if (!state) return null;
  if (isProcessAlive(state.pid) && ownsProfile(state.pid, state.userDataDir)) {
    const v = await cdpVersion(cdpUrlOf(state.port));
    if (v) return { state, browser: v.Browser ?? "" };
  }
  if (!isProcessAlive(state.pid)) clearBrowserState(paths);
  return null;
}

/**
 * Attaches to the profile's Chrome when it runs, or starts it. A window whose running build differs from the binary on
 * disk (Chrome updated itself) is restarted, because a profile opened by another build can lose its sign-in.
 */
export async function ensureBrowser(options: {
  paths: ProfilePaths;
  chromePath: string;
  url?: string;
}): Promise<RunningBrowser> {
  const running = await runningBrowser(options.paths);
  let restarted: string | undefined;
  if (running) {
    const live = versionFromBrowserField(running.browser);
    const disk = await chromeVersion(running.state.chromePath);
    if (!(live && disk && live !== disk) && running.state.chromePath === options.chromePath)
      return { cdpUrl: cdpUrlOf(running.state.port), state: running.state, startedNow: false };
    restarted =
      live !== disk ? `Chrome was updated on disk (running ${live}, installed ${disk})` : "Chrome path changed";
    await stopChrome(options.paths);
  }
  const state = await launchChrome({
    chromePath: options.chromePath,
    paths: options.paths,
    ...(options.url ? { url: options.url } : {}),
  });
  return { cdpUrl: cdpUrlOf(state.port), state, startedNow: true, ...(restarted ? { restarted } : {}) };
}
