import { chmodSync, mkdirSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { ChromeNotFoundError, chromeVersion, findChrome } from "../../core/browser/chrome.ts";
import { readConfig } from "../../core/browser/profile.ts";
import { recordTermsAcceptance, termsNotice, termsState } from "../../core/browser/terms.ts";
import { ensureToken } from "../../server/token.ts";
import { CliError, ExitCode, wrapDbErrors } from "../context.ts";
import { formatNotice, MAKER } from "../notice-format.ts";
import { defineCommand } from "../registry.ts";
import { toolVersion } from "../version.ts";

async function askYes(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question(question)).trim().toLowerCase() === "yes";
  } finally {
    rl.close();
  }
}

export default defineCommand({
  name: "init",
  summary: "Create the data folder, the database and the token, and accept the Terms-of-Service notice",
  usage: "init [--chrome <path>] [--yes]",
  description:
    "Shows TERMS-NOTICE.md and asks you to type yes once. --yes accepts without asking, for scripts that already showed the notice.",
  options: {
    chrome: { type: "string", value: "<path>", description: "Google Chrome binary to use for this data folder" },
    yes: { type: "boolean", short: "y", description: "Accept the notice without asking" },
  },
  async run(ctx) {
    mkdirSync(ctx.home, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") chmodSync(ctx.home, 0o700);
    const notice = termsNotice();
    const config = readConfig(ctx.home);
    const already = !!config.termsAcceptedAt && config.termsSha256 === notice.sha256;

    let chromePath: string | null = null;
    try {
      chromePath = findChrome({
        explicit: (ctx.options.chrome as string | undefined) ?? config.chromePath ?? null,
        env: ctx.env,
      });
    } catch (e) {
      if (!(e instanceof ChromeNotFoundError)) throw e;
      if (ctx.options.chrome) throw new CliError(e.message, ExitCode.chrome);
      ctx.out.error(`warning: ${e.message}`);
    }

    if (!already) {
      if (termsState(ctx.home) === "changed")
        ctx.out.error("The notice changed since you accepted it. Read the new text and accept it again.\n");
      const tty = process.stderr.isTTY === true && process.stdin.isTTY === true;
      ctx.out.error(
        tty
          ? formatNotice(notice.text, {
              width: process.stderr.columns ?? 80,
              color: !ctx.env.NO_COLOR,
              version: toolVersion(),
            })
          : notice.text.trimEnd(),
      );
      ctx.out.error("");
      if (ctx.options.yes !== true) {
        if (!process.stdin.isTTY)
          throw new CliError("not a terminal: read TERMS-NOTICE.md and run `plaudo-yt init --yes` to accept it");
        if (!(await askYes(`${tty ? "  " : ""}Type "yes" to accept: `)))
          throw new CliError("notice not accepted; nothing was set up");
      }
    }
    const acceptedAt = already ? (config.termsAcceptedAt as string) : new Date().toISOString();
    const db = ctx.openDb();
    wrapDbErrors(() =>
      recordTermsAcceptance(ctx.home, db, {
        acceptedAt,
        toolVersion: toolVersion(),
        chromePath: ctx.options.chrome ? chromePath : null,
      }),
    );
    ensureToken(ctx.home);
    const version = chromePath ? await chromeVersion(chromePath) : null;
    ctx.out.line(`data folder  ${ctx.home}`);
    ctx.out.line(`database     ${ctx.dbPath}`);
    ctx.out.line(`chrome       ${chromePath ? `${chromePath}${version ? ` (${version})` : ""}` : "not found"}`);
    ctx.out.line(`notice       accepted ${acceptedAt}`);
    ctx.out.line("");
    ctx.out.line("Next: plaudo-yt login");
    ctx.out.line("");
    ctx.out.line(`Made by ${MAKER.handle} · ${MAKER.site}`);
    ctx.out.json({
      ok: true,
      home: ctx.home,
      database: ctx.dbPath,
      chrome: chromePath,
      chromeVersion: version,
      termsAcceptedAt: acceptedAt,
      alreadyAccepted: already,
    });
    return ExitCode.ok;
  },
});
