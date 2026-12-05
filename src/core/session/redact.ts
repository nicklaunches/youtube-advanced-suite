export const REDACTED = "[redacted]";

/** Replaces every occurrence of each secret (cookie values, computed headers) in a text meant for a person or a log. */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const s of [...secrets].filter((x) => x.length >= 4).sort((a, b) => b.length - a.length))
    out = out.split(s).join(REDACTED);
  return out;
}

/** An error safe to show: the message with secrets removed, no cause, no stack beyond the message. */
export function safeError(message: string, secrets: readonly string[]): Error {
  const e = new Error(redactSecrets(message, secrets));
  e.stack = `Error: ${e.message}`;
  return e;
}
