import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { EXPORT_TABLES, VIEWS } from "../../src/cli/commands/export.ts";
import { runCli } from "../../src/cli/main.ts";
import { runCapture } from "../../src/core/capture/engine.ts";
import { upsertVideo } from "../../src/storage/ingest.ts";
import { loadMigrations, migrate, openDatabase, SCHEMA_VERSION } from "../../src/storage/migrate.ts";
import { dbStats } from "../../src/storage/queries.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { NodeSqliteDb } from "../../src/storage/sqlite-node.ts";
import {
  getThumbnail,
  recordThumbnailFailure,
  saveThumbnail,
  thumbnailCandidates,
  thumbnailState,
  thumbnailVersion,
  thumbnailVersions,
  withThumbnails,
} from "../../src/storage/thumbnails.ts";
import { demoThumbnailPng } from "../../src/testing/demo-avatar.ts";
import { FakeStudio, fakeVideoId } from "../../src/testing/fake-studio.ts";
import { fakeThumbnailHost } from "../../src/testing/fake-thumbnails.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { memDb } from "../support/helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-thumbnail-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const CH = "UCFakeChannel00000000001";
const AT = "2026-11-30T12:00:00.000Z";

function withVideos(...ids: string[]) {
  const db = memDb();
  ensureChannel(db, { id: CH });
  for (const [i, id] of ids.entries())
    upsertVideo(db, CH, { videoId: id, publishedAt: `2026-11-${String(10 + i).padStart(2, "0")}T00:00:00.000Z` }, AT);
  return db;
}

