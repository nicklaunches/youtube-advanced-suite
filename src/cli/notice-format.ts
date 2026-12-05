/** Who makes the tool, for the terminal banner and the dashboard footer. */
export const MAKER = { site: "nicklaunches.com", handle: "@nicklaunches", x: "https://x.com/nicklaunches" } as const;

export interface NoticeFormat {
  /** Terminal width; a command in backticks is never split across lines, and the text is wrapped to at most 88 columns inside it. */
  width: number;
  /** ANSI styles. Without them the layout is the same in plain characters. */
  color: boolean;
  version: string;
}

const MAX_WIDTH = 88;
const INDENT = "  ";

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  const joined = text.replace(/`[^`]+`/g, (span) => span.replace(/ /g, "\u00a0"));
  for (const word of joined.split(/[ \n\t]+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.map((l) => l.replaceAll("\u00a0", " "));
}

/**
 * The notice for a terminal: a banner, headings set apart, paragraphs wrapped to the window. Every word of the notice
 * stays; only Markdown's `#` marks go, and with colour the backticks around commands.
 */
export function formatNotice(markdown: string, format: NoticeFormat): string {
  const c = format.color;
  const bold = (s: string) => (c ? `\x1b[1m${s}\x1b[22m` : s);
  const dim = (s: string) => (c ? `\x1b[2m${s}\x1b[22m` : s);
  const accent = (s: string) => (c ? `\x1b[36m${s}\x1b[39m` : s);
  const code = (s: string) => (c ? s.replace(/`([^`]+)`/g, (_, t: string) => accent(t)) : s);
  const width = Math.max(40, Math.min(format.width, MAX_WIDTH + INDENT.length)) - INDENT.length;
  const rule = dim("─".repeat(width));

  const out: string[] = [
    "",
    `${INDENT}${bold("plaudo-yt")} ${dim(format.version)}`,
    `${INDENT}${dim(`${MAKER.site} · ${MAKER.handle}`)}`,
    `${INDENT}${rule}`,
  ];
  for (const block of markdown.trim().split(/\n{2,}/)) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(block.trim());
    out.push("");
    if (heading) {
      const text = heading[2] as string;
      out.push(`${INDENT}${heading[1] === "#" ? bold(text.toUpperCase()) : bold(accent(text))}`);
    } else for (const line of wrap(block, width)) out.push(`${INDENT}${code(line)}`);
  }
  out.push("", `${INDENT}${rule}`);
  return out.join("\n");
}
