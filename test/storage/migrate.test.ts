import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { loadMigrations, migrate, openDatabase, SCHEMA_VERSION, SchemaTooNewError } from "../../src/storage/migrate.ts";
import { NodeSqliteDb } from "../../src/storage/sqlite-node.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-migrate-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const TABLES = [
  "audience_activity",
  "breakdown_rows",
  "capture_checks",
  "capture_runs",
  "capture_tasks",
  "channel_avatars",
  "channel_insight_series",
  "channels",
  "comments",
  "insight_lists",
  "insight_series",
  "meta",
  "metric_daily",
  "metric_totals",
  "metrics",
  "raw_payloads",
  "retention_points",
  "traffic_source_details",
  "video_thumbnails",
  "videos",
];

test("a new database gets every migration and the version in user_version", () => {
  const db = openDatabase(join(dir, "new.sqlite"));
  assert.equal(db.pragma<number>("user_version"), SCHEMA_VERSION);
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all<{ name: string }>()
    .map((r) => r.name);
  assert.deepEqual(tables, TABLES);
  assert.equal(db.pragma<string>("journal_mode"), "wal");
  assert.equal(db.pragma<number>("foreign_keys"), 1);
  db.close();
});

test("migrating twice changes nothing", () => {
  const db = openDatabase(join(dir, "twice.sqlite"));
  const r = migrate(db);
  assert.deepEqual(r, { from: SCHEMA_VERSION, to: SCHEMA_VERSION, applied: [], backup: null });
  db.close();
});

test("migrations are numbered from 1 without gaps", () => {
  const list = loadMigrations();
  assert.deepEqual(
    list.map((m) => m.version),
    list.map((_, i) => i + 1),
  );
  assert.equal(list[0]?.name, "init");
});

test("a pending migration on a non-empty database is applied after a backup copy", () => {
  const path = join(dir, "upgrade.sqlite");
  const db = openDatabase(path);
  db.prepare("INSERT INTO meta (key, value) VALUES ('k', 'v')").run();
  const extra = [
    ...loadMigrations(),
    { version: SCHEMA_VERSION + 1, name: "add_note", sql: "ALTER TABLE meta ADD COLUMN note TEXT;" },
  ];
  const r = migrate(db, extra);
  assert.deepEqual(r.applied, [`${String(SCHEMA_VERSION + 1).padStart(4, "0")}_add_note`]);
  assert.equal(r.backup, `${path}.bak-${SCHEMA_VERSION}`);
  assert.ok(existsSync(r.backup as string));
  assert.equal(db.pragma<number>("user_version"), SCHEMA_VERSION + 1);
  db.close();
});

test("a failing migration rolls back and leaves the version alone", () => {
  const db = openDatabase(":memory:");
  const bad = [
    ...loadMigrations(),
    { version: SCHEMA_VERSION + 1, name: "broken", sql: "CREATE TABLE ok_table (x); THIS IS NOT SQL;" },
  ];
  assert.throws(() => migrate(db, bad));
  assert.equal(db.pragma<number>("user_version"), SCHEMA_VERSION);
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'ok_table'").get<{ n: number }>()?.n,
    0,
  );
  db.close();
});

test("a database from a newer tool is refused", () => {
  const path = join(dir, "newer.sqlite");
  const raw = new NodeSqliteDb(path);
  raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 5}`);
  raw.close();
  assert.throws(() => openDatabase(path), SchemaTooNewError);
  assert.throws(() => openDatabase(path, { readOnly: true }), SchemaTooNewError);
});
