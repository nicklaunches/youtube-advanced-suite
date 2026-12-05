import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import {
  AvatarFetchError,
  CREATOR_CHANNELS_PATH,
  downloadAvatar,
  isAvatarUrl,
  parseCreatorChannels,
  refreshChannelAvatar,
} from "../../src/core/avatar.ts";
import { avatarState, getAvatar } from "../../src/storage/avatars.ts";
import { getChannel } from "../../src/storage/queries.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { FIXTURE_CHANNEL_ID } from "../../src/testing/demo.ts";
import { demoAvatarPng } from "../../src/testing/demo-avatar.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { FIXTURES_DIR, memDb } from "../support/helpers.ts";

const PICTURE = "https://yt3.ggpht.com/fake-picture=s88-c-k";
const PNG = demoAvatarPng("test");

interface Seen {
  url: string;
  init: RequestInit | undefined;
}

/** A fetch that answers from a table of URLs and records what it was sent. */
function imageFetch(routes: Record<string, () => Response | Promise<Response>>, seen: Seen[] = []) {
  const fn = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, init });
    const route = routes[url];
    if (!route) throw new TypeError("fetch failed");
    return await route();
  };
  return Object.assign(fn as typeof fetch, { seen });
}

const png = (extra: Record<string, string> = {}) =>
  new Response(new Uint8Array(PNG), { status: 200, headers: { "content-type": "image/png", ...extra } });

describe("get_creator_channels parser", () => {
  const fixture = JSON.parse(readFileSync(join(FIXTURES_DIR, "creator/creator-channels.json"), "utf8"));

  test("reads the recorded answer: name, handle and the picture closest above 64 px", () => {
    const p = parseCreatorChannels(fixture.response, FIXTURE_CHANNEL_ID);
    assert.deepEqual(p, {
      channelId: FIXTURE_CHANNEL_ID,
      title: "Title 1",
      handle: "@handle1",
      avatarUrl: "https://avatar.example/picture-1=s88",
    });
  });

  test("another channel's entry, a missing list or no pictures give no avatar", () => {
    assert.equal(parseCreatorChannels(fixture.response, "UCFakeChannel00000000099"), null);
    assert.equal(parseCreatorChannels({}, FIXTURE_CHANNEL_ID), null);
    assert.equal(parseCreatorChannels(null, FIXTURE_CHANNEL_ID), null);
    const bare = parseCreatorChannels({ channels: [{ channelId: FIXTURE_CHANNEL_ID }] }, FIXTURE_CHANNEL_ID);
    assert.deepEqual(bare, { channelId: FIXTURE_CHANNEL_ID, title: null, handle: null, avatarUrl: null });
  });

  test("small pictures only: the largest one; a scheme-relative URL gets https", () => {
    const p = parseCreatorChannels(
      {
        channels: [
          {
            channelId: FIXTURE_CHANNEL_ID,
            thumbnailDetails: {
              thumbnails: [
                { url: "//yt3.ggpht.com/a=s32", width: 32 },
                { url: "//yt3.ggpht.com/a=s48", width: 48 },
              ],
            },
          },
        ],
      },
      FIXTURE_CHANNEL_ID,
    );
    assert.equal(p?.avatarUrl, "https://yt3.ggpht.com/a=s48");
  });
});

