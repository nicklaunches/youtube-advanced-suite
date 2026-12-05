import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { ChromeNotFoundError, chromeVersion, findChrome } from "../../core/browser/chrome.ts";
import { cdpVersion, runningBrowser } from "../../core/browser/launch.ts";
import { ProfileError, profilePaths, readConfig } from "../../core/browser/profile.ts";
import { termsState } from "../../core/browser/terms.ts";
import { SignedOutError } from "../../core/browser/transport.ts";
import { metricsFor } from "../../core/capture/presets.ts";
import { CATALOG_DIMENSIONS, CATALOG_METRICS, COMPATIBLE_METRICS, PROBED_METRICS } from "../../core/catalog/index.ts";
import { connectStudio, resolveMode, type StudioConnection } from "../../core/connect.ts";
import { dateRange, type QuerySpec } from "../../core/query/builder.ts";
import { JoinClient } from "../../core/query/client.ts";
import { SavedSession, SessionFileError, sessionExists } from "../../core/session/store.ts";
import { addDays, localDay } from "../../core/util/dates.ts";
import { SCHEMA_VERSION } from "../../storage/migrate.ts";
import { dbStats } from "../../storage/queries.ts";
import { ExitCode } from "../context.ts";
import { defineCommand } from "../registry.ts";
import { modeOption } from "./capture.ts";
import { browserError } from "./login.ts";

type Level = "ok" | "warn" | "fail" | "skip";
interface Check {
  name: string;
  level: Level;
  detail: string;
}

/** A short fingerprint of the bundled catalog and compatibility table, to tell builds apart in bug reports. */
export function catalogVersion(): { id: string; metrics: number; dimensions: number; probedMetrics: number } {
  const h = createHash("sha256")
    .update(JSON.stringify([CATALOG_METRICS, CATALOG_DIMENSIONS, PROBED_METRICS, COMPATIBLE_METRICS]))
    .digest("hex");
  return {
    id: h.slice(0, 12),
    metrics: CATALOG_METRICS.length,
    dimensions: CATALOG_DIMENSIONS.length,
    probedMetrics: PROBED_METRICS.length,
  };
}

const MARK: Record<Level, string> = { ok: "ok  ", warn: "warn", fail: "FAIL", skip: "skip" };

