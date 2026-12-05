import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { DEFAULT_MAX_REQUESTS } from "../../core/capture/engine.ts";
import { mcpLaunch } from "../../mcp/launch.ts";
import { githubStars } from "../../server/github-stars.ts";
import { DEFAULT_PORT, startServer } from "../../server/server.ts";
import { defaultDashboardDir } from "../../server/static.ts";
import { ensureToken, generateToken } from "../../server/token.ts";
import { createCaptureService } from "../../service/capture-service.ts";
import { createLoginService } from "../../service/login-service.ts";
import { ProfileLock } from "../../service/profile-lock.ts";
import { createScheduler } from "../../service/scheduler.ts";
import { createSettingsService } from "../../service/settings-service.ts";
import { createSetupService } from "../../service/setup-service.ts";
import { reapStaleRuns } from "../../storage/active-run.ts";
import { openDatabase } from "../../storage/migrate.ts";
import { CliError, type CommandContext, ExitCode } from "../context.ts";
import { defineCommand } from "../registry.ts";
import { toolVersion } from "../version.ts";
import { modeOption } from "./capture.ts";
import { launchFolders } from "./mcp.ts";

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", '""', url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(cmd as string, args as string[], { stdio: "ignore", detached: true, windowsHide: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // Opening a browser is a convenience; the URL is printed either way.
  }
}

/** Default port of `serve --demo`, next to the real dashboard's so both can run side by side. */
export const DEMO_PORT = DEFAULT_PORT + 1;

const DEMO_REASONS = {
  missing: "first start",
  stale: "its dates end on an earlier day",
  version: "made by another version",
  unreadable: "the old one could not be read",
  forced: "--fresh",
} as const;

/** Options that make no sense with --demo: it has its own database and never captures. */
const NOT_WITH_DEMO = ["cdp", "mode", "chrome", "max-requests", "max-videos"] as const;