describe("avatar download guard", () => {
  test("only https on YouTube's picture hosts, default port, no credentials", () => {
    assert.ok(isAvatarUrl("https://yt3.ggpht.com/abc=s88"));
    assert.ok(isAvatarUrl("https://yt3.googleusercontent.com/abc=s88"));
    for (const bad of [
      "http://yt3.ggpht.com/abc",
      "https://yt3.ggpht.com:8443/abc",
      "https://user:pw@yt3.ggpht.com/abc",
      "https://ggpht.com.evil.example/abc",
      "https://evil.example/yt3.ggpht.com",
      "https://lh3.googleusercontent.com/abc",
      "data:image/png;base64,AAAA",
      "not a url",
    ])
      assert.equal(isAvatarUrl(bad), false, bad);
  });

  test("downloads a PNG with a plain request: no cookie, no authorization, no referrer", async () => {
    const f = imageFetch({ [PICTURE]: () => png() });
    const r = await downloadAvatar(PICTURE, { fetch: f });
    assert.equal(r.contentType, "image/png");
    assert.deepEqual(r.bytes, PNG);
    const init = f.seen[0]?.init;
    assert.equal(init?.redirect, "manual");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.referrerPolicy, "no-referrer");
    const headers = new Headers(init?.headers);
    assert.equal(headers.has("cookie"), false);
    assert.equal(headers.has("authorization"), false);
    assert.deepEqual([...headers.keys()], ["accept"]);
  });

  const fails = async (code: string, url: string, routes: Record<string, () => Response | Promise<Response>>) => {
    const f = imageFetch(routes);
    await assert.rejects(downloadAvatar(url, { fetch: f, timeoutMs: 200 }), (e) => {
      assert.ok(e instanceof AvatarFetchError, String(e));
      assert.equal(e.code, code);
      return true;
    });
    return f.seen;
  };

  test("a host off the list is refused before any request", async () => {
    const seen = await fails("host", "https://evil.example/a.png", { "https://evil.example/a.png": () => png() });
    assert.equal(seen.length, 0);
  });

  test("redirects are followed only onto allowed hosts, and only a few", async () => {
    const away = await fails("host", PICTURE, {
      [PICTURE]: () => new Response(null, { status: 302, headers: { location: "https://evil.example/a.png" } }),
    });
    assert.equal(away.length, 1);
    const loop = await fails("redirect", PICTURE, {
      [PICTURE]: () => new Response(null, { status: 302, headers: { location: PICTURE } }),
    });
    assert.equal(loop.length, 4);
    const f = imageFetch({
      [PICTURE]: () =>
        new Response(null, { status: 301, headers: { location: "https://yt3.googleusercontent.com/b=s88" } }),
      "https://yt3.googleusercontent.com/b=s88": () => png(),
    });
    assert.equal((await downloadAvatar(PICTURE, { fetch: f })).contentType, "image/png");
  });

  test("wrong content type, SVG, HTML dressed as PNG and error answers are refused", async () => {
    await fails("type", PICTURE, {
      [PICTURE]: () => new Response("<html>", { headers: { "content-type": "text/html" } }),
    });
    await fails("type", PICTURE, {
      [PICTURE]: () => new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } }),
    });
    await fails("content", PICTURE, {
      [PICTURE]: () => new Response("<html>", { headers: { "content-type": "image/png" } }),
    });
    await fails("status", PICTURE, { [PICTURE]: () => new Response("", { status: 404 }) });
  });

  test("the size cap holds for a declared length and for a body that runs on", async () => {
    await fails("size", PICTURE, { [PICTURE]: () => png({ "content-length": String(2 * 1024 * 1024) }) });
    const big = new Uint8Array(1024 * 1024 + 1);
    big.set(PNG.subarray(0, 8));
    await fails("size", PICTURE, {
      [PICTURE]: () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(big.subarray(0, 600_000));
              c.enqueue(big.subarray(600_000));
              c.close();
            },
          }),
          { headers: { "content-type": "image/png" } },
        ),
    });
  });

  test("a request that never answers times out; a network error is reported as one", async () => {
    const hang = imageFetch({});
    const slow = ((_: unknown, init?: RequestInit) =>
      new Promise<Response>((_r, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
      )) as typeof fetch;
    await assert.rejects(downloadAvatar(PICTURE, { fetch: slow, timeoutMs: 50 }), (e) => {
      assert.equal((e as AvatarFetchError).code, "timeout");
      return true;
    });
    await assert.rejects(downloadAvatar(PICTURE, { fetch: hang }), (e) => {
      assert.equal((e as AvatarFetchError).code, "network");
      return true;
    });
  });
});

