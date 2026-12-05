import type { SetupAnswer } from "./api.ts";
import type { RunDeps } from "./capture-run.ts";

/**
 * The first-run steps the page can take: read the notice with its state, and accept it on the user's click. Both go
 * through a one-time nonce, as captures and sign-ins do. No React and no DOM here, so the root suite tests it.
 */

export type NoticeBlock = { kind: "heading" | "text"; text: string };

/** The notice's Markdown as plain blocks: `#` lines become headings, other paragraphs text. Nothing becomes HTML. */
export function noticeParagraphs(markdown: string): NoticeBlock[] {
  return markdown
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const heading = /^#{1,6}\s+(.*)$/.exec(p);
      return heading ? { kind: "heading" as const, text: heading[1] as string } : { kind: "text" as const, text: p };
    });
}

/** The notice as the server ships it and whether this data folder accepted it. */
export async function loadSetup(deps: Pick<RunDeps, "getJson" | "postJson">): Promise<SetupAnswer> {
  const { nonce } = await deps.postJson<{ nonce: string }>("/api/capture/nonce", {});
  return await deps.getJson<SetupAnswer>("/api/setup", { "X-Capture-Nonce": nonce });
}

/** Records the notice the page showed (by its hash) as accepted, then refreshes every view. */
export async function acceptNotice(deps: Pick<RunDeps, "postJson" | "invalidate">, sha256: string): Promise<void> {
  const { nonce } = await deps.postJson<{ nonce: string }>("/api/capture/nonce", {});
  await deps.postJson("/api/setup/terms", { sha256 }, { "X-Capture-Nonce": nonce });
  deps.invalidate();
}
