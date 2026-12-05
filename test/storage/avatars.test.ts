import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { EXPORT_TABLES, VIEWS } from "../../src/cli/commands/export.ts";
import { runCli } from "../../src/cli/main.ts";
import { runCapture } from "../../src/core/capture/engine.ts";
import {
  avatarSourceHash,
  avatarState,
  avatarVersions,
  getAvatar,
  recordAvatarCheck,
  saveAvatar,
} from "../../src/storage/avatars.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import { dbStats } from "../../src/storage/queries.ts";
import { ensureChannel } from "../../src/storage/runs.ts";
import { channelList } from "../../src/storage/views.ts";
import { demoAvatarPng } from "../../src/testing/demo-avatar.ts";
import { FakeStudio, fakeVideoId } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { memDb } from "../support/helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-avatar-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const CH = "UCFakeChannel00000000001";

describe("channel_avatars", () => {
  test("save, read back, record checks without losing the bytes", () => {
    const db = memDb();
    ensureChannel(db, { id: CH });
    assert.equal(getAvatar(db, CH), null);
    assert.equal(avatarState(db, CH), null);
    recordAvatarCheck(db, CH, { error: "no_avatar" }, "2026-11-29T00:00:00.000Z");
    assert.equal(getAvatar(db, CH), null, "a check alone stores no picture");
    assert.deepEqual(avatarState(db, CH), {
      channelId: CH,
      hasBytes: false,
      sourceHash: null,
      etag: null,
      fetchedAt: null,
      checkedAt: "2026-11-29T00:00:00.000Z",
      error: "no_avatar",
    });
    const png = demoAvatarPng("a");
    const source = avatarSourceHash("https://yt3.ggpht.com/a=s88");
    const etag = saveAvatar(
      db,
      CH,
      { bytes: png, contentType: "image/png", sourceHash: source },
      "2026-11-30T00:00:00.000Z",
    );
    assert.match(etag, /^[A-Za-z0-9_-]{43}$/);
    const a = getAvatar(db, CH);
    assert.deepEqual(a?.bytes, png);
    assert.equal(a?.contentType, "image/png");
    recordAvatarCheck(db, CH, { error: "timeout" }, "2026-12-01T00:00:00.000Z");
    const s = avatarState(db, CH);
    assert.equal(s?.hasBytes, true);
    assert.equal(s?.sourceHash, source, "a failed check keeps the source it has a picture of");
    assert.equal(s?.checkedAt, "2026-12-01T00:00:00.000Z");
    assert.deepEqual(getAvatar(db, CH)?.bytes, png);
    assert.equal(avatarVersions(db).get(CH), etag);
    assert.equal(channelList(db)[0]?.avatarVersion, etag.slice(0, 16));
    assert.equal(dbStats(db).rows.channel_avatars, 1);
  });

  test("the source URL is kept only as a hash", () => {
    const db = memDb();
    ensureChannel(db, { id: CH });
    const url = "https://yt3.ggpht.com/private-looking-path=s88";
    saveAvatar(db, CH, { bytes: demoAvatarPng("b"), contentType: "image/png", sourceHash: avatarSourceHash(url) });
    const dump = JSON.stringify(db.prepare("SELECT channel_id, source_hash, etag, error FROM channel_avatars").all());
    assert.equal(dump.includes("ggpht"), false);
    assert.equal(dump.includes("private-looking-path"), false);
  });

  test("an avatar needs a known channel", () => {
    const db = memDb();
    assert.throws(() => saveAvatar(db, CH, { bytes: demoAvatarPng("c"), contentType: "image/png", sourceHash: null }));
  });
});

describe("exports leave the avatar out", () => {
  const home = join(dir, "home");
  const marker = "AVATAR-BYTES-MUST-NOT-LEAK";

  async function run(...argv: string[]) {
    let stdout = "";
    const code = await runCli(argv, {
      env: { PLAUDO_HOME: home },
      stdout: { write: (s: string) => (stdout += s) },
      stderr: { write: () => true },
    });
    return { code, stdout };
  }

  test("no table, view or format carries the bytes, the type or the etag", async () => {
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
    });
    const png = demoAvatarPng("export");
    const bytes = new Uint8Array(png.length + marker.length);
    bytes.set(png);
    bytes.set(new TextEncoder().encode(marker), png.length);
    const etag = saveAvatar(db, studio.channelId, { bytes, contentType: "image/png", sourceHash: null });
    db.close();

    assert.equal(EXPORT_TABLES.includes("channel_avatars" as never), false);
    assert.notEqual((await run("export", "--table", "channel_avatars")).code, 0);
    const out: string[] = [];
    for (const format of ["csv", "json", "ndjson"]) {
      for (const table of EXPORT_TABLES) out.push((await run("export", "--table", table, "--format", format)).stdout);
      for (const view of VIEWS)
        out.push((await run("export", "--view", view, "--video", fakeVideoId(1), "--format", format)).stdout);
    }
    out.push((await run("db", "--json")).stdout);
    const text = out.join("\n");
    assert.ok(text.length > 1000, "the exports ran");
    const base64 = Buffer.from(bytes).toString("base64");
    for (const needle of [marker, base64.slice(0, 40), Buffer.from(png).toString("hex").slice(0, 40), etag])
      assert.equal(text.includes(needle), false, `found ${needle.slice(0, 12)}...`);
    assert.equal(readFileSync(join(home, "db.sqlite")).includes(Buffer.from(marker)), true, "only the database has it");
  });
});
