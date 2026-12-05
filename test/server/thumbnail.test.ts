import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { Hono } from "hono";
import type { Db } from "../../src/storage/db.ts";
import { getThumbnail, thumbnailVersions } from "../../src/storage/thumbnails.ts";
import { demoThumbnailMissing } from "../../src/testing/demo.ts";
import { demoThumbnailPng } from "../../src/testing/demo-avatar.ts";
import { app, demoDb, get, studio } from "./setup.ts";

let db: Db;
let a: Hono;
before(async () => {
  db = await demoDb();
  a = app(db);
});

const imageHeaders = { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image" };
const STORED = "FakeVid0001";
const MISSING = studio.videos.map((v) => v.videoId).find(demoThumbnailMissing) as string;

// biome-ignore lint/suspicious/noExplicitAny: response bodies are checked field by field
const json = async (path: string): Promise<any> => {
  const res = await get(a, path);
  assert.equal(res.status, 200, path);
  return res.json();
};

describe("video thumbnail endpoint", () => {
  test("the demo capture stored every thumbnail but the ones the fake host lacks", () => {
    assert.ok(MISSING, "the demo leaves at least one video without a picture");
    assert.equal(getThumbnail(db, MISSING), null);
    assert.equal(thumbnailVersions(db).size, studio.videos.length - 1);
  });

  test("serves the stored bytes with their type, nosniff, a short private cache and an etag", async () => {
    const t = getThumbnail(db, STORED);
    assert.ok(t);
    const res = await get(a, `/api/videos/${STORED}/thumbnail?v=${t.etag.slice(0, 16)}`, imageHeaders);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/png");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("cache-control"), "private, max-age=300");
    assert.equal(res.headers.get("etag"), `"${t.etag}"`);
    assert.equal(res.headers.get("content-security-policy"), "default-src 'none'; frame-ancestors 'none'");
    assert.equal(res.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.equal(res.headers.get("access-control-allow-origin"), null);
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()), demoThumbnailPng(STORED));
  });

  test("a matching If-None-Match gets 304 without a body", async () => {
    const etag = (await get(a, `/api/videos/${STORED}/thumbnail`, imageHeaders)).headers.get("etag") as string;
    const res = await get(a, `/api/videos/${STORED}/thumbnail`, { ...imageHeaders, "If-None-Match": `W/${etag}` });
    assert.equal(res.status, 304);
    assert.equal(res.headers.get("etag"), etag);
    assert.equal((await res.arrayBuffer()).byteLength, 0);
    const stale = await get(a, `/api/videos/${STORED}/thumbnail`, { ...imageHeaders, "If-None-Match": '"old", "x"' });
    assert.equal(stale.status, 200);
  });

  test("404 when none is stored or the video is unknown, 400 for an id that is not a video id", async () => {
    for (const id of [MISSING, "FakeVid0999"]) {
      const res = await get(a, `/api/videos/${id}/thumbnail`, imageHeaders);
      assert.equal(res.status, 404, id);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(((await res.json()) as { message: string }).message, "thumbnail not found");
    }
    for (const id of ["FakeVid001", "FakeVid00011", "Fake.Vid001", "%2E%2E%2Fetc%2Fx"]) {
      const res = await get(a, `/api/videos/${id}/thumbnail`, imageHeaders);
      assert.equal(res.status, 400, id);
      assert.equal(((await res.json()) as { field: string }).field, "video");
    }
  });

  test("same Host, Origin and fetch-metadata checks as every API route", async () => {
    const path = `/api/videos/${STORED}/thumbnail`;
    assert.equal((await a.request(path, { headers: { Host: "evil.example:4319" } })).status, 403);
    assert.equal((await get(a, path, { Origin: "http://evil.example" })).status, 403);
    assert.equal((await get(a, path, { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "image" })).status, 403);
  });

  test("a stored type outside the raster list is never served", async () => {
    const id = "FakeVid0002";
    db.prepare("UPDATE video_thumbnails SET content_type = 'text/html' WHERE video_id = :v").run({ v: id });
    assert.equal((await get(a, `/api/videos/${id}/thumbnail`, imageHeaders)).status, 404);
    const rows = (await json("/api/channels/demo/videos")).videos as { id: string; thumbnailVersion: string | null }[];
    assert.equal(rows.find((r) => r.id === id)?.thumbnailVersion, null, "and its rows say there is none");
    db.prepare("UPDATE video_thumbnails SET content_type = 'image/png' WHERE video_id = :v").run({ v: id });
  });
});

