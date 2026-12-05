import { createWriteStream, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../../storage/db.ts";
import {
  channelOverview,
  DATA_TABLES,
  dailyHistory,
  dailySeries,
  getChannel,
  latestBreakdowns,
  latestTotals,
  listChannels,
  listVideos,
  type MetricMap,
  retentionCurve,
  trafficSources,
} from "../../storage/queries.ts";
import { CliError, type CommandContext, ExitCode, wrapDbErrors } from "../context.ts";
import { defineCommand } from "../registry.ts";

export const FORMATS = ["csv", "json", "ndjson"] as const;
export type Format = (typeof FORMATS)[number];

/**
 * Tables left out of exports: the ones that hold blobs (compressed payloads, avatar and thumbnail images), and the
 * comments, whose names and words belong to other people and stay in the local database.
 */
const NOT_EXPORTED = new Set(["raw_payloads", "channel_avatars", "comments", "video_thumbnails"]);
export const EXPORT_TABLES = DATA_TABLES.filter((t) => !NOT_EXPORTED.has(t));

export const VIEWS = ["videos", "totals", "daily", "daily-history", "breakdowns", "traffic", "retention"] as const;
export type ViewName = (typeof VIEWS)[number];

export type Row = Record<string, unknown>;

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** Column order: keys in the order they first appear across all rows. */
export function columnsOf(rows: readonly Row[]): string[] {
  const cols = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) cols.add(k);
  return [...cols];
}

export function formatRows(rows: readonly Row[], format: Format): string {
  if (format === "json") return `${JSON.stringify(rows, null, 2)}\n`;
  if (format === "ndjson") return rows.map((r) => `${JSON.stringify(r)}\n`).join("");
  const cols = columnsOf(rows);
  if (!cols.length) return "";
  const lines = [cols.map(csvCell).join(",")];
  for (const r of rows) lines.push(cols.map((c) => csvCell(r[c])).join(","));
  return `${lines.join("\n")}\n`;
}

const spread = (values: MetricMap): Row => ({ ...values });

interface Scope {
  channelId: string | null;
  videoId: string | null;
  from?: string;
  to?: string;
  period?: string;
  metric?: string;
}

function needChannel(s: Scope, view: string): string {
  if (!s.channelId) throw new CliError(`the ${view} view needs --channel (or a database with one channel)`);
  return s.channelId;
}

function entity(s: Scope, view: string): { type: "CHANNEL" | "VIDEO"; id: string } {
  if (s.videoId) return { type: "VIDEO", id: s.videoId };
  return { type: "CHANNEL", id: needChannel(s, view) };
}

/** A view flattened to rows: one row per item, metrics spread into columns keyed by metric name. */
export function viewRows(db: Db, view: ViewName, s: Scope): Row[] {
  const range = { ...(s.from ? { from: s.from } : {}), ...(s.to ? { to: s.to } : {}) };
  switch (view) {
    case "videos":
      return listVideos(db, needChannel(s, view), s.period ? { period: s.period } : {}) as unknown as Row[];
    case "totals": {
      const e = entity(s, view);
      return latestTotals(db, e.type, e.id, s.period ? { periods: [s.period] } : {}).map((t) => ({
        entityType: e.type,
        entityId: e.id,
        period: t.period,
        snapshotDate: t.snapshotDate,
        rangeStart: t.rangeStart,
        rangeEnd: t.rangeEnd,
        ...spread(t.values),
      }));
    }
    case "daily": {
      const e = entity(s, view);
      const points =
        e.type === "CHANNEL" ? (channelOverview(db, e.id, range)?.daily ?? []) : dailySeries(db, "VIDEO", e.id, range);
      return points.map((p) => ({ entityType: e.type, entityId: e.id, day: p.day, ...spread(p.values) }));
    }
    case "daily-history": {
      const h = dailyHistory(db, needChannel(s, view), {
        ...range,
        ...(s.metric ? { metric: s.metric } : {}),
        ...(s.videoId ? { videoIds: [s.videoId] } : {}),
      });
      const rows: Row[] = [];
      for (const v of h.videos)
        h.days.forEach((day, i) => {
          const value = v.values[i];
          if (value !== null && value !== undefined) rows.push({ videoId: v.videoId, day, metric: h.metric, value });
        });
      return rows;
    }
    case "breakdowns": {
      const e = entity(s, view);
      return latestBreakdowns(db, e.type, e.id, s.period ? { period: s.period } : {}).flatMap((b) =>
        b.rows.map((r) => ({
          entityType: e.type,
          entityId: e.id,
          dimension: b.dimension,
          period: b.period,
          snapshotDate: b.snapshotDate,
          value: r.value,
          label: r.label,
          rank: r.rank,
          ...spread(r.values),
        })),
      );
    }
    case "traffic": {
      const e = entity(s, view);
      const t = trafficSources(db, e.type, e.id, s.period ? { period: s.period } : {});
      const rows: Row[] = t.sources.map((r) => ({
        entityType: e.type,
        entityId: e.id,
        period: t.period,
        sourceType: r.sourceType,
        detail: null,
        detailKind: null,
        label: null,
        rank: null,
        ...spread(r.values),
      }));
      for (const [type, details] of Object.entries(t.details))
        for (const d of details)
          rows.push({
            entityType: e.type,
            entityId: e.id,
            period: t.period,
            sourceType: type,
            detail: d.detail,
            detailKind: d.detailKind,
            label: d.label,
            rank: d.rank,
            ...spread(d.values),
          });
      return rows;
    }
    case "retention": {
      if (!s.videoId) throw new CliError("the retention view needs --video");
      const c = retentionCurve(db, s.videoId);
      return (c?.points ?? []).map((p) => ({ videoId: c?.videoId, snapshotDate: c?.snapshotDate, ...p }));
    }
  }
}

