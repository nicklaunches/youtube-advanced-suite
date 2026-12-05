import { existsSync, rmSync } from "node:fs";
import { profileLockPid, runningBrowser } from "../../core/browser/launch.ts";
import { ProfileError, profilePaths } from "../../core/browser/profile.ts";
import { deleteSessionFile, sessionPaths } from "../../core/session/store.ts";
import { CliError, ExitCode } from "../context.ts";
import { defineCommand } from "../registry.ts";

export default defineCommand({
  name: "logout",
  summary: "Delete the profile's saved session file (and with --purge its Chrome profile)",
  usage: "logout [--profile <name>] [--purge]",
  description: [
    "Deletes <home>/profiles/<name>/session.json, so captures of that profile can no longer run over plain HTTP.",
    "--purge also deletes the profile's Chrome data, which signs the tool's Chrome window out. The Google session",
    "itself stays valid until you sign out of it: to end it everywhere, sign out in Google's account settings.",
  ].join("\n"),
  options: {
    purge: { type: "boolean", description: "Also delete the profile's Chrome data folder" },
  },
  async run(ctx) {
    let paths: ReturnType<typeof profilePaths>;
    try {
      paths = profilePaths(ctx.home, ctx.profile);
    } catch (e) {
      if (e instanceof ProfileError) throw new CliError(e.message);
      throw e;
    }
    const purge = ctx.options.purge === true;
    if (purge && ((await runningBrowser(paths)) || profileLockPid(paths.userDataDir)))
      throw new CliError(
        `the Chrome window of profile ${ctx.profile} is open; close it, then run logout again`,
        ExitCode.chrome,
      );
    const removed = deleteSessionFile(ctx.home, ctx.profile);
    ctx.out.line(
      removed
        ? `session deleted: ${sessionPaths(ctx.home, ctx.profile).file}`
        : `profile ${ctx.profile} had no saved session`,
    );
    let purged = false;
    if (purge && existsSync(paths.dir)) {
      rmSync(paths.dir, { recursive: true, force: true });
      purged = true;
      ctx.out.line(`profile folder deleted: ${paths.dir}`);
    }
    ctx.out.json({ ok: true, profile: ctx.profile, sessionDeleted: removed, profilePurged: purged });
    return ExitCode.ok;
  },
});
