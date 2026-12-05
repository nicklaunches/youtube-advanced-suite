export const REPO_SLUG = "nicklaunches/youtube-advanced-suite";
export const REPO_URL = `https://github.com/${REPO_SLUG}`;
export const REPO_API_URL = `https://api.github.com/repos/${REPO_SLUG}`;

export const STARS_TTL_MS = 6 * 3_600_000;
export const STARS_FAILURE_TTL_MS = 30 * 60_000;
export const STARS_TIMEOUT_MS = 5_000;

/** The repository's public star count, or null when it is not known. Never throws. */
export type StarsSource = () => Promise<number | null>;

export const noStars: StarsSource = async () => null;

export interface GithubStarsOptions {
  fetch?: typeof fetch;
  now?: () => number;
  ttlMs?: number;
  failureTtlMs?: number;
  timeoutMs?: number;
}

async function fetchStars(doFetch: typeof fetch, timeoutMs: number): Promise<number | null> {
  try {
    const res = await doFetch(REPO_API_URL, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "plaudo-yt" },
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { stargazers_count?: unknown } | null;
    const stars = body?.stargazers_count;
    return typeof stars === "number" && Number.isSafeInteger(stars) && stars >= 0 ? stars : null;
  } catch {
    return null;
  }
}

/**
 * One unauthenticated GET to GitHub's public repository endpoint, sent on the first call and not at creation. The
 * answer is kept for `ttlMs`, a failure for the shorter `failureTtlMs`, and calls made while a request is out share it.
 */
export function githubStars(options: GithubStarsOptions = {}): StarsSource {
  const doFetch = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const ttl = options.ttlMs ?? STARS_TTL_MS;
  const failureTtl = options.failureTtlMs ?? STARS_FAILURE_TTL_MS;
  const timeout = options.timeoutMs ?? STARS_TIMEOUT_MS;
  let cached: { stars: number | null; until: number } | null = null;
  let pending: Promise<number | null> | null = null;
  return () => {
    if (cached && now() < cached.until) return Promise.resolve(cached.stars);
    pending ??= fetchStars(doFetch, timeout).then((stars) => {
      cached = { stars, until: now() + (stars === null ? failureTtl : ttl) };
      pending = null;
      return stars;
    });
    return pending;
  };
}