async function waitForStop(): Promise<void> {
  await new Promise<void>((done) => {
    const stop = () => {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      done();
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });
}

/**
 * `serve --demo`: the dashboard over the generated demo database in `<home>/demo/`, rebuilt first when needed. No
 * capture, sign-in, setup, settings or automatic capture service is created, the install token is not read or written,
 * and the real database is never opened.
 */
async function serveDemo(ctx: CommandContext, port: number, staticDir: string | null): Promise<number> {
  if (ctx.dbSet) throw new CliError("--demo uses its own database in <home>/demo/; leave out --db", ExitCode.usage);
  for (const o of NOT_WITH_DEMO)
    if (ctx.options[o] !== undefined) throw new CliError(`--demo never captures; leave out --${o}`, ExitCode.usage);
  mkdirSync(ctx.home, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(ctx.home, 0o700);
  const { ensureDemoDatabase } = await import("../../demo/build.ts");
  const built = await ensureDemoDatabase({
    home: ctx.home,
    toolVersion: toolVersion(),
    fresh: ctx.options.fresh === true,
    onBuild: (reason) => ctx.out.line(`Building the demo database (${DEMO_REASONS[reason]}), a few seconds...`),
  });
  const db = openDatabase(built.path);
  try {
    const server = await startServer({
      db,
      port,
      token: generateToken(),
      staticDir,
      version: toolVersion(),
      dashboardCapture: false,
      demo: true,
      githubStars: githubStars(),
      mcp: mcpLaunch({
        entry: process.argv[1],
        execPath: process.execPath,
        env: ctx.env,
        home: launchFolders(ctx).home,
        db: built.path,
      }),
    }).catch((e: NodeJS.ErrnoException) => {
      throw new CliError(`cannot listen on 127.0.0.1:${port}: ${e.code ?? e.message}`, ExitCode.failedTasks);
    });
    if (server.fellBack) ctx.out.line(`port ${server.requestedPort} is in use, using ${server.port} instead`);
    if (!staticDir) ctx.out.line("dashboard build not found: serving the API only (run `npm run build:dashboard`)");
    ctx.out.line(`plaudo-yt demo dashboard: ${server.url}`);
    ctx.out.line(`database: ${built.path} (made-up demo data, rebuilt each day)`);
    ctx.out.line("Press Ctrl+C to stop.");
    ctx.out.json({ url: server.url, port: server.port, db: built.path, dashboard: staticDir !== null, demo: true });
    if (ctx.options["no-open"] !== true) openBrowser(server.url);
    await waitForStop();
    await server.close();
  } finally {
    db.close();
  }
  ctx.out.line("stopped");
  return ExitCode.ok;
}

export default defineCommand({
  name: "serve",
  summary: "Start the local server and the dashboard on 127.0.0.1",
  usage:
    "serve [--port <n>] [--no-open] [--no-capture-button] [--no-auto-capture] [--dashboard <dir>] [--mode http|browser|auto] [--cdp <url>] [--chrome <path>]\n       plaudo-yt serve --demo [--fresh] [--port <n>] [--no-open] [--dashboard <dir>]",
  description: [
    `Serves the dashboard and its read API on http://127.0.0.1:<port>/ (default ${DEFAULT_PORT}; a free port is`,
    "used instead when that one is taken). Only this machine can connect. Stop with Ctrl+C.",
    "",
    "Capture now (the dashboard button, or POST /api/captures with the token) runs one capture at a time in this",
    "process, with the same limits and modes as `capture`: by default over plain HTTP with the session saved for the",
    "channel's profile, with no browser; without a saved session the run ends as needing a sign-in. The profile's",
    "Chrome is used only with --mode browser or auto, or the Chrome given with --cdp.",
    "",
    "Sign in (the dashboard button) does what `plaudo-yt login` does for a stored channel's own profile: it opens that",
    "profile's Chrome window on Studio, waits until you have signed in by hand, opens that channel's Studio page in the",
    "tool's own tab, and saves the session. Never while a capture runs on the same profile.",
    "",
    "With no channel yet, the dashboard shows the notice to accept and an Add your channel button, which signs a new",
    "channel in the same way (on profile main, or channel-<n> for a further channel) and starts a Full capture.",
    "--no-capture-button turns off all of these buttons; the dashboard then shows the commands.",
    "",
    "Auto-capture: while the server runs, it starts a Quick capture of each signed-in channel when its last finished",
    "capture is older than the interval in the Settings menu (every 6 hours by default; 12, 24 or off), one at a time,",
    "over plain HTTP with the saved session and never in a browser window. A channel whose automatic capture needs a",
    "sign-in waits until you sign in again; repeated failures make it wait longer, up to a day. Nothing runs before the",
    "notice is accepted. --no-auto-capture turns it off for this server.",
    "",
    `--demo serves made-up data instead, to look around before adding a channel: two invented channels from`,
    `<home>/demo/db.sqlite, on port ${DEMO_PORT} by default, beside a running dashboard. It never opens your database,`,
    "never captures and never signs in. The demo database is built in a few seconds on first start, and again when",
    "this tool's version changed or it was built on an earlier day, so its dates end today; --fresh builds it again.",
  ].join("\n"),
  options: {
    port: {
      type: "string",
      value: "<n>",
      description: `Port to listen on (default ${DEFAULT_PORT}, ${DEMO_PORT} with --demo)`,
    },
    "no-open": { type: "boolean", description: "Do not open the dashboard in the default browser" },
    demo: {
      type: "boolean",
      description: `Serve made-up demo data from <home>/demo/ (default port ${DEMO_PORT}); no captures, never your database`,
    },
    fresh: { type: "boolean", description: "With --demo: build the demo database again first" },
    "no-capture-button": {
      type: "boolean",
      description:
        "Hide the dashboard's Capture now, Sign in and Add your channel buttons and lock its Auto-capture setting; the dashboard shows the commands instead",
    },
    "no-auto-capture": {
      type: "boolean",
      description: "Run no automatic captures from this server, whatever the Auto-capture setting says",
    },
    dashboard: { type: "string", value: "<dir>", description: "Serve this dashboard build folder instead" },
    mode: {
      type: "string",
      value: "<mode>",
      description: "http (default), browser or auto for captures",
    },
    cdp: {
      type: "string",
      value: "<url>",
      description: "Capture through this running Chrome instead of the profile's own",
    },
    chrome: { type: "string", value: "<path>", description: "Google Chrome binary for captures" },
    "max-requests": {
      type: "string",
      value: "<n>",
      description: `Hard cap on requests per capture (default ${DEFAULT_MAX_REQUESTS})`,
    },
    "max-videos": {
      type: "string",
      value: "<n>",
      description:
        "Capture only the newest n videos per run, with no backfill of older ones (default: the preset decides)",
    },
  },
  async run(ctx) {
    const demo = ctx.options.demo === true;
    if (ctx.options.fresh === true && !demo) throw new CliError("--fresh only goes with --demo", ExitCode.usage);
    const portOpt = ctx.options.port as string | undefined;
    let port = demo ? DEMO_PORT : DEFAULT_PORT;
    if (portOpt !== undefined) {
      if (!/^\d{1,5}$/.test(portOpt) || Number(portOpt) > 65535)
        throw new CliError("--port must be a number from 0 to 65535");
      port = Number(portOpt);
    }
    let staticDir = defaultDashboardDir();
    const dirOpt = ctx.options.dashboard as string | undefined;
    if (dirOpt) {
      staticDir = resolve(dirOpt);
      if (!existsSync(join(staticDir, "index.html"))) throw new CliError(`no index.html in ${staticDir}`);
    }
    if (demo) return serveDemo(ctx, port, staticDir);
    const maxOpt = ctx.options["max-requests"] as string | undefined;
    const maxRequests = maxOpt === undefined ? DEFAULT_MAX_REQUESTS : Number(maxOpt);
    if (!Number.isInteger(maxRequests) || maxRequests < 1)
      throw new CliError("--max-requests takes a whole number of at least 1");
    const videosOpt = ctx.options["max-videos"] as string | undefined;
    const maxVideos = videosOpt === undefined ? undefined : Number(videosOpt);
    if (maxVideos !== undefined && (!Number.isInteger(maxVideos) || maxVideos < 1))
      throw new CliError("--max-videos takes a whole number of at least 1");
    const mode = modeOption(ctx);
    mkdirSync(ctx.home, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") chmodSync(ctx.home, 0o700);
    const db = ctx.openDb();
    for (const id of reapStaleRuns(db))
      ctx.out.error(
        `run ${id} was left running by a process that stopped; marked failed. Continue with: plaudo-yt capture --resume ${id}`,
      );
    const token = ensureToken(ctx.home);
    const lock = new ProfileLock(ctx.home);
    const capture = createCaptureService({
      lock,
      db,
      home: ctx.home,
      profile: ctx.profile,
      toolVersion: toolVersion(),
      cdpUrl: (ctx.options.cdp as string | undefined) ?? null,
      mode,
      ...(ctx.fetch ? { fetch: ctx.fetch } : {}),
      chromePath: (ctx.options.chrome as string | undefined) ?? null,
      env: ctx.env,
      maxRequests,
      ...(maxVideos === undefined ? {} : { maxVideos }),
      onEvent: (runId, e) => {
        if (e.type === "run") ctx.out.error(`capture run ${runId} started (preset ${e.scope.preset})`);
        else if (e.type === "stop") ctx.out.error(`capture run ${runId} stopping: ${e.message}`);
      },
    });
    const login = createLoginService({
      db,
      home: ctx.home,
      profile: ctx.profile,
      lock,
      activeCaptureRun: () => capture.activeRunId,
      chromePath: (ctx.options.chrome as string | undefined) ?? null,
      env: ctx.env,
      ...(ctx.fetch ? { fetch: ctx.fetch } : {}),
      ...(ctx.attach ? { attach: ctx.attach } : {}),
      onState: (s) => {
        if (s.state === "waiting" || s.state === "saving") return;
        const which = s.newChannel && s.state !== "done" ? "a new channel" : `channel ${s.channelId}`;
        ctx.out.error(`sign-in for ${which}: ${s.state === "opening" ? "started" : s.state.replace("_", " ")}`);
      },
    });
    const setup = createSetupService({ db, home: ctx.home, toolVersion: toolVersion() });
    const scheduler = createScheduler({
      db,
      home: ctx.home,
      capture,
      enabled: ctx.options["no-auto-capture"] !== true,
      onStart: (channelId, runId) => ctx.out.error(`automatic capture of channel ${channelId}: run ${runId}`),
    });
    const settings = createSettingsService({ home: ctx.home, scheduler });
    const server = await startServer({
      db,
      port,
      token,
      staticDir,
      version: toolVersion(),
      capture,
      login,
      setup,
      settings,
      dashboardCapture: ctx.options["no-capture-button"] !== true,
      githubStars: githubStars(),
      mcp: mcpLaunch({ entry: process.argv[1], execPath: process.execPath, env: ctx.env, ...launchFolders(ctx) }),
    }).catch((e: NodeJS.ErrnoException) => {
      throw new CliError(`cannot listen on 127.0.0.1:${port}: ${e.code ?? e.message}`, ExitCode.failedTasks);
    });
    if (server.fellBack) ctx.out.line(`port ${server.requestedPort} is in use, using ${server.port} instead`);
    if (!staticDir) ctx.out.line("dashboard build not found: serving the API only (run `npm run build:dashboard`)");
    ctx.out.line(`plaudo-yt dashboard: ${server.url}`);
    ctx.out.line(`database: ${ctx.dbPath}`);
    ctx.out.line("Press Ctrl+C to stop.");
    ctx.out.json({ url: server.url, port: server.port, db: ctx.dbPath, dashboard: staticDir !== null });
    if (ctx.options["no-open"] !== true) openBrowser(server.url);
    scheduler.start();
    await waitForStop();
    if (capture.activeRunId !== null) ctx.out.error(`cancelling capture run ${capture.activeRunId}`);
    if (login.activeLoginId !== null) ctx.out.error("cancelling the sign-in in progress");
    scheduler.stop();
    await login.close();
    await capture.close();
    await server.close();
    ctx.out.line("stopped");
    return ExitCode.ok;
  },
});
