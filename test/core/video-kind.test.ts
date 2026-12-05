import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { runCapture } from "../../src/core/capture/index.ts";
import { parseVideoList, videoKindOf } from "../../src/core/parsers/lookups.ts";
import { compileSpec, dateRange, VIDEO_KIND_MASK } from "../../src/core/query/builder.ts";
import { JOIN_PATH } from "../../src/core/query/transport.ts";
import type { JoinRequestBody } from "../../src/core/query/types.ts";
import type { Db } from "../../src/storage/db.ts";
import { ingestJoinExchange, reparse } from "../../src/storage/ingest.ts";
import { createRun, ensureChannel } from "../../src/storage/runs.ts";
import { FIXTURE_CHANNEL_ID } from "../../src/testing/demo.ts";
import { FakeStudio, fakeVideoId } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { fixture, type JoinFixture, memDb } from "../support/helpers.ts";

const kinds = (db: Db) =>
  Object.fromEntries(
    db
      .prepare("SELECT id, kind FROM videos ORDER BY id")
      .all<{ id: string; kind: string }>()
      .map((r) => [r.id, r.kind]),
  );

function setup() {
  const db = memDb();
  ensureChannel(db, { id: FIXTURE_CHANNEL_ID, alias: "fx" });
  const runId = createRun(db, { channelId: FIXTURE_CHANNEL_ID, trigger: "cli", preset: "test", toolVersion: "0.0.0" });
  return {
    db,
    ctx: { runId, channelId: FIXTURE_CHANNEL_ID, capturedAt: "2026-11-30T08:00:00.000Z", snapshotDate: "2026-11-30" },
  };
}

