import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

export class ChromeNotFoundError extends Error {
  override name = "ChromeNotFoundError";
}

export interface FindChromeOptions {
  /** An explicit path (the `--chrome` flag or the stored config). Checked first and not replaced by a guess. */
  explicit?: string | null;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  exists?: (path: string) => boolean;
}

/** Where Google Chrome is usually installed, in the order they are tried. */
export function chromeCandidates(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env) {
  if (platform === "darwin") {
    const app = join("Google Chrome.app", "Contents", "MacOS", "Google Chrome");
    return [join("/Applications", app), join(homedir(), "Applications", app)];
  }
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((r): r is string => !!r);
    return roots.map((r) => join(r, "Google", "Chrome", "Application", "chrome.exe"));
  }
  const fromPath = (env.PATH ?? "")
    .split(delimiter)
    .filter(Boolean)
    .flatMap((dir) => ["google-chrome", "google-chrome-stable"].map((n) => join(dir, n)));
  return [...fromPath, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome"];
}

/** The Chrome binary to start: the explicit path, else `PLAUDO_CHROME`, else the first installed candidate. */
export function findChrome(options: FindChromeOptions = {}): string {
  const env = options.env ?? process.env;
  const exists = options.exists ?? existsSync;
  const explicit = options.explicit ?? env.PLAUDO_CHROME ?? null;
  if (explicit) {
    if (!exists(explicit)) throw new ChromeNotFoundError(`Chrome not found at ${explicit}`);
    return explicit;
  }
  const found = chromeCandidates(options.platform ?? process.platform, env).find((p) => exists(p));
  if (!found)
    throw new ChromeNotFoundError(
      "Google Chrome was not found. Install it, or pass its path with --chrome <path> (or PLAUDO_CHROME).",
    );
  return found;
}

/** The installed version, e.g. "131.0.6778.86", or null when it cannot be read. */
export async function chromeVersion(
  path: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  if (platform === "darwin") {
    const plist = join(path, "..", "..", "Info.plist");
    try {
      const m = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(readFileSync(plist, "utf8"));
      if (m?.[1]) return m[1];
    } catch {
      // fall through to asking the binary
    }
  }
  if (platform === "win32") return null;
  return await new Promise((resolve) => {
    execFile(path, ["--version"], { timeout: 10_000 }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(/(\d+\.\d+\.\d+\.\d+)/.exec(stdout)?.[1] ?? null);
    });
  });
}

/** "Chrome/131.0.6778.86" (the `Browser` field of /json/version) to "131.0.6778.86". */
export function versionFromBrowserField(browser: string | undefined): string | null {
  return /\/(\d+\.\d+\.\d+\.\d+)/.exec(browser ?? "")?.[1] ?? null;
}
