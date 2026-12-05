export type CsvCell = string | number | null | undefined;

function cell(v: CsvCell): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  const guarded = /^[=+\-@\t\r]/.test(s) && typeof v === "string" ? `'${s}` : s;
  return /[",\n\r]/.test(guarded) ? `"${guarded.replaceAll('"', '""')}"` : guarded;
}

/** Arrays of cells (then `columns` are the header labels) or objects keyed by column. */
export type CsvRows = CsvCell[][] | Record<string, CsvCell>[];

export type CsvColumn = string | { key: string; label: string };

const colKey = (c: CsvColumn) => (typeof c === "string" ? c : c.key);
const colLabel = (c: CsvColumn) => (typeof c === "string" ? c : c.label);

/** Header and body of a CSV file, from array rows or from object rows. */
export function toCsvTable(rows: CsvRows, columns?: CsvColumn[]): { header: string[]; body: CsvCell[][] } {
  const first = rows[0];
  if (Array.isArray(first) || (!first && columns)) {
    return { header: (columns ?? []).map(colLabel), body: rows as CsvCell[][] };
  }
  const objects = rows as Record<string, CsvCell>[];
  const cols = columns ?? Object.keys(objects[0] ?? {});
  return { header: cols.map(colLabel), body: objects.map((r) => cols.map((c) => r[colKey(c)])) };
}

export function toCsv(header: string[], rows: CsvCell[][]): string {
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}
