import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ImageFetchError, isAllowedImageUrl } from "../../src/core/image-download.ts";
import {
  downloadThumbnail,
  fetchMissingThumbnails,
  isVideoId,
  THUMBNAIL_HOSTS,
  THUMBNAIL_MAX_BYTES,
  thumbnailUrl,
} from "../../src/core/thumbnail.ts";
import type { Db } from "../../src/storage/db.ts";
import { upsertVideo } from "../../src/storage/ingest.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { getThumbnail, saveThumbnail, thumbnailState } from "../../src/storage/thumbnails.ts";
import { demoThumbnailPng } from "../../src/testing/demo-avatar.ts";
import { fakeThumbnailHost } from "../../src/testing/fake-thumbnails.ts";
import { memDb } from "../support/helpers.ts";

const ID = "FakeVid0001";
const URL_1 = `https://i.ytimg.com/vi/${ID}/mqdefault.jpg`;
const PNG = demoThumbnailPng(ID);
const CH = "UCFakeChannel00000000001";

type Route = () => Response | Promise<Response>;

/** A fetch that answers from a table of URLs, recording every call; an unknown URL is a network error. */
function routes(table: Record<string, Route>) {
  const seen: { url: string; init: RequestInit | undefined }[] = [];
  const fn = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, init });
    const r = table[url];
    if (!r) throw new TypeError("fetch failed");
    return r();
  };
  return Object.assign(fn as typeof fetch, { seen });
}

const png = (headers: Record<string, string> = {}) =>
  new Response(new Uint8Array(PNG), { headers: { "content-type": "image/png", ...headers } });

const fails = async (code: string, table: Record<string, Route>, id = ID) => {
  const f = routes(table);
  await assert.rejects(downloadThumbnail(id, { fetch: f, timeoutMs: 200 }), (e) => {
    assert.ok(e instanceof ImageFetchError, String(e));
    assert.equal(e.code, code);
    return true;
  });
  return f.seen;
};

describe("thumbnail URL", () => {
  test("built by the tool from an 11-character video id, on i.ytimg.com", () => {
    assert.equal(thumbnailUrl(ID), URL_1);
    assert.equal(thumbnailUrl("a_b-C9d8E7f"), "https://i.ytimg.com/vi/a_b-C9d8E7f/mqdefault.jpg");
    for (const bad of ["", "FakeVid001", "FakeVid00001", "FakeVid/001", "../../etc/x", "FakeVid%2F01", "FakeVid 001"]) {
      assert.equal(isVideoId(bad), false, bad);
      assert.equal(thumbnailUrl(bad), null, bad);
    }
  });

  test("an id that is not a video id is refused before any request", async () => {
    const f = routes({});
    assert.throws(() => downloadThumbnail("../evil", { fetch: f }), TypeError);
    assert.equal(f.seen.length, 0);
  });

  test("only https on i.ytimg.com and i9.ytimg.com, default port, no credentials", () => {
    assert.deepEqual(THUMBNAIL_HOSTS, ["i.ytimg.com", "i9.ytimg.com"]);
    assert.ok(isAllowedImageUrl(URL_1, THUMBNAIL_HOSTS));
    assert.ok(isAllowedImageUrl(`https://i9.ytimg.com/vi/${ID}/mqdefault.jpg`, THUMBNAIL_HOSTS));
    for (const bad of [
      `http://i.ytimg.com/vi/${ID}/mqdefault.jpg`,
      `https://i.ytimg.com:8443/vi/${ID}/mqdefault.jpg`,
      `https://u:p@i.ytimg.com/vi/${ID}/mqdefault.jpg`,
      `https://i1.ytimg.com/vi/${ID}/mqdefault.jpg`,
      `https://ytimg.com/vi/${ID}/mqdefault.jpg`,
      `https://i.ytimg.com.evil.example/vi/${ID}/mqdefault.jpg`,
      "https://evil.example/i.ytimg.com",
      "https://yt3.ggpht.com/a=s88",
      "data:image/png;base64,AAAA",
    ])
      assert.equal(isAllowedImageUrl(bad, THUMBNAIL_HOSTS), false, bad);
  });
});