describe("migration 0006", () => {
  test("adds video_thumbnails to a version 5 database and keeps its rows", () => {
    const path = join(dir, "v5.sqlite");
    const raw = new NodeSqliteDb(path);
    migrate(raw, loadMigrations().slice(0, 5));
    raw.prepare("INSERT INTO channels (id, added_at) VALUES (:id, :at)").run({ id: CH, at: AT });
    raw.close();
    const db = openDatabase(path);
    assert.equal(db.pragma<number>("user_version"), SCHEMA_VERSION);
    const columns = db
      .prepare("SELECT name, \"notnull\" AS nn, pk FROM pragma_table_info('video_thumbnails') ORDER BY cid")
      .all<{ name: string; nn: number; pk: number }>();
    assert.deepEqual(
      columns.map((c) => c.name),
      ["video_id", "bytes", "content_type", "etag", "fetched_at", "checked_at", "error"],
    );
    assert.equal(columns.find((c) => c.name === "video_id")?.pk, 1);
    assert.equal(columns.find((c) => c.name === "checked_at")?.nn, 1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM channels").get<{ n: number }>()?.n, 1);
    db.close();
  });
});

describe("video_thumbnails", () => {
  test("save, read back, record a failure without losing earlier bytes", () => {
    const db = withVideos("FakeVid0001");
    assert.equal(getThumbnail(db, "FakeVid0001"), null);
    assert.equal(thumbnailVersion(db, "FakeVid0001"), null);
    const png = demoThumbnailPng("a");
    const etag = saveThumbnail(db, "FakeVid0001", { bytes: png, contentType: "image/png" }, AT);
    assert.match(etag, /^[A-Za-z0-9_-]{43}$/);
    const t = getThumbnail(db, "FakeVid0001");
    assert.deepEqual(t?.bytes, png);
    assert.equal(t?.contentType, "image/png");
    assert.equal(t?.fetchedAt, AT);
    assert.equal(thumbnailVersion(db, "FakeVid0001"), etag.slice(0, 16));
    recordThumbnailFailure(db, "FakeVid0001", "timeout", "2026-12-02T00:00:00.000Z");
    assert.deepEqual(getThumbnail(db, "FakeVid0001")?.bytes, png, "a later failure keeps the stored picture");
    assert.equal(thumbnailState(db, "FakeVid0001")?.error, "timeout");
    assert.equal(dbStats(db).rows.video_thumbnails, 1);
  });

  test("a thumbnail needs a known video, and goes with it", () => {
    const db = withVideos("FakeVid0001");
    assert.throws(() => saveThumbnail(db, "FakeVid0009", { bytes: demoThumbnailPng("b"), contentType: "image/png" }));
    saveThumbnail(db, "FakeVid0001", { bytes: demoThumbnailPng("c"), contentType: "image/png" });
    db.prepare("DELETE FROM videos WHERE id = 'FakeVid0001'").run();
    assert.equal(dbStats(db).rows.video_thumbnails, 0);
  });

  test("candidates: missing ones newest first, failures only once their retry time has passed", () => {
    const db = withVideos("FakeVid0001", "FakeVid0002", "FakeVid0003", "FakeVid0004");
    saveThumbnail(db, "FakeVid0002", { bytes: demoThumbnailPng("d"), contentType: "image/png" });
    recordThumbnailFailure(db, "FakeVid0003", "status", "2026-11-30T00:00:00.000Z");
    assert.deepEqual(thumbnailCandidates(db, CH, "2026-11-29T00:00:00.000Z"), ["FakeVid0004", "FakeVid0001"]);
    assert.deepEqual(thumbnailCandidates(db, CH, "2026-11-30T00:00:01.000Z"), [
      "FakeVid0004",
      "FakeVid0003",
      "FakeVid0001",
    ]);
    assert.deepEqual(thumbnailCandidates(db, "UCFakeChannel00000000002", "2026-12-30T00:00:00.000Z"), []);
  });

  test("versions only for servable rows, attached to rows by id", () => {
    const db = withVideos("FakeVid0001", "FakeVid0002", "FakeVid0003");
    const etag = saveThumbnail(db, "FakeVid0001", { bytes: demoThumbnailPng("e"), contentType: "image/png" });
    saveThumbnail(db, "FakeVid0002", { bytes: demoThumbnailPng("f"), contentType: "image/png" });
    db.prepare("UPDATE video_thumbnails SET content_type = 'image/svg+xml' WHERE video_id = 'FakeVid0002'").run();
    recordThumbnailFailure(db, "FakeVid0003", "size");
    const versions = thumbnailVersions(db);
    assert.deepEqual([...versions], [["FakeVid0001", etag.slice(0, 16)]]);
    assert.equal(getThumbnail(db, "FakeVid0002"), null, "a type outside the raster list is never served");
    const rows = withThumbnails(versions, [{ id: "FakeVid0001" }, { id: "FakeVid0002" }, { id: null }], (r) => r.id);
    assert.deepEqual(
      rows.map((r) => r.thumbnailVersion),
      [etag.slice(0, 16), null, null],
    );
  });
});

describe("exports leave the thumbnails out", () => {
  const home = join(dir, "home");
  const marker = "THUMBNAIL-BYTES-MUST-NOT-LEAK";

  async function run(...argv: string[]) {
    let stdout = "";
    const code = await runCli(argv, {
      env: { PLAUDO_HOME: home },
      stdout: { write: (s: string) => (stdout += s) },
      stderr: { write: () => true },
    });
    return { code, stdout };
  }

  test("no table, view or format carries the bytes or the etag; db stats counts them", async () => {
    assert.equal((await run("init", "--yes")).code, 0);
    const studio = new FakeStudio({ videoCount: 2, days: 10 });
    const db = openDatabase(join(home, "db.sqlite"));
    await runCapture({
      db,
      transport: FakeTransport.fromStudio(studio),
      channelId: studio.channelId,
      toolVersion: "test",
      request: { preset: "quick", maxBackfillDays: 30 },
      delayMs: 0,
      jitterMs: 0,
      sleep: async () => {},
      thumbnails: { fetch: fakeThumbnailHost() },
    });
    const png = demoThumbnailPng("export");
    const bytes = new Uint8Array(png.length + marker.length);
    bytes.set(png);
    bytes.set(new TextEncoder().encode(marker), png.length);
    const etag = saveThumbnail(db, fakeVideoId(1), { bytes, contentType: "image/png" });
    db.close();

    assert.equal(EXPORT_TABLES.includes("video_thumbnails" as never), false);
    assert.notEqual((await run("export", "--table", "video_thumbnails")).code, 0);
    const out: string[] = [];
    for (const format of ["csv", "json", "ndjson"]) {
      for (const table of EXPORT_TABLES) out.push((await run("export", "--table", table, "--format", format)).stdout);
      for (const view of VIEWS)
        out.push((await run("export", "--view", view, "--video", fakeVideoId(1), "--format", format)).stdout);
    }
    const stats = (await run("db", "stats", "--json")).stdout;
    out.push(stats);
    assert.equal(JSON.parse(stats).rows.video_thumbnails, 2);
    const text = out.join("\n");
    assert.ok(text.length > 1000, "the exports ran");
    for (const needle of [marker, Buffer.from(bytes).toString("base64").slice(0, 40), etag])
      assert.equal(text.includes(needle), false, `found ${needle.slice(0, 12)}...`);
  });
});
