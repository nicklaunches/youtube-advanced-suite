import { existsSync } from "node:fs";
import { migrate, SCHEMA_VERSION } from "../../storage/migrate.ts";
import { dbStats } from "../../storage/queries.ts";
import { CliError, ExitCode, wrapDbErrors } from "../context.ts";
import { defineCommand } from "../registry.ts";

const fmtBytes = (n: number | null) =>
  n === null
    ? "n/a"
    : n < 1024
      ? `${n} B`
      : n < 1048576
        ? `${(n / 1024).toFixed(1)} KiB`
        : `${(n / 1048576).toFixed(1)} MiB`;

export default defineCommand({
  name: "db",
  summary: "Database helpers: path, migrate, stats",
  usage: "db <path|migrate|stats>",
  description: [
    "path     Print the database file path.",
    "migrate  Create the database or bring it to the current schema (a copy is kept as <file>.bak-<version>).",
    "stats    Row counts, size, covered days and the last run.",
  ].join("\n"),
  run(ctx) {
    const sub = ctx.args[0];
    if (sub === "path") {
      ctx.out.line(ctx.dbPath);
      ctx.out.json({ path: ctx.dbPath, exists: existsSync(ctx.dbPath) });
      return ExitCode.ok;
    }
    if (sub === "migrate") {
      const db = ctx.openDb({ migrate: false });
      const r = wrapDbErrors(() => migrate(db));
      if (r.applied.length)
        ctx.out.line(`migrated ${ctx.dbPath} from schema ${r.from} to ${r.to}: ${r.applied.join(", ")}`);
      else ctx.out.line(`${ctx.dbPath} is on schema ${r.to}, nothing to do`);
      if (r.backup) ctx.out.line(`backup: ${r.backup}`);
      ctx.out.json(r);
      return ExitCode.ok;
    }
    if (sub === "stats") {
      if (!existsSync(ctx.dbPath))
        throw new CliError(
          `no database at ${ctx.dbPath} (run \`plaudo-yt db migrate\` or \`plaudo-yt init\`)`,
          ExitCode.database,
        );
      const db = ctx.openDb({ readOnly: true });
      const s = wrapDbErrors(() => dbStats(db));
      ctx.out.json({ ...s, toolSchemaVersion: SCHEMA_VERSION });
      ctx.out.line(`database  ${s.path}`);
      ctx.out.line(
        `schema    ${s.schemaVersion}${s.schemaVersion < SCHEMA_VERSION ? ` (current is ${SCHEMA_VERSION}, run \`db migrate\`)` : ""}`,
      );
      ctx.out.line(
        `size      ${fmtBytes(s.sizeBytes)} (raw payloads ${fmtBytes(s.rawBytes.compressed)} compressed, ${fmtBytes(s.rawBytes.uncompressed)} as received)`,
      );
      ctx.out.line(`days      ${s.firstDay && s.lastDay ? `${s.firstDay} to ${s.lastDay}` : "none"}`);
      ctx.out.line(
        `last run  ${s.lastRun ? `#${s.lastRun.id} ${s.lastRun.status}, started ${s.lastRun.startedAt}` : "none"}`,
      );
      ctx.out.line("");
      const width = Math.max(...Object.keys(s.rows).map((k) => k.length));
      for (const [table, n] of Object.entries(s.rows)) ctx.out.line(`  ${table.padEnd(width)}  ${n}`);
      return ExitCode.ok;
    }
    throw new CliError(sub ? `unknown db subcommand: ${sub}` : "usage: plaudo-yt db <path|migrate|stats>");
  },
});