describe("thumbnail download guard", () => {
  test("a plain request: no cookie, no authorization, no referrer, manual redirects", async () => {
    const f = routes({ [URL_1]: () => png() });
    const r = await downloadThumbnail(ID, { fetch: f });
    assert.equal(r.contentType, "image/png");
    assert.deepEqual(r.bytes, PNG);
    const init = f.seen[0]?.init;
    assert.equal(init?.redirect, "manual");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.referrerPolicy, "no-referrer");
    assert.deepEqual([...new Headers(init?.headers).keys()], ["accept"]);
  });

  test("redirects stay on the two hosts, each hop checked, at most three", async () => {
    const other = `https://i9.ytimg.com/vi/${ID}/mqdefault.jpg`;
    const f = routes({
      [URL_1]: () => new Response(null, { status: 302, headers: { location: other } }),
      [other]: () => png(),
    });
    assert.equal((await downloadThumbnail(ID, { fetch: f })).contentType, "image/png");
    assert.deepEqual(
      f.seen.map((s) => s.url),
      [URL_1, other],
    );
    const away = await fails("host", {
      [URL_1]: () => new Response(null, { status: 302, headers: { location: "https://evil.example/x.jpg" } }),
    });
    assert.equal(away.length, 1, "the hop off the list is never requested");
    const sneaky = await fails("host", {
      [URL_1]: () => new Response(null, { status: 302, headers: { location: other } }),
      [other]: () => new Response(null, { status: 302, headers: { location: "http://i.ytimg.com/x.jpg" } }),
    });
    assert.equal(sneaky.length, 2);
    const loop = await fails("redirect", {
      [URL_1]: () => new Response(null, { status: 302, headers: { location: URL_1 } }),
    });
    assert.equal(loop.length, 4);
  });

  test("raster types only, the bytes must match the type, error answers are refused", async () => {
    await fails("type", { [URL_1]: () => new Response("<html>", { headers: { "content-type": "text/html" } }) });
    await fails("type", { [URL_1]: () => new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } }) });
    await fails("content", { [URL_1]: () => new Response("<html>", { headers: { "content-type": "image/jpeg" } }) });
    await fails("content", { [URL_1]: () => png({ "content-type": "image/webp" }) });
    await fails("status", { [URL_1]: () => new Response("", { status: 404 }) });
    await fails("network", {});
  });

  test("256 KiB at most, by the declared length and by the bytes read", async () => {
    assert.equal(THUMBNAIL_MAX_BYTES, 256 * 1024);
    await fails("size", { [URL_1]: () => png({ "content-length": String(THUMBNAIL_MAX_BYTES + 1) }) });
    const big = new Uint8Array(THUMBNAIL_MAX_BYTES + 1);
    big.set(PNG.subarray(0, 8));
    await fails("size", {
      [URL_1]: () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(big.subarray(0, 100_000));
              c.enqueue(big.subarray(100_000));
              c.close();
            },
          }),
          { headers: { "content-type": "image/png" } },
        ),
    });
    const exact = new Uint8Array(THUMBNAIL_MAX_BYTES);
    exact.set(PNG.subarray(0, 8));
    const f = routes({ [URL_1]: () => new Response(exact, { headers: { "content-type": "image/png" } }) });
    assert.equal((await downloadThumbnail(ID, { fetch: f })).bytes.byteLength, THUMBNAIL_MAX_BYTES);
  });

  test("a request that never answers times out", async () => {
    const slow = ((_: unknown, init?: RequestInit) =>
      new Promise<Response>((_r, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
      )) as typeof fetch;
    await assert.rejects(downloadThumbnail(ID, { fetch: slow, timeoutMs: 30 }), (e) => {
      assert.equal((e as ImageFetchError).code, "timeout");
      return true;
    });
  });
});

/** A channel with `n` stored videos, FakeVid0001 the oldest, published a day apart. */
function channelDb(n: number): Db {
  const db = memDb();
  ensureChannel(db, { id: CH });
  for (let i = 1; i <= n; i++)
    upsertVideo(
      db,
      CH,
      {
        videoId: `FakeVid${String(i).padStart(4, "0")}`,
        title: `Video ${i}`,
        publishedAt: new Date(Date.UTC(2026, 8, i, 12)).toISOString(),
        durationS: 60 * i,
        kind: i % 3 === 0 ? "short" : "video",
        privacy: "PUBLIC",
      },
      "2026-11-30T12:00:00.000Z",
    );
  return db;
}

const idOf = (url: string) => /\/vi\/([^/]+)\//.exec(url)?.[1];

