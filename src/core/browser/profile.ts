import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PROFILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

export class ProfileError extends Error {
  override name = "ProfileError";
}

export interface ProfilePaths {
  name: string;
  /** Folder of the profile: state file and Chrome data. */
  dir: string;
  /** Chrome's `--user-data-dir`. */
  userDataDir: string;
  /** Owner-only file with the pid, port and binary of the Chrome this tool started for the profile. */
  stateFile: string;
}

export function profilePaths(home: string, name: string): ProfilePaths {
  if (!PROFILE_NAME.test(name)) throw new ProfileError(`invalid profile name: ${name} (letters, digits, - and _)`);
  const dir = join(home, "profiles", name);
  return { name, dir, userDataDir: join(dir, "chrome"), stateFile: join(dir, "browser.json") };
}

/** Creates the profile folders with owner-only permissions where the platform has them. */
export function ensureProfileDirs(paths: ProfilePaths): void {
  for (const d of [paths.dir, paths.userDataDir]) {
    mkdirSync(d, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") chmodSync(d, 0o700);
  }
}

/** What the tool remembers about a Chrome it started. */
export interface BrowserState {
  pid: number;
  port: number;
  chromePath: string;
  userDataDir: string;
  /** Installed version when it was started. */
  version: string | null;
  startedAt: string;
}

export function readBrowserState(paths: ProfilePaths): BrowserState | null {
  if (!existsSync(paths.stateFile)) return null;
  try {
    const s = JSON.parse(readFileSync(paths.stateFile, "utf8")) as Partial<BrowserState>;
    if (typeof s.pid !== "number" || typeof s.port !== "number" || typeof s.chromePath !== "string") return null;
    return s as BrowserState;
  } catch {
    return null;
  }
}

/** Written to a temporary file with mode 0600 first, then renamed, so the file is never readable by others. */
export function writeOwnerOnly(path: string, text: string): void {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, text, { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

export function writeBrowserState(paths: ProfilePaths, state: BrowserState): void {
  ensureProfileDirs(paths);
  writeOwnerOnly(paths.stateFile, `${JSON.stringify(state, null, 2)}\n`);
}

export function clearBrowserState(paths: ProfilePaths): void {
  rmSync(paths.stateFile, { force: true });
}

/** The tool's own settings in `<home>/config.json`. */
export interface ToolConfig {
  chromePath?: string;
  termsAcceptedAt?: string;
  termsSha256?: string;
  toolVersion?: string;
  /** Automatic captures while `serve` runs: every 6, 12 or 24 hours, or 0 for off; 6 when absent. */
  autoCapture?: { everyHours?: number };
}

export const CONFIG_FILE = "config.json";

export function readConfig(home: string): ToolConfig {
  const path = join(home, CONFIG_FILE);
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as ToolConfig;
  } catch {
    return {};
  }
}

export function writeConfig(home: string, config: ToolConfig): void {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeOwnerOnly(join(home, CONFIG_FILE), `${JSON.stringify(config, null, 2)}\n`);
}
