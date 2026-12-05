import { findChrome } from "./chrome.ts";
import type { BrowserDriver } from "./driver.ts";
import { ensureBrowser, stopChrome } from "./launch.ts";
import { PlaywrightDriver } from "./playwright-driver.ts";
import { type ProfilePaths, profilePaths, readConfig } from "./profile.ts";
import { StudioSession } from "./session.ts";

export interface AttachOptions {
  home: string;
  profile: string;
  /** Attach to this already running Chrome instead of the profile's own; it is never started or stopped. */
  cdpUrl?: string | null;
  /** Chrome binary; default: the stored config, then the usual install paths. */
  chromePath?: string | null;
  /** Where `PLAUDO_CHROME` and the install paths are read from; default process.env. */
  env?: NodeJS.ProcessEnv;
  /** First page of a Chrome started now. */
  startUrl?: string;
  driver?: BrowserDriver;
}

export interface Attached {
  session: StudioSession;
  cdpUrl: string;
  /** True when this call started the profile's Chrome. */
  startedNow: boolean;
  restarted?: string;
  paths: ProfilePaths | null;
  /** Closes the tool's own tab, drops the connection, and stops Chrome if this call started it (unless kept open). */
  release(options?: { keepOpen?: boolean }): Promise<void>;
}

/** Opens a Studio session: on `--cdp` as given, else on the profile's Chrome, started when it is not running. */
export async function attachStudio(options: AttachOptions): Promise<Attached> {
  const driver = options.driver ?? new PlaywrightDriver();
  if (options.cdpUrl) {
    const session = await StudioSession.open(driver, options.cdpUrl);
    return {
      session,
      cdpUrl: options.cdpUrl,
      startedNow: false,
      paths: null,
      release: async () => {
        await session.close();
      },
    };
  }
  const paths = profilePaths(options.home, options.profile);
  const chromePath = findChrome({
    explicit: options.chromePath ?? readConfig(options.home).chromePath ?? null,
    ...(options.env ? { env: options.env } : {}),
  });
  const running = await ensureBrowser({ paths, chromePath, ...(options.startUrl ? { url: options.startUrl } : {}) });
  let session: StudioSession;
  try {
    session = await StudioSession.open(driver, running.cdpUrl);
  } catch (e) {
    if (running.startedNow) await stopChrome(paths);
    throw e;
  }
  return {
    session,
    cdpUrl: running.cdpUrl,
    startedNow: running.startedNow,
    ...(running.restarted ? { restarted: running.restarted } : {}),
    paths,
    release: async (o = {}) => {
      try {
        await session.close();
      } finally {
        if (running.startedNow && !o.keepOpen) await stopChrome(paths);
      }
    },
  };
}