describe("fetchMissingThumbnails", () => {
  const base = { channelId: CH, delayMs: 0, sleep: async () => {} };

  test("newest published first, up to the cap, and only the ones still missing", async () => {
    const db = channelDb(8);
    saveThumbnail(db, "FakeVid0007", { bytes: PNG, contentType: "image/png" });
    const host = fakeThumbnailHost();
    const r = await fetchMissingThumbnails({ ...base, db, limit: 3, fetch: host });
    assert.deepEqual(r, { tried: 3, stored: 3, failed: 0 });
    assert.deepEqual(host.seen.map(idOf), ["FakeVid0008", "FakeVid0006", "FakeVid0005"]);
    const again = await fetchMissingThumbnails({ ...base, db, limit: 100, fetch: host });
    assert.equal(again.stored, 4);
    assert.equal((await fetchMissingThumbnails({ ...base, db, limit: 100, fetch: host })).tried, 0);
    assert.equal((await fetchMissingThumbnails({ ...base, db, limit: 0, fetch: host })).tried, 0);
  });

  test("paced: one wait of delayMs between two downloads", async () => {
    const db = channelDb(3);
    const waits: number[] = [];
    await fetchMissingThumbnails({
      db,
      channelId: CH,
      limit: 10,
      delayMs: 150,
      fetch: fakeThumbnailHost(),
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    assert.deepEqual(waits, [150, 150]);
  });

  test("a failed download is recorded, not tried again for 24 hours, and tried again after", async () => {
    const db = channelDb(2);
    const host = fakeThumbnailHost({ missing: (id) => id === "FakeVid0002" });
    let now = new Date("2026-11-30T12:00:00.000Z");
    const outcomes: unknown[] = [];
    const first = await fetchMissingThumbnails({
      ...base,
      db,
      limit: 10,
      fetch: host,
      now: () => now,
      onResult: (o) => outcomes.push(o),
    });
    assert.deepEqual(first, { tried: 2, stored: 1, failed: 1 });
    assert.deepEqual(outcomes, [
      { videoId: "FakeVid0002", status: "failed", reason: "status" },
      { videoId: "FakeVid0001", status: "stored" },
    ]);
    assert.equal(getThumbnail(db, "FakeVid0002"), null);
    assert.deepEqual(thumbnailState(db, "FakeVid0002"), {
      videoId: "FakeVid0002",
      hasBytes: false,
      etag: null,
      fetchedAt: null,
      checkedAt: "2026-11-30T12:00:00.000Z",
      error: "status",
    });
    now = new Date("2026-12-01T11:59:00.000Z");
    assert.equal((await fetchMissingThumbnails({ ...base, db, limit: 10, fetch: host, now: () => now })).tried, 0);
    now = new Date("2026-12-01T12:01:00.000Z");
    const later = await fetchMissingThumbnails({
      ...base,
      db,
      limit: 10,
      fetch: fakeThumbnailHost(),
      now: () => now,
    });
    assert.deepEqual(later, { tried: 1, stored: 1, failed: 0 });
    assert.equal(thumbnailState(db, "FakeVid0002")?.error, null);
  });

  test("never throws: a broken fetch or a broken database only records failures", async () => {
    const db = channelDb(2);
    const broken = (async () => {
      throw new Error("boom");
    }) as typeof fetch;
    const r = await fetchMissingThumbnails({ ...base, db, limit: 10, fetch: broken });
    assert.deepEqual(r, { tried: 2, stored: 0, failed: 2 });
    assert.equal(thumbnailState(db, "FakeVid0001")?.error, "network");
    const closed = channelDb(1);
    closed.close();
    assert.deepEqual(await fetchMissingThumbnails({ ...base, db: closed, limit: 10, fetch: broken }), {
      tried: 0,
      stored: 0,
      failed: 0,
    });
  });

  test("stops when the signal aborts", async () => {
    const db = channelDb(5);
    const controller = new AbortController();
    const r = await fetchMissingThumbnails({
      ...base,
      db,
      limit: 10,
      fetch: fakeThumbnailHost(),
      signal: controller.signal,
      onResult: () => controller.abort(),
    });
    assert.deepEqual(r, { tried: 1, stored: 1, failed: 0 });
  });

  test("ids that are not video ids are skipped", async () => {
    const db = channelDb(1);
    upsertVideo(
      db,
      CH,
      {
        videoId: "not-a-video-id",
        title: "Odd",
        publishedAt: "2026-11-01T00:00:00.000Z",
        durationS: 10,
        kind: "video",
        privacy: "PUBLIC",
      },
      "2026-11-30T12:00:00.000Z",
    );
    const host = fakeThumbnailHost();
    await fetchMissingThumbnails({ ...base, db, limit: 10, fetch: host });
    assert.deepEqual(host.seen.map(idOf), ["FakeVid0001"]);
  });
});