describe("thumbnailVersion on video rows", () => {
  const version = (id: string) => thumbnailVersions(db).get(id) ?? null;
  const check = (rows: { thumbnailVersion?: unknown }[], idOf: (r: never) => string, where: string) => {
    assert.ok(rows.length > 0, `${where}: no rows`);
    for (const r of rows) {
      assert.ok("thumbnailVersion" in r, `${where}: no thumbnailVersion`);
      assert.equal(r.thumbnailVersion, version(idOf(r as never)), where);
    }
  };

  test("lists of videos: video list, top videos, viewer cards, history, comments' videos", async () => {
    check((await json("/api/channels/demo/videos")).videos, (r: { id: string }) => r.id, "videos");
    const overview = await json("/api/channels/demo/overview?days=28");
    check(overview.topVideos, (r: { videoId: string }) => r.videoId, "topVideos");
    check(overview.viewerCards, (r: { videoId: string }) => r.videoId, "viewerCards");
    const history = await json("/api/channels/demo/history");
    check(history.videos, (r: { videoId: string }) => r.videoId, "history");
    for (const v of history.videos)
      assert.equal(v.durationS, studio.videos.find((s) => s.videoId === v.videoId)?.durationS);
    for (const r of overview.viewerCards) assert.equal(typeof r.durationS, "number");
    const comments = await json("/api/channels/demo/comments?days=0");
    check(comments.videos, (r: { id: string }) => r.id, "comments.videos");
    assert.ok(comments.videos.some((v: { thumbnailVersion: string | null }) => v.thumbnailVersion));
    assert.ok(history.videos.some((v: { thumbnailVersion: string | null }) => v.thumbnailVersion === null));
  });

  test("one video: the video page, retention and traffic", async () => {
    for (const path of [`/api/videos/${STORED}`, `/api/videos/${STORED}/retention`, `/api/videos/${STORED}/traffic`])
      assert.equal((await json(path)).video.thumbnailVersion, version(STORED), path);
    assert.equal((await json(`/api/videos/${MISSING}`)).video.thumbnailVersion, null);
  });

  test("traffic detail rows that name a video, and audience list rows of videos", async () => {
    const traffic = await json(`/api/videos/${STORED}/traffic?period=lifetime`);
    const tables = [
      ...Object.values(traffic.details),
      ...Object.values((await json("/api/channels/demo/traffic")).videoSums.details),
    ] as { rows: { detail: string; detailKind: string; thumbnailVersion?: string | null }[] }[];
    const rows = tables.flatMap((t) => t.rows);
    const videos = rows.filter((r) => r.detailKind === "video");
    assert.ok(videos.length > 0, "the demo has suggested-video details");
    for (const r of videos) assert.equal(r.thumbnailVersion, version(r.detail));
    for (const r of rows.filter((x) => x.detailKind !== "video")) assert.equal("thumbnailVersion" in r, false);
    const audience = await json("/api/channels/demo/audience");
    const listRows = audience.lists.flatMap(
      (l: { rows: { itemKind: string | null; itemId: string | null; thumbnailVersion: string | null }[] }) => l.rows,
    );
    for (const r of listRows)
      assert.equal(r.thumbnailVersion, r.itemKind === "video" && r.itemId ? version(r.itemId) : null);
  });
});
