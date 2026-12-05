import { INSIGHT_BROWSE_IDS, INSIGHT_PARAMS_PREFIX, type InsightTab } from "../catalog/insights.ts";
import { BROWSE_PATH, type Transport } from "../query/transport.ts";

export const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

export interface BrowseRequestBody {
  browseId: string;
  params: string;
  /** Added by the transport. */
  context?: unknown;
}

/** The `params` value of an insight request: base64 of seven fixed bytes followed by the 11-character video id. */
export function encodeInsightParams(videoId: string): string {
  if (!VIDEO_ID_PATTERN.test(videoId)) throw new RangeError(`not a video id: ${videoId}`);
  return btoa(String.fromCharCode(...INSIGHT_PARAMS_PREFIX, ...[...videoId].map((c) => c.charCodeAt(0))));
}

/** The video id inside a `params` value, or null when the value does not have the known prefix. */
export function decodeInsightParams(params: string): string | null {
  let bytes: string;
  try {
    bytes = atob(decodeURIComponent(params));
  } catch {
    return null;
  }
  const prefix = String.fromCharCode(...INSIGHT_PARAMS_PREFIX);
  if (!bytes.startsWith(prefix)) return null;
  const id = bytes.slice(prefix.length);
  return VIDEO_ID_PATTERN.test(id) ? id : null;
}

export function buildInsightRequest(videoId: string, tab: InsightTab): { path: string; body: BrowseRequestBody } {
  return { path: BROWSE_PATH, body: { browseId: INSIGHT_BROWSE_IDS[tab], params: encodeInsightParams(videoId) } };
}

/** One insight request and its answer. Hand it to storage as the raw payload. */
export interface InsightExchange {
  videoId: string;
  tab: InsightTab;
  path: string;
  request: BrowseRequestBody;
  /** HTTP status, or 0 when no answer arrived. */
  status: number;
  response: unknown;
  error?: string;
  startedAt: string;
  ms: number;
}

export async function fetchInsightTab(
  transport: Transport,
  videoId: string,
  tab: InsightTab,
  options: { signal?: AbortSignal; now?: () => Date } = {},
): Promise<InsightExchange> {
  const { path, body } = buildInsightRequest(videoId, tab);
  const startedAt = (options.now ?? (() => new Date()))().toISOString();
  const t0 = performance.now();
  try {
    const res = await transport.post(path, body, options.signal ? { signal: options.signal } : {});
    return {
      videoId,
      tab,
      path,
      request: body,
      status: res.status,
      response: res.json,
      startedAt,
      ms: Math.round(performance.now() - t0),
    };
  } catch (e) {
    return {
      videoId,
      tab,
      path,
      request: body,
      status: 0,
      response: undefined,
      error: String(e),
      startedAt,
      ms: Math.round(performance.now() - t0),
    };
  }
}
