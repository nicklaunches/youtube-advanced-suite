/**
 * What to do with the tool's own tab when it is done. Closing the last tab of a browser closes its last window, and on
 * Windows and Linux that quits Chrome, so the last tab is left open on about:blank instead.
 */
export function closeAction(otherOpenTabs: number): "close" | "blank" {
  return otherOpenTabs > 0 ? "close" : "blank";
}
