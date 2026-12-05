import { formatCompactCount, formatNumber } from "./format.ts";

export const REPO_URL = "https://github.com/nicklaunches/youtube-advanced-suite";

/** The GitHub link's accessible name and tooltip; without a count it names the repository only. */
export function githubLabel(stars: number | null | undefined): string {
  if (stars === null || stars === undefined) return "plaudo-yt on GitHub";
  return `Star plaudo-yt on GitHub, ${formatNumber(stars)} ${stars === 1 ? "star" : "stars"}`;
}

/** The count beside the mark, or null to show the mark alone. */
export function githubCountText(stars: number | null | undefined): string | null {
  return stars === null || stars === undefined ? null : formatCompactCount(stars);
}
