import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Db } from "../../src/storage/db.ts";
import { openDatabase } from "../../src/storage/migrate.ts";
import type { Fixture } from "../../src/testing/demo.ts";

export const FIXTURES_DIR = fileURLToPath(new URL("../fixtures/", import.meta.url));

export function fixture<T extends Fixture = Fixture>(name: string): T {
  return JSON.parse(readFileSync(`${FIXTURES_DIR}${name}.json`, "utf8")) as T;
}

export type JoinFixture = Extract<Fixture, { kind: "join" }>;
export type InsightFixture = Extract<Fixture, { kind: "insight" }>;

/** The value and side tables of one main node in a join fixture, keyed the way parseJoinNode wants them. */
export function nodeOf(f: JoinFixture, key: string) {
  const results = new Map(
    ((f.response as { results?: { key: string; value: Record<string, unknown> }[] }).results ?? []).map((r) => [
      r.key,
      r.value,
    ]),
  );
  const node = f.request.nodes.find((n) => n.key === key);
  if (!node || !("query" in node.value)) throw new Error(`no query node ${key}`);
  const lookups: Record<string, unknown> = {};
  for (const [k, v] of results) {
    if (!k.startsWith(`${key}_`)) continue;
    if ("getTrafficSources" in v) lookups.traffic_sources = v;
    if ("getCreatorVideos" in v) lookups.videos = v;
    if ("getCreatorChannels" in v) lookups.channels = v;
    if ("getCreatorPlaylists" in v) lookups.playlists = v;
    if ("getPlaces" in v) lookups.places = v;
  }
  return { query: node.value.query, value: results.get(key), lookups };
}

export const memDb = (): Db => openDatabase(":memory:");
