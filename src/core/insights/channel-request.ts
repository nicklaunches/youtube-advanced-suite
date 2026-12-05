import {
  CHANNEL_CONTENT_TYPES,
  CHANNEL_INSIGHT_BROWSE_IDS,
  CHANNEL_PARAMS_FIELD,
  CHANNEL_PERIOD_VALUES,
  CHANNEL_TAB_FILTER_FIELD,
  type ChannelInsightTab,
} from "../catalog/insights.ts";
import { BROWSE_PATH, type Transport } from "../query/transport.ts";

export const CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/;
/** Field of the continuation message in a `continuation` token. */
const CONTINUATION_FIELD = 80226972;

// A few protobuf wire helpers: enough for the messages Studio's channel tabs use.

function varint(n: number): number[] {
  const out: number[] = [];
  let v = n;
  while (v > 127) {
    out.push((v % 128) | 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
}

const bytesOf = (s: string): number[] => [...new TextEncoder().encode(s)];
const lengthDelimited = (field: number, body: number[]): number[] => [
  ...varint(field * 8 + 2),
  ...varint(body.length),
  ...body,
];
const varintField = (field: number, n: number): number[] => [...varint(field * 8), ...varint(n)];
const toBase64 = (b: number[]): string => btoa(String.fromCharCode(...b));
const fromBase64 = (s: string): number[] => [...atob(s)].map((c) => c.charCodeAt(0));

interface WireField {
  field: number;
  wire: number;
  value: number | number[];
}

function readFields(b: number[]): WireField[] | null {
  const out: WireField[] = [];
  let i = 0;
  const readVarint = (): number | null => {
    let n = 0;
    let mul = 1;
    for (let k = 0; k < 8; k++) {
      const x = b[i++];
      if (x === undefined) return null;
      n += (x & 127) * mul;
      if (x < 128) return n;
      mul *= 128;
    }
    return null;
  };
  while (i < b.length) {
    const tag = readVarint();
    if (tag === null) return null;
    const wire = tag % 8;
    const field = Math.floor(tag / 8);
    if (wire === 0) {
      const v = readVarint();
      if (v === null) return null;
      out.push({ field, wire, value: v });
    } else if (wire === 2) {
      const len = readVarint();
      if (len === null || i + len > b.length) return null;
      out.push({ field, wire, value: b.slice(i, i + len) });
      i += len;
    } else return null;
  }
  return out;
}

export interface ChannelTabOptions {
  /** A key of CHANNEL_PERIOD_VALUES; the tab's default (28 days) when absent. Not used by the research tab. */
  period?: string;
  /** Content tab only: a key of CHANNEL_CONTENT_TYPES; the tab's default when absent. */
  contentType?: string;
}

/** How a capture names one request of a tab: `default`, or the options joined, for example `all` or `videos+90d`. */
export function channelVariant(options: ChannelTabOptions = {}): string {
  return [options.contentType, options.period].filter(Boolean).join("+") || "default";
}

export function parseChannelVariant(variant: string): ChannelTabOptions {
  const out: ChannelTabOptions = {};
  if (variant === "default" || variant === "") return out;
  for (const part of variant.split("+")) {
    if (part in CHANNEL_PERIOD_VALUES) out.period = part;
    else if (part in CHANNEL_CONTENT_TYPES) out.contentType = part;
    else throw new RangeError(`not a channel tab variant: ${variant}`);
  }
  return out;
}

function filterMessage(tab: ChannelInsightTab, options: ChannelTabOptions): number[] {
  const period = options.period ? CHANNEL_PERIOD_VALUES[options.period] : undefined;
  if (options.period && period === undefined) throw new RangeError(`not a period: ${options.period}`);
  const content = options.contentType ? CHANNEL_CONTENT_TYPES[options.contentType] : undefined;
  if (options.contentType && (content === undefined || tab !== "content"))
    throw new RangeError(`not a content type of the ${tab} tab: ${options.contentType}`);
  if (tab === "research" && period !== undefined) throw new RangeError("the research tab takes no period");
  let inner: number[] = [];
  if (tab === "content") {
    if (content !== undefined) inner = [...inner, ...varintField(1, content)];
    if (period !== undefined) inner = [...inner, ...varintField(2, period)];
  } else if (period !== undefined) inner = varintField(1, period);
  return inner.length ? lengthDelimited(CHANNEL_TAB_FILTER_FIELD[tab], inner) : [];
}

/**
 * The `params` value of a channel tab request: base64 of field 200 holding `{1: {2: channel id}}` and, for a period or
 * content type, the tab's filter message. Without options it is the value Studio's own tab links carry.
 */
export function encodeChannelParams(
  channelId: string,
  tab: ChannelInsightTab = "overview",
  options: ChannelTabOptions = {},
): string {
  if (!CHANNEL_ID_PATTERN.test(channelId)) throw new RangeError(`not a channel id: ${channelId}`);
  const body = [...lengthDelimited(1, lengthDelimited(2, bytesOf(channelId))), ...filterMessage(tab, options)];
  return toBase64(lengthDelimited(CHANNEL_PARAMS_FIELD, body));
}

/** The channel id inside a channel tab `params` value, and the bytes that follow it, or null. */
export function decodeChannelParams(params: string): { channelId: string; rest: number[] } | null {
  let b: number[];
  try {
    b = fromBase64(decodeURIComponent(params));
  } catch {
    return null;
  }
  const outer = readFields(b);
  const top = outer?.length === 1 && outer[0]?.field === CHANNEL_PARAMS_FIELD ? outer[0].value : null;
  if (!Array.isArray(top)) return null;
  const fields = readFields(top);
  const first = fields?.[0];
  if (!fields || first?.field !== 1 || !Array.isArray(first.value)) return null;
  const idField = readFields(first.value)?.find((f) => f.field === 2);
  if (!idField || !Array.isArray(idField.value)) return null;
  const channelId = String.fromCharCode(...idField.value);
  if (!CHANNEL_ID_PATTERN.test(channelId)) return null;
  const firstLength = lengthDelimited(1, first.value).length;
  return { channelId, rest: top.slice(firstLength) };
}

/** Rebuilds a `params` value with another channel id and the same filters. */
export function replaceChannelInParams(params: string, channelId: string): string | null {
  const d = decodeChannelParams(params);
  if (!d || !CHANNEL_ID_PATTERN.test(channelId)) return null;
  const body = [...lengthDelimited(1, lengthDelimited(2, bytesOf(channelId))), ...d.rest];
  return toBase64(lengthDelimited(CHANNEL_PARAMS_FIELD, body));
}

/** A `continuation` token that asks for a tab with the given params, as Studio's period chips do. */
export function encodeContinuation(browseId: string, params: string): string {
  const body = [...lengthDelimited(2, bytesOf(browseId)), ...lengthDelimited(3, bytesOf(encodeURIComponent(params)))];
  return encodeURIComponent(toBase64(lengthDelimited(CONTINUATION_FIELD, body)));
}

/** The browse id and params inside a `continuation` token, or null when it is not one of these. */
export function decodeContinuation(token: string): { browseId: string; params: string } | null {
  let b: number[];
  try {
    b = fromBase64(decodeURIComponent(token));
  } catch {
    return null;
  }
  const outer = readFields(b);
  const body = outer?.find((f) => f.field === CONTINUATION_FIELD)?.value;
  const fields = Array.isArray(body) ? readFields(body) : null;
  const id = fields?.find((f) => f.field === 2)?.value;
  const params = fields?.find((f) => f.field === 3)?.value;
  if (!Array.isArray(id) || !Array.isArray(params)) return null;
  const str = (x: number[]) => new TextDecoder().decode(new Uint8Array(x));
  try {
    return { browseId: str(id), params: decodeURIComponent(str(params)) };
  } catch {
    return null;
  }
}

export interface ChannelBrowseBody {
  browseId?: string;
  params?: string;
  continuation?: string;
  /** Added by the transport. */
  context?: unknown;
}

export function buildChannelInsightRequest(
  channelId: string,
  tab: ChannelInsightTab,
  options: ChannelTabOptions = {},
): { path: string; body: ChannelBrowseBody } {
  return {
    path: BROWSE_PATH,
    body: { browseId: CHANNEL_INSIGHT_BROWSE_IDS[tab], params: encodeChannelParams(channelId, tab, options) },
  };
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * The token of the first item a tab loads after its page, from its `continuationItemRenderer`. The research tab's page
 * holds only this: the grid itself comes with the continuation, filtered the way Studio chose for the channel.
 */
export function firstContinuationToken(json: unknown): string | null {
  let found: string | null = null;
  const walk = (v: unknown, depth: number) => {
    if (found || depth > 40) return;
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
      return;
    }
    if (!isObj(v)) return;
    const cir = v.continuationItemRenderer;
    if (isObj(cir)) {
      const token = (cir.continuationEndpoint as { continuationCommand?: { token?: unknown } } | undefined)
        ?.continuationCommand?.token;
      if (typeof token === "string") {
        found = token;
        return;
      }
    }
    for (const [k, x] of Object.entries(v)) if (k !== "header") walk(x, depth + 1);
  };
  walk(json, 0);
  return found;
}

/** One channel tab request and its answer. Hand it to storage as the raw payload. */
export interface ChannelInsightExchange {
  channelId: string;
  tab: ChannelInsightTab;
  variant: string;
  /** 0 for the tab's page, 1 for the continuation it asked for (research). */
  part: number;
  path: string;
  request: ChannelBrowseBody;
  /** HTTP status, or 0 when no answer arrived. */
  status: number;
  response: unknown;
  error?: string;
  startedAt: string;
  ms: number;
}

async function send(
  transport: Transport,
  base: Omit<ChannelInsightExchange, "status" | "response" | "startedAt" | "ms" | "error">,
  options: { signal?: AbortSignal; now?: () => Date },
): Promise<ChannelInsightExchange> {
  const startedAt = (options.now ?? (() => new Date()))().toISOString();
  const t0 = performance.now();
  try {
    const res = await transport.post(base.path, base.request, options.signal ? { signal: options.signal } : {});
    return { ...base, status: res.status, response: res.json, startedAt, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    return {
      ...base,
      status: 0,
      response: undefined,
      error: String(e),
      startedAt,
      ms: Math.round(performance.now() - t0),
    };
  }
}

/** Requests one tab sends: one, or two for the research tab (its page, then the grid the page asks for). */
export const channelTabRequests = (tab: ChannelInsightTab): number => (tab === "research" ? 2 : 1);

/**
 * Loads one channel tab the way Studio's page does. Returns every exchange in order; the last one carries the cards.
 * The research tab's second request is sent only when the first answered 200 with a continuation token.
 */
export async function fetchChannelInsightTab(
  transport: Transport,
  channelId: string,
  tab: ChannelInsightTab,
  options: ChannelTabOptions & { signal?: AbortSignal; now?: () => Date } = {},
): Promise<ChannelInsightExchange[]> {
  const tabOptions: ChannelTabOptions = {
    ...(options.period ? { period: options.period } : {}),
    ...(options.contentType ? { contentType: options.contentType } : {}),
  };
  const variant = channelVariant(tabOptions);
  const { path, body } = buildChannelInsightRequest(channelId, tab, tabOptions);
  const first = await send(transport, { channelId, tab, variant, part: 0, path, request: body }, options);
  if (tab !== "research" || first.status !== 200) return [first];
  const token = firstContinuationToken(first.response);
  if (!token) return [first];
  const second = await send(
    transport,
    { channelId, tab, variant, part: 1, path, request: { continuation: token } },
    options,
  );
  return [first, second];
}