export default defineCommand({
  name: "doctor",
  summary: "Check Chrome, the profile, the sign-in, the database and the catalog, and say what is wrong",
  usage: "doctor [--live] [--mode http|browser|auto] [--cdp <url>]",
  description:
    "Without --live it only looks: it never starts Chrome. --live checks the sign-in and sends one small query, the channel's totals for the last 7 days: over plain HTTP with the saved session (no browser; without one it reports the missing sign-in), or with --mode browser from the profile's Chrome (started if needed) or the Chrome given with --cdp.",
  options: {
    live: { type: "boolean", description: "Check the sign-in and send one real query" },
    mode: {
      type: "string",
      value: "<mode>",
      description: "http, browser or auto for --live (default http)",
    },
    cdp: { type: "string", value: "<url>", description: "Use this running Chrome instead of the profile's own" },
    chrome: { type: "string", value: "<path>", description: "Google Chrome binary" },
  },
  async run(ctx) {
    const checks: Check[] = [];
    const add = (name: string, level: Level, detail: string) => checks.push({ name, level, detail });
    const config = readConfig(ctx.home);
    const cdp = ctx.options.cdp as string | undefined;

    const homeOk = existsSync(ctx.home);
    add("data folder", homeOk ? "ok" : "fail", homeOk ? ctx.home : `${ctx.home} does not exist (run init)`);
    const terms = termsState(ctx.home);
    add(
      "notice",
      terms === "accepted" ? "ok" : "fail",
      terms === "accepted"
        ? "accepted"
        : terms === "changed"
          ? "changed since you accepted it (run init)"
          : "not accepted (run init)",
    );

    try {
      const chrome = findChrome({
        explicit: (ctx.options.chrome as string | undefined) ?? config.chromePath ?? null,
        env: ctx.env,
      });
      const v = await chromeVersion(chrome);
      add("chrome", "ok", `${chrome}${v ? ` (${v})` : ""}`);
    } catch (e) {
      if (!(e instanceof ChromeNotFoundError)) throw e;
      let saved = false;
      try {
        saved = sessionExists(ctx.home, ctx.profile);
      } catch {
        saved = false;
      }
      add("chrome", cdp || saved ? "warn" : "fail", e.message);
    }

    let profileRunning = false;
    try {
      const paths = profilePaths(ctx.home, ctx.profile);
      const running = await runningBrowser(paths);
      profileRunning = !!running;
      const created = existsSync(paths.userDataDir);
      const saved = sessionExists(ctx.home, ctx.profile);
      add(
        "profile",
        created || saved ? "ok" : "warn",
        `${ctx.profile}: ${created ? "Chrome profile created" : saved ? "no Chrome profile (not needed for http mode)" : "not created yet (run login)"}; ${running ? `Chrome running on port ${running.state.port}` : "Chrome not running"}`,
      );
    } catch (e) {
      if (!(e instanceof ProfileError)) throw e;
      add("profile", "fail", e.message);
    }

    const ago = (iso: string | null) => {
      if (!iso) return "never";
      const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
      return m < 120 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
    };
    let session: SavedSession | null = null;
    try {
      session = SavedSession.load(ctx.home, ctx.profile);
      if (!session) add("session", "warn", "no saved session (run login); captures need it");
      else {
        const s = session.summary();
        const open = process.platform !== "win32" && (statSync(session.file).mode & 0o077) !== 0;
        add(
          "session",
          !s.canSign || open ? "fail" : "ok",
          `${session.file} (${open ? "readable by other users: run chmod 600 on it" : "owner-only"}), saved ${ago(s.savedAt)}, last rotation ${ago(s.rotatedAt)}, ${s.cookies} cookies, channel ${s.channels.join(", ") || "none"}${s.canSign ? "" : "; the sign-in cookie is missing or expired (run login)"}${s.signingCookiesExpire ? `; sign-in cookies expire ${s.signingCookiesExpire.slice(0, 10)}` : ""}`,
        );
      }
    } catch (e) {
      if (e instanceof SessionFileError) add("session", "fail", e.message);
      else if (!(e instanceof ProfileError)) throw e;
    }

    let channelCount = 0;
    if (existsSync(ctx.dbPath)) {
      try {
        const db = ctx.openDb({ readOnly: true, migrate: false });
        const s = dbStats(db);
        channelCount = s.rows.channels;
        add(
          "database",
          s.schemaVersion === SCHEMA_VERSION ? "ok" : "warn",
          `${ctx.dbPath}, schema ${s.schemaVersion}${s.schemaVersion < SCHEMA_VERSION ? ` (current ${SCHEMA_VERSION}: run db migrate)` : ""}, ${s.rows.channels} channel(s), ${s.rows.videos} video(s), days ${s.firstDay ?? "none"} to ${s.lastDay ?? "none"}`,
        );
      } catch (e) {
        add("database", "fail", `${ctx.dbPath}: ${e instanceof Error ? e.message : String(e)}`);
      }
    } else add("database", "fail", `${ctx.dbPath} does not exist (run init)`);

    const cat = catalogVersion();
    add(
      "catalog",
      "ok",
      `${cat.id}: ${cat.metrics} metrics, ${cat.dimensions} dimensions, ${cat.probedMetrics} probed`,
    );

    let signedOut = false;
    const wantsMode = modeOption(ctx);
    if (ctx.options.live !== true) {
      if (cdp) {
        const v = await cdpVersion(cdp, 3000).catch(() => null);
        add("cdp", v ? "ok" : "fail", v ? `${cdp} answers` : `${cdp} does not answer`);
      }
      const startsChrome = !profileRunning && !cdp && (wantsMode === "browser" || wantsMode === "auto");
      add("sign-in", "skip", `run doctor --live to check${startsChrome ? " (it starts the profile's Chrome)" : ""}`);
    } else {
      let attached: StudioConnection | null = null;
      try {
        const options = {
          home: ctx.home,
          profile: ctx.profile,
          mode: wantsMode,
          cdpUrl: cdp ?? null,
          chromePath: (ctx.options.chrome as string | undefined) ?? null,
          env: ctx.env,
          ...(ctx.fetch ? { fetch: ctx.fetch } : {}),
        };
        const mode = resolveMode(options);
        attached = await connectStudio(options);
        add("mode", "ok", mode === "http" ? "http (saved session, no browser)" : mode);
        const state = await attached.identify();
        if (state.state !== "signed_in") {
          signedOut = state.state === "signed_out";
          add(
            "sign-in",
            "fail",
            state.state === "signed_out" ? "signed out (run login)" : `Studio not shown (tab on ${state.host})`,
          );
        } else {
          const id = state.identity;
          add("sign-in", "ok", `${id.channelTitle ?? "(name not shown)"} [${id.channelId}]`);
          const transport = attached.transport(id.channelId);
          await transport.prepare?.();
          const today = localDay();
          const spec: QuerySpec = {
            id: "doctor:totals:7d",
            dimensions: [],
            metrics: metricsFor([]).slice(0, 4),
            range: dateRange(addDays(today, -6), today),
          };
          const t0 = Date.now();
          const [o] = await new JoinClient({ transport, concurrency: 1, transientRetries: 0 }).run([spec]);
          const ms = Date.now() - t0;
          if (o?.status === "ok" || o?.status === "empty")
            add("live query", "ok", `channel totals for 7 days answered in ${ms} ms (${o.status})`);
          else {
            signedOut = o?.error?.code === "signed_out";
            add(
              "live query",
              "fail",
              `${o?.status ?? "no answer"}: ${o?.error?.code ?? ""} ${o?.error?.message ?? ""}`.trim(),
            );
          }
        }
      } catch (e) {
        if (e instanceof SignedOutError) {
          signedOut = true;
          add("sign-in", "fail", e.message);
        } else {
          const be = browserError(e);
          add("browser", "fail", be ? be.message : e instanceof Error ? e.message : String(e));
        }
      } finally {
        await attached?.release();
      }
    }
    if (!channelCount) add("channels", "warn", "no channel stored yet (run login)");

    for (const c of checks) ctx.out.line(`${MARK[c.level]}  ${c.name.padEnd(11)} ${c.detail}`);
    const failed = checks.filter((c) => c.level === "fail");
    ctx.out.json({ ok: failed.length === 0, catalog: cat, checks });
    if (signedOut) return ExitCode.signedOut;
    return failed.length ? ExitCode.failedTasks : ExitCode.ok;
  },
});
