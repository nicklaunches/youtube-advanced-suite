/**
 * Builds a demo database from fake data only: a generated channel with 30 videos and 90 days of numbers, captured
 * through the real query, ingest and parser code against the fake Studio, plus the scrubbed fixtures under their own
 * fake channel. Each channel gets a placeholder avatar drawn in code.
 *
 *   node scripts/seed-demo-db.ts [--out data/demo.sqlite] [--videos 30] [--days 90] [--end 2026-11-30]
 */
import { existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { saveAvatar } from "../src/storage/avatars.ts";
import { openDatabase } from "../src/storage/migrate.ts";
import { dbStats, listChannels } from "../src/storage/queries.ts";
import { captureDemo, demoStudio, ingestFixtures, loadFixtures } from "../src/testing/demo.ts";
import { demoAvatarPng } from "../src/testing/demo-avatar.ts";

const { values } = parseArgs({
  options: {
    out: { type: "string", default: "data/demo.sqlite" },
    videos: { type: "string", default: "30" },
    days: { type: "string", default: "90" },
    end: { type: "string", default: "2026-11-30" },
    "no-fixtures": { type: "boolean", default: false },
  },
});
const out = values.out as string;
for (const suffix of ["", "-wal", "-shm"]) if (existsSync(out + suffix)) rmSync(out + suffix);

const db = openDatabase(out);
const studio = demoStudio({
  videoCount: Number(values.videos),
  days: Number(values.days),
  endDay: values.end as string,
});
const summary = await captureDemo(db, studio);
let fixtureRun: number | null = null;
if (!values["no-fixtures"])
  fixtureRun = ingestFixtures(db, loadFixtures(fileURLToPath(new URL("../test/fixtures/", import.meta.url))));
for (const c of listChannels(db))
  saveAvatar(
    db,
    c.id,
    { bytes: demoAvatarPng(c.id), contentType: "image/png", sourceHash: null },
    "2026-11-30T12:00:00.000Z",
  );
const stats = dbStats(db);
db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
db.close();
process.stdout.write(
  `${JSON.stringify({ out, demoRun: summary.runId, requests: summary.requests, outcomes: summary.outcomes, fixtureRun, rows: stats.rows }, null, 2)}\n`,
);
