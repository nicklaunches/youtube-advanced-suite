import { reparse } from "../../storage/ingest.ts";
import { CliError, ExitCode, wrapDbErrors } from "../context.ts";
import { defineCommand } from "../registry.ts";

export default defineCommand({
  name: "reparse",
  summary: "Run the current parsers over stored raw payloads and rebuild the derived rows",
  usage: "reparse (--run <id> | --all | --stale)",
  options: {
    run: { type: "string", value: "<id>", description: "Only the payloads of this run" },
    all: { type: "boolean", description: "Every stored payload" },
    stale: { type: "boolean", description: "Only payloads last read by an older parser version" },
  },
  run(ctx) {
    const { run, all, stale } = ctx.options;
    const chosen = [run !== undefined, all === true, stale === true].filter(Boolean).length;
    if (chosen !== 1) throw new CliError("choose one of --run <id>, --all or --stale");
    let runId: number | undefined;
    if (typeof run === "string") {
      runId = Number(run);
      if (!Number.isInteger(runId) || runId < 1) throw new CliError(`not a run id: ${run}`);
    }
    const db = ctx.openDb();
    const r = wrapDbErrors(() => reparse(db, runId !== undefined ? { runId } : { staleOnly: stale === true }));
    ctx.out.json(r);
    ctx.out.line(`reparsed ${r.payloads} payload${r.payloads === 1 ? "" : "s"}`);
    for (const [k, n] of Object.entries(r.counts)) if (n) ctx.out.line(`  ${k}: ${n} rows`);
    for (const e of r.errors.slice(0, 20)) ctx.out.error(`payload ${e.rawId} ${e.key}: ${e.message}`);
    if (r.errors.length > 20) ctx.out.error(`... and ${r.errors.length - 20} more parse errors`);
    return r.errors.length ? ExitCode.failedTasks : ExitCode.ok;
  },
});
