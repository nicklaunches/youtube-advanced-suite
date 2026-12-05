/**
 * Reads the node indexes that Studio names in an HTTP 400 answer to an unknown enum name, e.g.
 * "Invalid value at 'nodes[1].value.query.dimensions[0].type' (...), \"NOT_A_NAME\"".
 * Returns an empty map for a 400 that names no node (an invalid combination, for example).
 */
export function invalidNodeIndexes(json: unknown): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const add = (field: string, message: string) => {
    const m = /nodes\[(\d+)\]/.exec(field);
    if (!m) return;
    const i = Number(m[1]);
    out.set(i, [...(out.get(i) ?? []), message]);
  };
  const error = (json as { error?: { message?: unknown; details?: unknown } } | undefined)?.error;
  if (!error) return out;
  if (Array.isArray(error.details)) {
    for (const d of error.details) {
      const violations = (d as { fieldViolations?: unknown }).fieldViolations;
      if (!Array.isArray(violations)) continue;
      for (const v of violations) {
        const field = String((v as { field?: unknown }).field ?? "");
        add(field, String((v as { description?: unknown }).description ?? field));
      }
    }
  }
  if (!out.size && typeof error.message === "string") {
    for (const line of error.message.split("\n")) add(line, line);
  }
  return out;
}

export function errorMessage(json: unknown): string {
  const e = (json as { error?: { message?: unknown; status?: unknown } } | undefined)?.error;
  if (!e) return "";
  return [e.status, e.message].filter((x) => typeof x === "string" && x).join(": ");
}
