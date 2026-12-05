import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { Hono } from "hono";
import { saveAvatar } from "../../src/storage/avatars.ts";
import type { Db } from "../../src/storage/db.ts";
import { demoAvatarPng } from "../../src/testing/demo-avatar.ts";
import { app, browserHeaders, demoDb, get, ORIGIN, PORT, studio } from "./setup.ts";

const PNG = demoAvatarPng("server");
let db: Db;
let a: Hono;
before(async () => {
  db = await demoDb();
  a = app(db);
});

/** An `<img>` request from a dashboard page: same-origin fetch metadata, no Origin header. */
const channelList = async () =>
  ((await (await get(a, "/api/channels")).json()) as { channels: { avatarVersion: string | null }[] }).channels;

const imageHeaders = { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image" };

describe("channel avatar endpoint", () => {
  test("404 and no avatarVersion while none is stored", async () => {
    const res = await get(a, "/api/channels/demo/avatar", imageHeaders);
    assert.equal(res.status, 404);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal((await channelList())[0]?.avatarVersion, null);
    assert.equal((await get(a, "/api/channels/nope/avatar")).status, 404);
  });

  test("serves the stored bytes with their type, nosniff, a short private cache and an etag", async () => {
    const etag = saveAvatar(db, studio.channelId, { bytes: PNG, contentType: "image/png", sourceHash: null });
    const version = (await channelList())[0]?.avatarVersion;
    assert.equal(version, etag.slice(0, 16));
    const res = await get(a, `/api/channels/demo/avatar?v=${version}`, imageHeaders);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/png");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("cache-control"), "private, max-age=300");
    assert.equal(res.headers.get("etag"), `"${etag}"`);
    assert.equal(res.headers.get("content-security-policy"), "default-src 'none'; frame-ancestors 'none'");
    assert.equal(res.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()), PNG);
    const byId = await get(a, `/api/channels/${studio.channelId}/avatar`, imageHeaders);
    assert.equal(byId.status, 200);
  });

  test("a matching If-None-Match gets 304 without a body", async () => {
    const first = await get(a, "/api/channels/demo/avatar", imageHeaders);
    const etag = first.headers.get("etag") as string;
    const res = await get(a, "/api/channels/demo/avatar", { ...imageHeaders, "If-None-Match": `W/${etag}` });
    assert.equal(res.status, 304);
    assert.equal((await res.arrayBuffer()).byteLength, 0);
    const stale = await get(a, "/api/channels/demo/avatar", { ...imageHeaders, "If-None-Match": '"old"' });
    assert.equal(stale.status, 200);
  });

  test("same Host and Origin checks as every API route", async () => {
    const path = "/api/channels/demo/avatar";
    assert.equal((await get(a, path, { Origin: ORIGIN, ...imageHeaders })).status, 200);
    assert.equal((await a.request(path, { headers: { Host: `evil.example:${PORT}` } })).status, 403);
    assert.equal((await a.request(path, { headers: { Host: `127.0.0.1:${PORT + 1}` } })).status, 403);
    assert.equal((await get(a, path, { Origin: "http://evil.example" })).status, 403);
    assert.equal((await get(a, path, { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "image" })).status, 403);
    assert.equal((await get(a, path, { "Sec-Fetch-Site": "same-site" })).status, 403);
    const res = await get(a, path, browserHeaders());
    assert.equal(res.headers.get("access-control-allow-origin"), null);
    assert.equal((await a.request(path, { method: "OPTIONS", headers: browserHeaders() })).status, 403);
  });

  test("a stored type outside the raster list is never served", async () => {
    db.prepare("UPDATE channel_avatars SET content_type = 'text/html' WHERE channel_id = :ch").run({
      ch: studio.channelId,
    });
    assert.equal((await get(a, "/api/channels/demo/avatar", imageHeaders)).status, 404);
  });
});
