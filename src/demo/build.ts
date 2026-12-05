import { existsSync, lstatSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { runCapture } from "../core/capture/engine.ts";
import type { Preset } from "../core/capture/presets.ts";
import { localDay } from "../core/util/dates.ts";
import { saveAvatar } from "../storage/avatars.ts";
import type { Db } from "../storage/db.ts";
import { openDatabase, SCHEMA_VERSION } from "../storage/migrate.ts";
import { ensureChannel, getMeta, setMeta } from "../storage/runs.ts";
import { demoArtPng } from "../testing/demo-avatar.ts";
import { FakeStudio, newFakeProfileCache } from "../testing/fake-studio.ts";
import { fakeThumbnailHost } from "../testing/fake-thumbnails.ts";
import { FakeTransport } from "../testing/fake-transport.ts";
import { DEMO_CHANNEL_COUNT, DEMO_SEED, demoChannelProfile } from "./profile.ts";

/** The folder under the data home that holds the demo database and nothing else. */
export const DEMO_FOLDER = "demo";
export const DEMO_DB_FILE = "db.sqlite";
/** Bumped when the generator's output changes, so older demo databases are rebuilt. */
export const DEMO_FORMAT = "1";

const META = { format: "demo_format", version: "demo_tool_version", builtOn: "demo_built_on" } as const;
const DAY_MS = 86_400_000;

export class DemoPathError extends Error {}

export function demoPaths(home: string): { dir: string; db: string } {
  const dir = join(resolve(home), DEMO_FOLDER);
  return { dir, db: join(dir, DEMO_DB_FILE) };
}

const isInside = (dir: string, path: string) => {
  const r = relative(dir, resolve(path));
  return r !== "" && !r.startsWith("..") && !isAbsolute(r);
};

/** Refuses a path outside `<home>/demo/`, and a demo folder or file that is a symbolic link. */
function checkPath(home: string, path: string): { dir: string; path: string } {
  const { dir } = demoPaths(home);
  const target = resolve(path);
  if (!isInside(dir, target)) throw new DemoPathError(`the demo database is only written inside ${dir}`);
  for (const p of [dir, target])
    if (existsSync(p) && lstatSync(p).isSymbolicLink())
      throw new DemoPathError(`${p} is a symbolic link; the demo database is only written to a real folder`);
  return { dir, path: target };
}

/** Removes a database file and its WAL companions, each only when it lies inside the demo folder. */
function removeDatabaseFiles(dir: string, path: string): void {
  for (const f of [path, `${path}-wal`, `${path}-shm`, `${path}-journal`])
    if (isInside(dir, f) && existsSync(f)) rmSync(f, { force: true });
}

export type DemoState = "missing" | "fresh" | "stale" | "version" | "unreadable";

/**
 * Whether the demo database can be used as it is: `fresh` when it was built today (local day) by this tool version and
 * generator; otherwise why not.
 */
export function demoStatus(home: string, options: { now?: Date; toolVersion: string }): DemoState {
  const { db: path } = demoPaths(home);
  if (!existsSync(path)) return "missing";
  let db: Db | null = null;
  try {
    db = openDatabase(path, { migrate: false });
    if (db.pragma<number>("user_version") !== SCHEMA_VERSION) return "version";
    if (getMeta(db, META.format) !== DEMO_FORMAT || getMeta(db, META.version) !== options.toolVersion) return "version";
    return getMeta(db, META.builtOn) === localDay(options.now ?? new Date()) ? "fresh" : "stale";
  } catch {
    return "unreadable";
  } finally {
    db?.close();
  }
}

interface Snapshot {
  at: Date;
  trigger: "api" | "schedule";
  preset: Preset;
  /** Every video of the channel, not only the recent ones. */
  all: boolean;
}

/**
 * The eight captures of the demo: a first Standard one a month ago (it reads the whole comment list, later ones stop at
 * comments already stored), Quick ones every few days, most of them scheduled, a Full one of every video in
 * between, and a Full one of the recent videos about an hour ago (never before today's midnight).
 */
function snapshots(now: Date): Snapshot[] {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const latest = new Date(Math.min(now.getTime(), Math.max(now.getTime() - 3_600_000, midnight.getTime() + 60_000)));
  const at = (daysAgo: number, hour: number, minute: number) => {
    const d = new Date(now.getTime() - daysAgo * DAY_MS);
    d.setHours(hour, minute, 0, 0);
    return d;
  };
  return [
    { at: at(29, 10, 12), trigger: "api", preset: "standard", all: false },
    { at: at(25, 6, 4), trigger: "schedule", preset: "quick", all: false },
    { at: at(21, 6, 3), trigger: "schedule", preset: "quick", all: false },
    { at: at(17, 14, 41), trigger: "api", preset: "full", all: true },
    { at: at(13, 6, 5), trigger: "schedule", preset: "quick", all: false },
    { at: at(9, 6, 2), trigger: "schedule", preset: "quick", all: false },
    { at: at(5, 18, 27), trigger: "api", preset: "quick", all: false },
    { at: latest, trigger: "api", preset: "full", all: false },
  ];
}

/** A clock that starts at `at` and moves a little at each reading, so a run's tasks and its end come after its start. */
function clock(at: Date): () => Date {
  let ms = at.getTime();
  return () => {
    ms += 150;
    return new Date(ms);
  };
}

export interface DemoBuildResult {
  path: string;
  ms: number;
  runs: number;
  requests: number;
}

/**
 * Writes the demo database to `path`, which must lie inside `<home>/demo/`: two invented channels captured eight times
 * over the last 30 days through the real capture engine, client and parsers, answered by `FakeStudio` with the content
 * in `src/demo/`. Built in a temporary file next to it and moved into place at the end, so a reader never sees half a
 * database. Never deletes anything outside the demo folder.
 */
export async function writeDemoDatabase(
  home: string,
  path: string,
  options: { now?: Date; toolVersion: string },
): Promise<DemoBuildResult> {
  const t0 = Date.now();
  const checked = checkPath(home, path);
  mkdirSync(checked.dir, { recursive: true, mode: 0o700 });
  checkPath(home, path);
  const temp = join(checked.dir, `.building-${process.pid}-${DEMO_DB_FILE}`);
  removeDatabaseFiles(checked.dir, temp);
  const now = options.now ?? new Date();
  const today = localDay(now);
  const db = openDatabase(temp);
  db.exec("PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF; PRAGMA cache_size = -65536");
  let runs = 0;
  let requests = 0;
  try {
    for (let i = 0; i < DEMO_CHANNEL_COUNT; i++) {
      const { channel } = demoChannelProfile(i as 0 | 1, today, now);
      ensureChannel(
        db,
        { id: channel.channelId, alias: channel.alias, title: channel.title, handle: channel.handle },
        snapshots(now)[0]?.at.toISOString(),
      );
      saveAvatar(
        db,
        channel.channelId,
        {
          bytes: demoArtPng(channel.channelId, 176, 176, i === 0 ? "gear" : "planks"),
          contentType: "image/png",
          sourceHash: null,
        },
        now.toISOString(),
      );
    }
    const caches = Array.from({ length: DEMO_CHANNEL_COUNT }, newFakeProfileCache);
    const thumbnails = fakeThumbnailHost({ draw: (id) => demoArtPng(`thumbnail:${id}`, 320, 180) });
    for (const snap of snapshots(now)) {
      const day = localDay(snap.at);
      for (let i = 0; i < DEMO_CHANNEL_COUNT; i++) {
        const { channel, profile, startDay } = demoChannelProfile(i as 0 | 1, today, snap.at);
        const days = Math.round((Date.parse(day) - Date.parse(startDay)) / DAY_MS) + 1;
        const studio = new FakeStudio({
          channelId: channel.channelId,
          channelTitle: channel.title,
          endDay: day,
          days,
          seed: `${DEMO_SEED}:${channel.channelId}`,
          profile,
          profileCache: caches[i],
        });
        const count = studio.videos.length;
        const r = await runCapture({
          db,
          transport: FakeTransport.fromStudio(studio),
          channelId: channel.channelId,
          toolVersion: options.toolVersion,
          trigger: snap.trigger,
          request: {
            preset: snap.preset,
            maxBackfillDays: days,
            ...(snap.all ? { selection: { latest: count, maxVideos: count } } : {}),
          },
          maxRequests: 100_000,
          delayMs: 0,
          jitterMs: 0,
          sleep: async () => {},
          now: clock(snap.at),
          thumbnails: { fetch: thumbnails, delayMs: 0 },
        });
        runs++;
        requests += r.requests;
      }
    }
    setMeta(db, META.format, DEMO_FORMAT);
    setMeta(db, META.version, options.toolVersion);
    setMeta(db, META.builtOn, today);
    db.exec("PRAGMA journal_mode = DELETE");
  } catch (e) {
    db.close();
    removeDatabaseFiles(checked.dir, temp);
    throw e;
  }
  db.close();
  for (const f of [`${checked.path}-wal`, `${checked.path}-shm`])
    if (isInside(checked.dir, f) && existsSync(f)) rmSync(f, { force: true });
  renameSync(temp, checked.path);
  return { path: checked.path, ms: Date.now() - t0, runs, requests };
}

export interface EnsureDemoResult {
  path: string;
  /** Why it was built, or null when the existing one was used. */
  rebuilt: Exclude<DemoState, "fresh"> | "forced" | null;
  ms: number;
}

/**
 * The demo database of `home`, built first when it is missing, was made by another tool version or generator, was
 * built on an earlier local day (so its dates always end today), or `fresh` asks for a new one. `onBuild` is called
 * once before a build starts.
 */
export async function ensureDemoDatabase(options: {
  home: string;
  toolVersion: string;
  fresh?: boolean;
  now?: Date;
  onBuild?: (reason: Exclude<DemoState, "fresh"> | "forced") => void;
}): Promise<EnsureDemoResult> {
  const { db: path } = demoPaths(options.home);
  checkPath(options.home, path);
  const now = options.now ?? new Date();
  const state = demoStatus(options.home, { now, toolVersion: options.toolVersion });
  const reason = options.fresh ? "forced" : state === "fresh" ? null : state;
  if (!reason) return { path, rebuilt: null, ms: 0 };
  options.onBuild?.(reason);
  const r = await writeDemoDatabase(options.home, path, { now, toolVersion: options.toolVersion });
  return { path, rebuilt: reason, ms: r.ms };
}