describe("refreshChannelAvatar", () => {
  const setup = (avatarUrl: string | null = PICTURE) => {
    const studio = new FakeStudio({ videoCount: 1, days: 3, avatarUrl });
    const db = memDb();
    ensureChannel(db, { id: studio.channelId, title: "Demo" });
    const transport = FakeTransport.fromStudio(studio);
    return { studio, db, transport };
  };
  const at = (iso: string) => () => new Date(iso);

  test("stores the picture and the handle, then waits a day before asking Studio again", async () => {
    const { studio, db, transport } = setup();
    const f = imageFetch({ [PICTURE]: () => png() });
    const first = await refreshChannelAvatar({
      db,
      transport,
      channelId: studio.channelId,
      fetch: f,
      now: at("2026-11-30T12:00:00Z"),
    });
    assert.deepEqual(first, { status: "stored" });
    assert.deepEqual(getAvatar(db, studio.channelId)?.bytes, PNG);
    assert.equal(getChannel(db, studio.channelId)?.handle, "@demochannel");
    assert.equal(transport.calls[0]?.path, CREATOR_CHANNELS_PATH);
    const again = await refreshChannelAvatar({
      db,
      transport,
      channelId: studio.channelId,
      fetch: f,
      now: at("2026-12-01T06:00:00Z"),
    });
    assert.deepEqual(again, { status: "skipped" });
    assert.equal(transport.calls.length, 1);
    assert.equal(f.seen.length, 1);
  });

  test("the same URL a day later is not downloaded again; a forced check still asks Studio", async () => {
    const { studio, db, transport } = setup();
    const f = imageFetch({ [PICTURE]: () => png() });
    await refreshChannelAvatar({ db, transport, channelId: studio.channelId, fetch: f });
    const r = await refreshChannelAvatar({ db, transport, channelId: studio.channelId, fetch: f, force: true });
    assert.deepEqual(r, { status: "unchanged" });
    assert.equal(transport.calls.length, 2);
    assert.equal(f.seen.length, 1);
  });

  test("a failed download keeps the picture stored before and records why", async () => {
    const { studio, db, transport } = setup();
    await refreshChannelAvatar({
      db,
      transport,
      channelId: studio.channelId,
      fetch: imageFetch({ [PICTURE]: () => png() }),
    });
    const before = getAvatar(db, studio.channelId);
    const moved = new FakeStudio({ videoCount: 1, days: 3, avatarUrl: "https://yt3.ggpht.com/new=s88" });
    const r = await refreshChannelAvatar({
      db,
      transport: FakeTransport.fromStudio(moved),
      channelId: studio.channelId,
      fetch: imageFetch({ "https://yt3.ggpht.com/new=s88": () => new Response("", { status: 500 }) }),
      force: true,
    });
    assert.deepEqual(r, { status: "failed", reason: "status" });
    assert.deepEqual(getAvatar(db, studio.channelId), before);
    assert.equal(avatarState(db, studio.channelId)?.error, "status");
  });

  test("never throws: Studio failing, a channel without a picture, a picture on another host", async () => {
    const { studio, db } = setup();
    const broken = new FakeTransport(() => {
      throw new Error("page closed");
    });
    assert.deepEqual(await refreshChannelAvatar({ db, transport: broken, channelId: studio.channelId }), {
      status: "failed",
      reason: "studio",
    });
    const none = setup(null);
    assert.deepEqual(
      await refreshChannelAvatar({ db: none.db, transport: none.transport, channelId: none.studio.channelId }),
      { status: "none" },
    );
    const elsewhere = setup("https://avatar.example/x=s88");
    const f = imageFetch({});
    assert.deepEqual(
      await refreshChannelAvatar({
        db: elsewhere.db,
        transport: elsewhere.transport,
        channelId: elsewhere.studio.channelId,
        fetch: f,
      }),
      { status: "failed", reason: "host" },
    );
    assert.equal(f.seen.length, 0);
    const unknown = await refreshChannelAvatar({ db, transport: broken, channelId: "UCFakeChannel00000000077" });
    assert.equal(unknown.status, "failed");
  });
});