export function tableRows(db: Db, table: string, limit?: number): Row[] {
  if (!(EXPORT_TABLES as readonly string[]).includes(table))
    throw new CliError(`--table is one of ${EXPORT_TABLES.join(", ")}`);
  return db.prepare(`SELECT * FROM ${table}${limit ? ` LIMIT ${limit}` : ""}`).all<Row>();
}

function defaultChannel(db: Db, ctx: CommandContext): string | null {
  const named = ctx.options.channel as string | undefined;
  if (named) {
    const c = getChannel(db, named);
    if (!c) throw new CliError(`unknown channel: ${named}`);
    return c.id;
  }
  const all = listChannels(db);
  return all.length === 1 ? (all[0]?.id ?? null) : null;
}

async function writeFile(text: string, out: string, name: string, format: Format): Promise<string> {
  const file = existsSync(out) && statSync(out).isDirectory() ? join(out, `${name}.${format}`) : out;
  await new Promise<void>((resolve, reject) => {
    const s = createWriteStream(file, { mode: 0o600 });
    s.on("error", reject);
    s.end(text, () => resolve());
  });
  return file;
}

export default defineCommand({
  name: "export",
  summary: "Write a table or a view out of the database as CSV, JSON or NDJSON",
  usage: "export (--table <name> | --view <name>) [--format csv|json|ndjson] [--out <file|dir>] [--channel <alias|id>]",
  description: [
    `Tables: ${EXPORT_TABLES.join(", ")} (raw payloads, channel pictures, video thumbnails and comments stay in the database).`,
    `Views:  ${VIEWS.join(", ")}.`,
    "Views take --channel (default: the only stored channel) or --video, and --from/--to, --period, --metric where",
    "they apply. Without --out the data goes to stdout.",
  ].join("\n"),
  options: {
    table: { type: "string", value: "<name>", description: "A whole table" },
    view: { type: "string", value: "<name>", description: "A view, flattened to one row per item" },
    format: { type: "string", value: "<csv|json|ndjson>", description: "Output format (default csv)" },
    out: { type: "string", value: "<file|dir>", description: "Write here instead of stdout" },
    channel: { type: "string", value: "<alias|id>", description: "Channel for views" },
    video: { type: "string", value: "<id>", description: "Video for views" },
    from: { type: "string", value: "<day>", description: "First day, for daily views" },
    to: { type: "string", value: "<day>", description: "Last day, for daily views" },
    period: { type: "string", value: "<name>", description: "Period, such as lifetime or 28d" },
    metric: { type: "string", value: "<key>", description: "Metric of daily-history (default views)" },
    limit: { type: "string", value: "<n>", description: "Most rows of a table" },
  },
  async run(ctx) {
    const format = String(ctx.options.format ?? "csv");
    if (!(FORMATS as readonly string[]).includes(format))
      throw new CliError(`--format is one of ${FORMATS.join(", ")}`);
    const table = ctx.options.table as string | undefined;
    const view = ctx.options.view as string | undefined;
    if (!!table === !!view) throw new CliError("give one of --table or --view");
    if (view && !(VIEWS as readonly string[]).includes(view))
      throw new CliError(`--view is one of ${VIEWS.join(", ")}`);
    let limit: number | undefined;
    if (ctx.options.limit !== undefined) {
      limit = Number(ctx.options.limit);
      if (!Number.isInteger(limit) || limit < 1) throw new CliError("--limit takes a whole number");
    }
    if (!existsSync(ctx.dbPath)) throw new CliError(`no database at ${ctx.dbPath} (run init)`, ExitCode.database);
    const db = ctx.openDb({ readOnly: true });
    const rows = wrapDbErrors(() =>
      table
        ? tableRows(db, table, limit)
        : viewRows(db, view as ViewName, {
            channelId: defaultChannel(db, ctx),
            videoId: (ctx.options.video as string | undefined) ?? null,
            ...(ctx.options.from ? { from: String(ctx.options.from) } : {}),
            ...(ctx.options.to ? { to: String(ctx.options.to) } : {}),
            ...(ctx.options.period ? { period: String(ctx.options.period) } : {}),
            ...(ctx.options.metric ? { metric: String(ctx.options.metric) } : {}),
          }),
    );
    const out = ctx.options.out as string | undefined;
    if (!out) {
      if (ctx.json) ctx.out.json(rows);
      else {
        const text = formatRows(rows, format as Format);
        if (text) ctx.out.line(text.replace(/\n$/, ""));
      }
      ctx.out.debug(`${rows.length} rows`);
      return ExitCode.ok;
    }
    const file = await writeFile(formatRows(rows, format as Format), out, (table ?? view) as string, format as Format);
    ctx.out.error(`wrote ${rows.length} row${rows.length === 1 ? "" : "s"} to ${file}`);
    ctx.out.json({ file, rows: rows.length, format });
    return ExitCode.ok;
  },
});
