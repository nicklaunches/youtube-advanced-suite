import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createApp } from "../../src/server/app.ts";
import {
  githubStars,
  REPO_API_URL,
  REPO_URL,
  STARS_FAILURE_TTL_MS,
  STARS_TTL_MS,
} from "../../src/server/github-stars.ts";
import { NonceStore } from "../../src/server/security.ts";
import { memDb } from "../support/helpers.ts";
import { get, PORT, STATIC_FIXTURE, TOKEN } from "./setup.ts";

interface Call {
  url: string;
  init: RequestInit | undefined;
}

/** A fetch that records its calls and answers from `answer`; it never touches the network. */
function fakeFetch(answer: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return answer();
  }) as typeof fetch;
  return { fn, calls };
}

const repoJson = (stars: unknown) =>
  Response.json({ full_name: "nicklaunches/youtube-advanced-suite", stargazers_count: stars });

describe("GitHub star count", () => {
  test("one unauthenticated GET to the repository endpoint with a generic User-Agent, nothing at creation", async () => {
    const f = fakeFetch(() => repoJson(1234));
    const stars = githubStars({ fetch: f.fn });
    assert.equal(f.calls.length, 0);
    assert.equal(await stars(), 1234);
    assert.equal(f.calls.length, 1);
    const call = f.calls[0] as Call;
    assert.equal(call.url, REPO_API_URL);
    assert.equal(call.url, "https://api.github.com/repos/nicklaunches/youtube-advanced-suite");
    assert.equal(call.init?.method ?? "GET", "GET");
    const headers = new Headers(call.init?.headers);
    assert.equal(headers.get("user-agent"), "plaudo-yt");
    assert.equal(headers.get("authorization"), null);
    assert.equal(headers.get("cookie"), null);
    assert.ok(call.init?.signal, "the request has a timeout");
  });

  test("the answer is cached for hours, then asked again", async () => {
    let now = 1_000_000;
    let count = 10;
    const f = fakeFetch(() => repoJson(count++));
    const stars = githubStars({ fetch: f.fn, now: () => now });
    assert.equal(await stars(), 10);
    now += STARS_TTL_MS - 1;
    assert.equal(await stars(), 10);
    assert.equal(f.calls.length, 1);
    now += 1;
    assert.equal(await stars(), 11);
    assert.equal(f.calls.length, 2);
    assert.ok(STARS_TTL_MS >= 3 * 3_600_000);
  });

  test("calls made while the request is out share it", async () => {
    const f = fakeFetch(() => repoJson(7));
    const stars = githubStars({ fetch: f.fn });
    assert.deepEqual(await Promise.all([stars(), stars(), stars()]), [7, 7, 7]);
    assert.equal(f.calls.length, 1);
  });

  test("a failure is null, never thrown, and cached for a shorter time", async () => {
    let now = 0;
    let answer: () => Response | Promise<Response> = () => {
      throw new TypeError("fetch failed");
    };
    const f = fakeFetch(() => answer());
    const stars = githubStars({ fetch: f.fn, now: () => now });
    assert.equal(await stars(), null);
    now += STARS_FAILURE_TTL_MS - 1;
    assert.equal(await stars(), null);
    assert.equal(f.calls.length, 1, "a blocked network is not asked on every page view");
    assert.ok(STARS_FAILURE_TTL_MS < STARS_TTL_MS);
    answer = () => repoJson(5);
    now += 1;
    assert.equal(await stars(), 5);
    assert.equal(f.calls.length, 2);
  });

  test("an error status, a body without a count and a timeout all give null", async () => {
    const answers: (() => Response | Promise<Response>)[] = [
      () => new Response("rate limited", { status: 403 }),
      () => new Response("not json", { status: 200 }),
      () => repoJson("12"),
      () => repoJson(-1),
      () => repoJson(1.5),
      () => Response.json(null),
    ];
    for (const answer of answers) assert.equal(await githubStars({ fetch: fakeFetch(answer).fn })(), null);

    const hanging = (async (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      })) as typeof fetch;
    assert.equal(await githubStars({ fetch: hanging, timeoutMs: 20 })(), null);
  });
});

describe("GET /api/github", () => {
  const appWith = (githubStars?: () => Promise<number | null>) =>
    createApp({
      db: memDb(),
      port: () => PORT,
      token: TOKEN,
      staticDir: STATIC_FIXTURE,
      nonces: new NonceStore(),
      ...(githubStars ? { githubStars } : {}),
    });

  test("answers the repository and the count from the injected source", async () => {
    const res = await get(
      appWith(async () => 1234),
      "/api/github",
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(await res.json(), { repo: "nicklaunches/youtube-advanced-suite", url: REPO_URL, stars: 1234 });
  });

  test("stars is null when the count is unknown, and without a source the server asks nobody", async () => {
    const failing = await get(
      appWith(async () => null),
      "/api/github",
    );
    assert.equal(failing.status, 200);
    assert.equal(((await failing.json()) as { stars: unknown }).stars, null);
    const none = await get(appWith(), "/api/github");
    assert.equal(none.status, 200);
    assert.equal(((await none.json()) as { stars: unknown }).stars, null);
  });

  test("the page policy stays as strict as before", async () => {
    const res = await get(
      appWith(async () => 1),
      "/api/github",
    );
    assert.equal(res.headers.get("content-security-policy"), "default-src 'none'; frame-ancestors 'none'");
  });
});
