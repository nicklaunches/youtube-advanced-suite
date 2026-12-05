export interface HighlightPart {
  text: string;
  match: boolean;
}

function normalise(query: string): string {
  return query.trim().toLowerCase();
}

/** The options whose label holds the query, case-insensitive, in their original order; all of them for a blank query. */
export function filterOptions<T extends { label: string }>(options: readonly T[], query: string): T[] {
  const q = normalise(query);
  return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : [...options];
}

/** Splits a label around the first case-insensitive match of the query, keeping the label's own case. */
export function highlightParts(label: string, query: string): HighlightPart[] {
  const q = normalise(query);
  const lower = label.toLowerCase();
  // Lower-casing can change the length of some characters; then the indices would not line up with the label.
  const at = q && lower.length === label.length ? lower.indexOf(q) : -1;
  if (at < 0) return [{ text: label, match: false }];
  const parts: HighlightPart[] = [];
  if (at > 0) parts.push({ text: label.slice(0, at), match: false });
  parts.push({ text: label.slice(at, at + q.length), match: true });
  if (at + q.length < label.length) parts.push({ text: label.slice(at + q.length), match: false });
  return parts;
}

/**
 * The active row after a navigation key, clamped to the list (no wrapping); -1 for an empty list. Null for a key that
 * does not move the active row, so the caller leaves its default action alone.
 */
export function nextActiveIndex(current: number, key: string, count: number): number | null {
  const last = count - 1;
  switch (key) {
    case "ArrowDown":
      return count ? Math.min(last, Math.max(0, current + 1)) : -1;
    case "ArrowUp":
      return count ? Math.max(0, Math.min(last, current - 1)) : -1;
    case "Home":
      return count ? 0 : -1;
    case "End":
      return last;
    default:
      return null;
  }
}

/** The row that is active when the list opens: the current value, or the first row. */
export function initialActiveIndex(options: readonly { value: string }[], value: string | null | undefined): number {
  if (!options.length) return -1;
  return Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
}

/** The list's scrollTop that brings a row fully into view, moving as little as possible. */
export function scrollTopFor(rowTop: number, rowHeight: number, scrollTop: number, viewHeight: number): number {
  if (rowTop < scrollTop) return rowTop;
  if (rowTop + rowHeight > scrollTop + viewHeight) return Math.max(0, rowTop + rowHeight - viewHeight);
  return scrollTop;
}