describe("video kind", () => {
  test("the video list asks for the kind fields, and the plain mask leaves them out", () => {
    const spec = {
      id: "videos",
      dimensions: ["VIDEO"],
      metrics: ["EXTERNAL_VIEWS"],
      range: dateRange("2026-11-01", "2026-11-30"),
      lookups: ["videos" as const],
    };
    const maskOf = (s: typeof spec & { plainVideoMask?: boolean }) => {
      const node = compileSpec(s, 0).nodes.find((n) => "getCreatorVideos" in n.value);
      assert.ok(node, "a video list node");
      return (node.value as { getCreatorVideos: { mask: Record<string, unknown> } }).getCreatorVideos.mask;
    };
    const mask = maskOf(spec);
    for (const [k, v] of Object.entries(VIDEO_KIND_MASK)) assert.deepEqual(mask[k], v, k);
    assert.equal(mask.videoId, true);
    const plain = maskOf({ ...spec, plainVideoMask: true });
    for (const k of Object.keys(VIDEO_KIND_MASK)) assert.equal(k in plain, false, k);
    assert.equal(plain.videoId, true);
  });

  test("Studio's fields decide the kind, never the length", () => {
    assert.equal(videoKindOf({ contentType: "VIDEO_CONTENT_TYPE_SHORTS" }), "short");
    assert.equal(videoKindOf({ contentType: "VIDEO_CONTENT_TYPE_LIVE_STREAM" }), "live");
    assert.equal(
      videoKindOf({ contentType: "VIDEO_CONTENT_TYPE_VIDEO", publicShorts: { isShortsRenderable: true } }),
      "video",
    );
    assert.equal(videoKindOf({ livestream: { isLivestream: true } }), "live");
    assert.equal(
      videoKindOf({
        livestream: { status: "LIVE_STREAM_STATUS_UNSPECIFIED" },
        publicShorts: { isShortsRenderable: false },
      }),
      "video",
    );
    assert.equal(videoKindOf({ livestream: {}, publicShorts: { isShortsRenderable: true } }), "short");
    assert.equal(videoKindOf({ publicShorts: { isShortsRenderable: false }, lengthSeconds: "20" }), "video");
    assert.equal(videoKindOf({ lengthSeconds: "20" }), null);
    assert.equal(videoKindOf({ contentType: "SOMETHING_NEW" }), null);
  });

  test("the fixture: a video by its content type, a Short, a live stream, a video by its Shorts flag, and one without a kind", () => {
    const f = fixture<JoinFixture>("join/video-list-kinds");
    const value = (f.response as { results: { key: string; value: unknown }[] }).results.find(
      (r) => r.key === "0__PV_VIDEOS",
    )?.value;
    assert.deepEqual(
      parseVideoList(value).map((v) => [v.videoId, v.kind]),
      [
        ["FakeVid9201", "video"],
        ["FakeVid9202", "short"],
        ["FakeVid9203", "live"],
        ["FakeVid9204", "video"],
        ["FakeVid9205", null],
      ],
    );
    const { db, ctx } = setup();
    ingestJoinExchange(db, ctx, f);
    assert.deepEqual(kinds(db), {
      FakeVid9201: "video",
      FakeVid9202: "short",
      FakeVid9203: "live",
      FakeVid9204: "video",
      FakeVid9205: "unknown",
    });
  });

  test("reparse fills the kind from stored answers that carry it, and an answer without it keeps the stored kind", () => {
    const { db, ctx } = setup();
    ingestJoinExchange(db, ctx, fixture<JoinFixture>("join/video-list-kinds"));
    db.exec("UPDATE videos SET kind = 'unknown'");
    db.exec("UPDATE raw_payloads SET parser_version = 0");
    reparse(db, { staleOnly: true });
    assert.equal(kinds(db).FakeVid9202, "short");
    assert.equal(kinds(db).FakeVid9203, "live");

    const plain = fixture<JoinFixture>("join/video-list-and-cities");
    const before = kinds(db);
    ingestJoinExchange(db, { ...ctx, capturedAt: "2026-11-30T09:00:00.000Z" }, plain);
    for (const [id, kind] of Object.entries(before)) assert.equal(kinds(db)[id], kind, id);
  });

  test("a capture stores video, short, live and unknown from the fake Studio", async () => {
    const studio = new FakeStudio({ videoCount: 6, days: 30, liveVideos: [2], unmarkedVideos: [4] });
    const db = memDb();
    await runCapture({
      db,
      transport: FakeTransport.fromStudio(studio),
      channelId: studio.channelId,
      toolVersion: "test",
      request: { preset: "channel" },
      delayMs: 0,
      jitterMs: 0,
      sleep: async () => {},
      now: () => new Date("2026-11-30T12:00:00"),
    });
    assert.deepEqual(kinds(db), {
      [fakeVideoId(1)]: "video",
      [fakeVideoId(2)]: "live",
      [fakeVideoId(3)]: "short",
      [fakeVideoId(4)]: "unknown",
      [fakeVideoId(5)]: "video",
      [fakeVideoId(6)]: "short",
    });
  });

  test("when Studio refuses the kind fields, the video list is asked again without them and still stored", async () => {
    const studio = new FakeStudio({ videoCount: 4, days: 30, refuseKindMask: true });
    const transport = FakeTransport.fromStudio(studio);
    const db = memDb();
    const r = await runCapture({
      db,
      transport,
      channelId: studio.channelId,
      toolVersion: "test",
      request: { preset: "channel" },
      delayMs: 0,
      jitterMs: 0,
      sleep: async () => {},
      now: () => new Date("2026-11-30T12:00:00"),
    });
    assert.equal(r.status, "done");
    assert.equal(Object.keys(kinds(db)).length, 4);
    for (const k of Object.values(kinds(db))) assert.equal(k, "unknown");
    const masks = transport.calls
      .filter((c) => c.path === JOIN_PATH)
      .flatMap((c) => (c.body as JoinRequestBody).nodes)
      .flatMap((n) => ("getCreatorVideos" in n.value ? [n.value.getCreatorVideos.mask] : []));
    assert.ok(masks.some((m) => "publicShorts" in m));
    assert.ok(masks.some((m) => !("publicShorts" in m)));
    assert.equal(
      db.prepare("SELECT status FROM capture_tasks WHERE step = 'videos:lifetime'").get<{ status: string }>()?.status,
      "ok",
    );
  });
});
