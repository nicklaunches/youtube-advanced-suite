/**
 * Turns recorded Studio responses into fixtures that are safe to publish.
 *
 *   node scripts/scrub-fixture.ts --out test/fixtures [--seed <text>] [--own-channel <id>] <input>=<output.json>[@<video id>] ...
 *
 * An input is either a recorded join exchange (`{ request, status, response }`, the response as an object or as text)
 * or a raw insight `browse` response (`{ contents: ... }`). For an insight, the tab comes from the input file name
 * (overview, reach, audience or engagement) and `@<video id>` names the video it belongs to, so it gets the same fake
 * id as in the join fixtures of the same run. An output named `channel-<tab>...` is a channel analytics tab: the input is
 * a recorded `browse` exchange (`{ request, status, response }`) or its bare response, and other creators' channels,
 * videos, names and titles become placeholders like everything else. An output named `creator-channels...` is a
 * `get_creator_channels` answer: ids, names and handles become placeholders and picture URLs point at avatar.example,
 * with their sizes kept.
 *
 * Comment pages (`comment/get_comments`) are refused: the fake comment list in src/testing/fake-comments.ts stands in
 * for them.
 *
 * Ids, titles, search terms, sites, hashtags, place names, URLs and free text become stable placeholders within one
 * run. Tracking, logging and context blocks are removed. Numbers are altered: counts and durations by a random factor
 * per column, rates by a small random amount, days shifted by a random number of days. Without `--seed` the factors are
 * random and not printed, so they cannot be undone. Keep recordings outside the repository until they pass through here.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import {
  CHANNEL_INSIGHT_TABS,
  type ChannelInsightTab,
  INSIGHT_TABS,
  type InsightTab,
} from "../src/core/catalog/insights.ts";
import { trafficSourceInfo } from "../src/core/catalog/traffic.ts";
import {
  decodeContinuation,
  encodeContinuation,
  replaceChannelInParams,
} from "../src/core/insights/channel-request.ts";
import { decodeInsightParams, encodeInsightParams } from "../src/core/insights/request.ts";
import { addDays, dayIdToIso, isoToDayId } from "../src/core/util/dates.ts";
import { FIXTURE_CHANNEL_ID } from "../src/testing/demo.ts";
import { fakeChannelId, fakePlaceId, fakePlaylistId, fakeVideoId } from "../src/testing/fake-studio.ts";
import { unit } from "../src/testing/random.ts";

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);

const DROP_KEYS = new Set([
  "responseContext",
  "trackingParams",
  "clickTrackingParams",
  "loggingDirectives",
  "loggingContext",
  "visitorData",
  "thumbnails",
  "thumbnail",
  "thumbnailDetails",
  "permissions",
  "frameworkUpdates",
  "serializedShareEntity",
  "context",
  "trackingLabel",
  "avatar",
  "image",
  "leadingImage",
  "styleRuns",
  "attachmentRuns",
  "commandRuns",
  "decorationRuns",
]);
/** Keys whose string values are Studio's own stable names (card keys, chip keys, routes), kept as they are. */
const KEEP_STRING_KEYS = new Set([
  "accessibilityId",
  "configKey",
  "browseId",
  "routeName",
  "targetId",
  "slot",
  "sectionIdentifier",
  "iconName",
  "ytSysColorBaselineReference",
  "webPageType",
]);
/** Studio's own short day and hour names in the online-times grid; not personal, kept so the fixture reads naturally. */
const GRID_LABEL = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)?\s?(\d{1,2}(:\d{2})?\s?[AP]M)?$/;
const FIGURE = /^([+-]?)(\d{1,3}(?:,\d{3})+|\d+(?:[.,]\d+)?)(\s?)([%KMBx]?)$/;
const ZONE = /\((GMT|UTC)[+\-\u2212]\d{1,2}(:\d{2})?\)/g;
const HOVERCARD_KEEP = 3;
const ID11 = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const PLAYLIST_ID = /^(PL|UU|OL|RD|LL|FL)[A-Za-z0-9_-]{10,}$/;
const ENUM = /^[A-Z][A-Z0-9_]*$/;
const SNAKE = /^[a-z0-9]+(_[a-z0-9]+)+$/;
const KEEP_WORDS = new Set(["lifetime", "true", "false"]);
/** Numbers that describe layout or the request, not the channel. */
const STRUCTURAL_NUMBERS = new Set([
  "spacing",
  "fontSize",
  "length",
  "startIndex",
  "titleMaxLines",
  "maxLines",
  "flexBasis",
  "timeoutMs",
  "code",
  "pageSize",
  "pageOffset",
  "ids",
  "undefinedValueIndices",
  "index",
  "width",
  "height",
  "weight",
]);
const ERROR_LINE = /^(Invalid value at '[^']*' \([\w./]+\), "[A-Z0-9_]+"|Request contains an invalid argument\.)$/;

const NODE_KEY = /^\d+__[A-Za-z0-9_]+$/;
const looksLikeVideoId = (s: string) =>
  ID11.test(s) &&
  !ENUM.test(s) &&
  (/[0-9_-]/.test(s) || ((s.match(/[A-Z]/g)?.length ?? 0) >= 2 && (s.match(/[a-z]/g)?.length ?? 0) >= 2));

export interface ScrubOptions {
  seed?: string;
  /** The recorded channel's own id, which becomes FIXTURE_CHANNEL_ID so its videos count as its own. */
  ownChannel?: string;
}

export class Scrubber {
  readonly seed: string;
  readonly dayShift: number;
  readonly counts: Record<string, number> = {};
  readonly #maps = new Map<string, Map<string, string>>();
  readonly #next = new Map<string, number>();

  constructor(options: ScrubOptions = {}) {
    this.seed = options.seed ?? `${Math.random()}:${Date.now()}`;
    this.dayShift = -Math.round(30 + unit(this.seed, "shift") * 300);
    if (options.ownChannel) this.map("channel", options.ownChannel, () => FIXTURE_CHANNEL_ID);
  }

  #n(kind: string): number {
    const n = (this.#next.get(kind) ?? 0) + 1;
    this.#next.set(kind, n);
    return n;
  }

  map(kind: string, original: string, make: (n: number) => string): string {
    let m = this.#maps.get(kind);
    if (!m) {
      m = new Map();
      this.#maps.set(kind, m);
    }
    let v = m.get(original);
    if (v === undefined) {
      v = make(this.#n(kind));
      m.set(original, v);
      this.counts[kind] = (this.counts[kind] ?? 0) + 1;
    }
    return v;
  }

  video = (id: string) => this.map("video", id, (n) => fakeVideoId(9000 + n));
  channel = (id: string) => this.map("channel", id, (n) => fakeChannelId(90000000000 + n));
  playlist = (id: string) => this.map("playlist", id, (n) => fakePlaylistId(9000 + n));
  place = (id: string) => this.map("place", id, (n) => fakePlaceId(9000 + n));
  text = (kind: string, s: string) =>
    this.map(kind, s, (n) => `${kind[0]?.toUpperCase()}${kind.slice(1).replaceAll("_", " ")} ${n}`);
  url = (s: string) => this.map("url", s, (n) => `https://example.com/u/${n}`);
  token = (s: string) => this.map("token", s, (n) => `fake-token-${n}`);

  /** A detail value (the part after the dot of a TRAFFIC_SOURCE_DETAIL value) for a source type. */
  detail(sourceType: string, detail: string): string {
    if (CHANNEL_ID.test(detail)) return this.channel(detail);
    if (PLAYLIST_ID.test(detail)) return this.playlist(detail);
    if (ID11.test(detail) && looksLikeVideoId(detail)) return this.video(detail);
    switch (trafficSourceInfo(sourceType).detailKind) {
      case "search_term":
        return this.map("search_term", detail, (n) => `search term ${n}`);
      case "url":
        return this.map("site", detail, (n) => `site-${n}.example`);
      case "hashtag":
        return this.map("hashtag", detail, (n) => `#tag${n}`);
      default:
        return this.map("surface", detail, (n) => `surface-${n}`);
    }
  }

  detailValue = (value: string): string => {
    const dot = value.indexOf(".");
    if (dot < 0) return ENUM.test(value) ? value : this.string(value, "");
    const type = value.slice(0, dot);
    return `${ENUM.test(type) ? type : "UNKNOWN"}.${this.detail(type, value.slice(dot + 1))}`;
  };

  dayId = (d: number) => isoToDayId(addDays(dayIdToIso(d), this.dayShift));
  epochMs = (ms: number) => ms + this.dayShift * 86_400_000;
  epochS = (s: number) => s + this.dayShift * 86_400;

  /** A count scaled by a column factor and a little per-value noise. */
  count(v: number, column: string, i: number): number {
    const f = 0.55 + unit(this.seed, "col", column) * 0.9;
    return Math.max(0, Math.round(v * f * (0.9 + unit(this.seed, "val", column, i) * 0.2)));
  }

  rate(v: number, column: string, i: number): number {
    return Math.round(v * (0.85 + unit(this.seed, "rate", column, i) * 0.3) * 100) / 100;
  }

  /** Any number not covered by a structural rule: layout numbers stay, timestamps shift, the rest is altered. */
  number(v: number, key: string): number {
    if (STRUCTURAL_NUMBERS.has(key)) return v;
    if (key === "percentage") return Math.min(1, Math.max(0, this.rate(v, "share", Math.round(v * 1000))));
    if (Number.isInteger(v) && v >= 1e11 && v < 1e14) return this.epochMs(v);
    if (Number.isInteger(v)) return Math.abs(v) < 10 ? v : this.count(v, `n:${key}`, v);
    return this.rate(v, `n:${key}`, Math.round(v * 1000));
  }

  /** A figure as Studio writes it (`12.3%`, `4.5K`, `1,234`, `24x`), altered like a number, in the same format. */
  figure(s: string, key: string): string | null {
    const m = FIGURE.exec(s);
    if (!m) return null;
    const [, sign, digits, space, suffix] = m as unknown as [string, string, string, string, string];
    const grouped = /^\d{1,3}(,\d{3})+$/.test(digits);
    const plain = grouped ? digits.replaceAll(",", "") : digits.replace(",", ".");
    const decimals = grouped ? 0 : (plain.split(".")[1]?.length ?? 0);
    const n = Number(plain);
    let v =
      suffix === "%" || suffix === "x"
        ? this.rate(n, `fig:${key}:${suffix}`, Math.round(n * 10))
        : this.count(n * 10 ** decimals, `fig:${key}:${suffix}`, Math.round(n)) / 10 ** decimals;
    if (suffix === "%") v = Math.min(100, v);
    if (suffix === "x") v = Math.max(1, v);
    const text = grouped ? Math.round(v).toLocaleString("en-US") : v.toFixed(decimals);
    return `${sign}${text}${space}${suffix}`;
  }

  /** A YouTube link to a video or channel becomes the same link on example.com with the placeholder id. */
  link(s: string): string | null {
    const v = /^(?:https?:\/\/(?:www\.|m\.)?youtube\.com)?\/(?:watch\?v=|shorts\/)([A-Za-z0-9_-]{11})/.exec(s);
    if (v) return `https://example.com/watch?v=${this.video(v[1] as string)}`;
    const c = /^(?:https?:\/\/(?:www\.|m\.)?youtube\.com)?\/channel\/(UC[A-Za-z0-9_-]{22})/.exec(s);
    if (c) return `https://example.com/channel/${this.channel(c[1] as string)}`;
    const own = /^\/(channel|video)\/([A-Za-z0-9_-]+)(\/.*)?$/.exec(s);
    if (own) {
      const id = own[1] === "channel" ? this.channel(own[2] as string) : this.video(own[2] as string);
      return `/${own[1]}/${id}${own[3] ?? ""}`;
    }
    return null;
  }

  /** A browse `params` value: a channel tab's or a video insight's, with the id replaced; anything else is a token. */
  params(s: string): string {
    const ch = /UC[A-Za-z0-9_-]{22}/.exec(Buffer.from(decodeURIComponent(s), "base64").toString("latin1"))?.[0];
    if (ch) {
      const out = replaceChannelInParams(s, this.channel(ch));
      if (out) return out;
    }
    const video = decodeInsightParams(s);
    if (video) return encodeInsightParams(this.video(video));
    return this.token(s);
  }

  continuation(s: string): string {
    const c = decodeContinuation(s);
    return c ? encodeContinuation(c.browseId, this.params(c.params)) : this.token(s);
  }

  /** Any string not covered by a structural rule. */
  string(s: string, key: string): string {
    if (/^-?\d+(\.\d+)?$/.test(s)) return String(this.number(Number(s), key));
    if (KEEP_STRING_KEYS.has(key)) return s.replace(/UC[A-Za-z0-9_-]{22}/g, (id) => this.channel(id));
    if (key === "params") return this.params(s);
    if (key === "token" || key === "continuation") return this.continuation(s);
    if (key === "entityId" && /-([A-Za-z0-9_-]{11})$/.test(s))
      return s.replace(/-([A-Za-z0-9_-]{11})$/, (_, id: string) => `-${this.video(id)}`);
    const link = this.link(s);
    if (link) return link;
    const figure = this.figure(s.replace(/[\u200e\u200f\u2066-\u2069]/g, ""), key);
    if (figure !== null) return figure;
    if (GRID_LABEL.test(s.trim()) && s.trim() !== "") return s;
    if (ZONE.test(s)) {
      ZONE.lastIndex = 0;
      return "\u200e\u2068Your local time (GMT+00:00)\u2069 \u2022 \u2068Last 28 days\u2069";
    }
    if (s === "" || ENUM.test(s) || SNAKE.test(s) || KEEP_WORDS.has(s) || NODE_KEY.test(s)) return s;
    if (key === "key" && /^[a-z][a-z0-9_]*$/.test(s)) return s;
    if (/^type\.googleapis\.com\//.test(s) || /^nodes\[\d+\][\w.[\]]*$/.test(s) || ERROR_LINE.test(s)) return s;
    if (key === "message" || key === "description")
      return s
        .split("\n")
        .map((l) => (ERROR_LINE.test(l) ? l : this.text("text", l)))
        .join("\n");
    if (/^(https?:)?\/\//.test(s) || /^[a-z]+:\/\//.test(s)) return this.url(s);
    if (CHANNEL_ID.test(s)) return this.channel(s);
    if (PLAYLIST_ID.test(s)) return this.playlist(s);
    if (looksLikeVideoId(s)) return this.video(s);
    if (/^\S{16,}$/.test(s)) return this.token(s);
    if (key === "title") return this.text("title", s);
    if (key === "name") return this.text("name", s);
    if (key === "label") return this.text("label", s);
    return this.text("text", s);
  }

  /** Generic walk for anything without a dedicated rule. */
  walk(v: Json, key = ""): Json | undefined {
    if (typeof v === "string") return this.string(v, key);
    if (typeof v === "number") return this.number(v, key);
    if (typeof v === "boolean" || v === null) return v;
    if (Array.isArray(v)) {
      const arr = key === "dataHovercards" ? v.slice(0, HOVERCARD_KEEP) : v;
      return arr.map((x) => this.walk(x, key)).filter((x): x is Json => x !== undefined);
    }
    if (isObj(v.audienceOnlineHeatmapViewModel))
      return {
        ...this.object(v, new Set(["audienceOnlineHeatmapViewModel"])),
        audienceOnlineHeatmapViewModel: this.heatmap(v.audienceOnlineHeatmapViewModel),
      };
    if (isObj(v.lineChartViewModel))
      return {
        ...this.object(v, new Set(["lineChartViewModel"])),
        lineChartViewModel: this.chart(v.lineChartViewModel),
      };
    return this.object(v);
  }

  object(v: Obj, skip: Set<string> = new Set()): Obj {
    const out: Obj = {};
    for (const [k, x] of Object.entries(v)) {
      if (DROP_KEYS.has(k) || skip.has(k)) continue;
      if (k === "typeId" && typeof x === "string") out[k] = x;
      else if (k === "detail" && typeof x === "string" && typeof v.typeId === "string")
        out[k] = /^[A-Z][A-Z0-9_]*\./.test(x)
          ? this.detailValue(x)
          : this.detail(v.typeId.split(".").pop() as string, x);
      else if (k === "videoId" && typeof x === "string") out[k] = this.video(x);
      else if (k === "channelId" && typeof x === "string") out[k] = this.channel(x);
      else if (k === "playlistId" && typeof x === "string") out[k] = this.playlist(x);
      else if (k === "placeId" && typeof x === "string") out[k] = this.place(x);
      else if (k === "timePublishedSeconds")
        out[k] = typeof x === "string" ? String(this.epochS(Number(x))) : typeof x === "number" ? this.epochS(x) : x;
      else if (k === "lengthSeconds") out[k] = typeof x === "string" ? String(this.count(Number(x), "length", 0)) : x;
      else {
        const w = this.walk(x as Json, k);
        if (w !== undefined) out[k] = w;
      }
    }
    return out;
  }

  /** The online-times grid: every cell's colour step is redrawn near its recorded one, so the real pattern is gone. */
  heatmap(h: Obj): Obj {
    const out = this.object(h, new Set(["days"]));
    if (Array.isArray(h.days))
      out.days = h.days.map((d, di) => {
        if (!isObj(d)) return d;
        const day = this.object(d, new Set(["cells"]));
        if (Array.isArray(d.cells))
          day.cells = d.cells.map((c, hi) => {
            if (!isObj(c)) return c;
            const cell = this.object(c, di === 0 && hi < 2 ? new Set() : new Set(["tooltip"]));
            const token = isObj(c.color) ? c.color.ytSysColorBaselineReference : null;
            const m = typeof token === "string" ? /^(.*_)(\d+)$/.exec(token) : null;
            if (m) {
              const step = (Number(m[2]) + 1) / 2;
              const r = unit(this.seed, "heat", di, hi);
              const next = Math.min(4, Math.max(1, step + (r < 0.2 ? -1 : r > 0.8 ? 1 : 0)));
              cell.color = { ytSysColorBaselineReference: `${m[1]}${next * 2 - 1}` };
            }
            return cell;
          });
        return day;
      });
    return out;
  }

  chart(c: Obj): Obj {
    const xs: number[] = [];
    for (const s of [...((c.series as Json[]) ?? []), ...((c.rangeSeries as Json[]) ?? [])])
      if (isObj(s) && Array.isArray(s.dataPoints))
        for (const p of s.dataPoints) if (isObj(p) && typeof p.domain === "number") xs.push(p.domain);
    const time = xs.length > 0 && xs.every((x) => x >= 1e11);
    const posScale = 0.7 + unit(this.seed, "pos") * 0.6;
    const x = (d: number) => (time ? this.epochMs(d) : Math.round(d * posScale * 1000) / 1000);
    const series = (list: Json | undefined, name: string) =>
      Array.isArray(list)
        ? list.map((s, si) => {
            if (!isObj(s)) return s;
            const out = this.object(s, new Set(["dataPoints"]));
            if (Array.isArray(s.dataPoints))
              out.dataPoints = s.dataPoints.map((p, i) => {
                if (!isObj(p)) return p;
                const q: Obj = {};
                for (const [k, val] of Object.entries(p)) {
                  if (k === "domain" && typeof val === "number") q[k] = x(val);
                  else if (/measure/i.test(k) && typeof val === "number") q[k] = this.rate(val, `${name}${si}`, i);
                  else {
                    const w = this.walk(val as Json, k);
                    if (w !== undefined) q[k] = w;
                  }
                }
                return q;
              });
            return out;
          })
        : undefined;
    const out = this.object(c, new Set(["series", "rangeSeries", "domainAxis"]));
    const s = series(c.series, "s");
    if (s) out.series = s;
    const r = series(c.rangeSeries, "r");
    if (r) out.rangeSeries = r;
    if (isObj(c.domainAxis)) {
      const axis = this.walk(c.domainAxis, "domainAxis") as Obj;
      if (Array.isArray(axis.ticks))
        axis.ticks = axis.ticks.map((t) =>
          typeof t === "number" ? x(t) : isObj(t) && typeof t.value === "number" ? { ...t, value: x(t.value) } : t,
        );
      out.domainAxis = axis;
    }
    return out;
  }

  // join

  query(q: Obj): Obj {
    const out = this.walk(q) as Obj;
    const range = isObj(q.timeRange) && isObj(q.timeRange.dateIdRange) ? q.timeRange.dateIdRange : null;
    if (range)
      out.timeRange = {
        dateIdRange: {
          inclusiveStart: this.dayId(range.inclusiveStart as number),
          exclusiveEnd: this.dayId(range.exclusiveEnd as number),
        },
      };
    if (Array.isArray(q.restricts))
      out.restricts = q.restricts.map((r) => {
        if (!isObj(r) || !isObj(r.dimension) || !Array.isArray(r.inValues)) return this.walk(r) as Json;
        const type = r.dimension.type as string;
        const map = (s: string) =>
          type === "VIDEO"
            ? this.video(s)
            : type === "CITY"
              ? this.place(s)
              : type === "TRAFFIC_SOURCE_DETAIL"
                ? this.detailValue(s)
                : this.string(s, "");
        return { dimension: { type }, inValues: r.inValues.map((s) => (typeof s === "string" ? map(s) : s)) };
      });
    return out;
  }

  request(body: Obj): Obj {
    const out = this.object(body, new Set(["nodes"]));
    if (Array.isArray(body.nodes))
      out.nodes = body.nodes.map((n) => {
        if (!isObj(n) || !isObj(n.value)) return n;
        if (isObj(n.value.query)) return { key: n.key as string, value: { query: this.query(n.value.query) } };
        return { key: n.key as string, value: this.walk(n.value) as Json };
      });
    return out;
  }

  table(t: Obj, nodeKey: string): Obj {
    const out = this.object(t, new Set(["dimensionColumns", "metricColumns", "anomalyContext"]));
    if (Array.isArray(t.dimensionColumns))
      out.dimensionColumns = t.dimensionColumns.map((c) => {
        if (!isObj(c)) return c;
        const type = isObj(c.dimension) ? (c.dimension.type as string) : "";
        const col = this.object(c, new Set(["strings", "dateIds", "enumValues"]));
        if (isObj(c.dateIds)) col.dateIds = { values: ((c.dateIds.values as number[]) ?? []).map(this.dayId) };
        if (isObj(c.enumValues)) col.enumValues = this.walk(c.enumValues) as Json;
        if (isObj(c.strings)) {
          const map = (s: string) =>
            type === "VIDEO"
              ? this.video(s)
              : type === "CITY"
                ? this.place(s)
                : type === "TRAFFIC_SOURCE_DETAIL"
                  ? this.detailValue(s)
                  : type === "COUNTRY" && /^[A-Z]{2}$/.test(s)
                    ? s
                    : this.string(s, "");
          col.strings = Array.isArray(c.strings.values)
            ? { values: c.strings.values.map((s) => (typeof s === "string" ? map(s) : s)) }
            : {};
        }
        return col;
      });
    if (Array.isArray(t.metricColumns))
      out.metricColumns = t.metricColumns.map((c, ci) => {
        if (!isObj(c)) return c;
        const col = this.object(c, new Set(["counts", "milliseconds", "earnings", "percentages", "ratios"]));
        const colName = `${nodeKey}:${ci}`;
        for (const unitKey of ["counts", "milliseconds", "earnings"]) {
          const u = c[unitKey];
          if (!isObj(u)) continue;
          const values = Array.isArray(u.values)
            ? u.values.map((v, i) => (typeof v === "number" ? this.count(v, colName, i) : v))
            : undefined;
          const o: Obj = { ...(this.object(u, new Set(["values", "total"])) as Obj) };
          if (values) o.values = values;
          if (typeof u.total === "number")
            o.total = values?.length
              ? values.reduce((s: number, v) => s + (typeof v === "number" ? v : 0), 0)
              : this.count(u.total, colName, 0);
          col[unitKey] = o;
        }
        for (const unitKey of ["percentages", "ratios"]) {
          const u = c[unitKey];
          if (!isObj(u)) continue;
          const o: Obj = { ...(this.object(u, new Set(["values", "total"])) as Obj) };
          if (Array.isArray(u.values))
            o.values = u.values.map((v, i) => (typeof v === "number" ? this.rate(v, colName, i) : v));
          if (typeof u.total === "number") o.total = this.rate(u.total, colName, -1);
          col[unitKey] = o;
        }
        return col;
      });
    if (isObj(t.anomalyContext)) {
      const a = this.walk(t.anomalyContext) as Obj;
      for (const k of ["startDate", "endDate"])
        if (typeof t.anomalyContext[k] === "number") a[k] = this.dayId(t.anomalyContext[k] as number);
      out.anomalyContext = a;
    }
    return out;
  }

  /** One getTrafficSources entry. A metadata title that repeats the detail gets the detail's placeholder. */
  trafficSource(e: Obj): Obj {
    const key = String(e.key);
    const dot = key.indexOf(".");
    const out: Obj = { ...this.object(e, new Set(["key"])), key: this.detailValue(key) };
    const meta = isObj(e.value) && isObj(e.value.metadata) ? e.value.metadata : null;
    if (dot > 0 && meta && typeof meta.title === "string" && meta.title === key.slice(dot + 1)) {
      const value = out.value as Obj;
      (value.metadata as Obj).title = this.detail(key.slice(0, dot), meta.title);
    }
    return out;
  }

  joinResponse(r: Json): Json {
    if (!isObj(r)) return r;
    if (isObj(r.error)) return { error: this.walk(r.error) as Json };
    const out = this.object(r, new Set(["results"]));
    if (Array.isArray(r.results))
      out.results = r.results.map((x): Json => {
        if (!isObj(x)) return x;
        const key = String(x.key);
        if (isObj(x.value) && isObj(x.value.resultTable))
          return {
            key,
            value: {
              ...this.object(x.value, new Set(["resultTable"])),
              resultTable: this.table(x.value.resultTable, key),
            },
          };
        if (isObj(x.value) && isObj(x.value.getTrafficSources)) {
          const ts = x.value.getTrafficSources;
          return {
            key,
            value: {
              getTrafficSources: {
                ...this.object(ts, new Set(["trafficSources"])),
                trafficSources: Array.isArray(ts.trafficSources)
                  ? ts.trafficSources.map((e) => (isObj(e) ? this.trafficSource(e) : e))
                  : [],
              },
            },
          };
        }
        return { key, value: this.walk(x.value as Json) as Json };
      });
    return out;
  }
}

const parseMaybe = (x: unknown): Json => (typeof x === "string" ? (JSON.parse(x) as Json) : (x as Json));

/** The research grid's continuation holds about a hundred other creators' videos; a dozen are enough for a fixture. */
const RESEARCH_KEEP = 12;
function trimGrid(v: Json): Json {
  if (Array.isArray(v)) return v.map(trimGrid);
  if (!isObj(v)) return v;
  const out: Obj = {};
  for (const [k, x] of Object.entries(v))
    out[k] = k === "continuationItems" && Array.isArray(x) ? x.slice(0, RESEARCH_KEEP).map(trimGrid) : trimGrid(x);
  return out;
}

export function scrubChannelTab(s: Scrubber, input: unknown, name: string): Json {
  const tab = CHANNEL_INSIGHT_TABS.find((t) => name.startsWith(`channel-${t}`)) as ChannelInsightTab | undefined;
  if (!tab) throw new Error(`${name}: a channel tab fixture is named channel-<overview|content|audience|research>...`);
  const exchange = isObj(input) && "response" in input ? input : { response: input as Json };
  const request = isObj(exchange.request) ? (s.walk(exchange.request) as Obj) : undefined;
  const variant = typeof exchange.variant === "string" ? exchange.variant : "default";
  return {
    kind: "channel_insight",
    name,
    tab,
    variant,
    part: request && "continuation" in request ? 1 : 0,
    status: typeof exchange.status === "number" ? exchange.status : 200,
    ...(request ? { request } : {}),
    response: s.walk(trimGrid(parseMaybe(exchange.response))) as Json,
  };
}

export function scrubCreatorChannels(s: Scrubber, input: unknown, name: string): Json {
  const exchange = isObj(input) && "response" in input ? input : { response: input as Json };
  const response = parseMaybe(exchange.response);
  const channels = isObj(response) && Array.isArray(response.channels) ? response.channels.filter(isObj) : [];
  const picture = (url: string, width: number) =>
    `${s.map("picture", url.split("=")[0] as string, (n) => `https://avatar.example/picture-${n}`)}=s${width}`;
  return {
    kind: "creator_channels",
    name,
    status: typeof exchange.status === "number" ? exchange.status : 200,
    response: {
      channels: channels.map((c) => {
        const details = isObj(c.thumbnailDetails) ? c.thumbnailDetails : null;
        const thumbs = details && Array.isArray(details.thumbnails) ? details.thumbnails.filter(isObj) : [];
        return {
          ...(s.walk(c) as Obj),
          ...(typeof c.channelHandle === "string"
            ? { channelHandle: s.map("handle", c.channelHandle, (n) => `@handle${n}`) }
            : {}),
          ...(details
            ? {
                thumbnailDetails: {
                  thumbnails: thumbs.map((t) => ({
                    url: picture(String(t.url), Number(t.width)),
                    width: t.width ?? null,
                    height: t.height ?? null,
                  })),
                },
              }
            : {}),
        };
      }),
    },
  };
}

export function scrubFile(s: Scrubber, input: unknown, name: string, videoHint?: string): Json {
  if (name.startsWith("channel-")) return scrubChannelTab(s, input, name);
  if (basename(name).startsWith("creator-channels")) return scrubCreatorChannels(s, input, basename(name));
  if (isObj(input) && "request" in input && "response" in input) {
    const request = s.request(parseMaybe(input.request) as Obj);
    const response = s.joinResponse(parseMaybe(input.response));
    return { kind: "join", name, status: input.status as number, request, response };
  }
  if (isObj(input) && "contents" in input) {
    const tab = INSIGHT_TABS.find((t) => name.includes(t)) as InsightTab | undefined;
    if (!tab) throw new Error(`${name}: cannot tell the insight tab from the file name`);
    return {
      kind: "insight",
      name,
      tab,
      videoId: videoHint ? s.video(videoHint) : s.map("video", `unnamed:${name}`, (n) => fakeVideoId(9000 + n)),
      status: 200,
      response: s.walk(input as Json) as Json,
    };
  }
  throw new Error(`${name}: neither a recorded join exchange nor a browse response`);
}

function main() {
  const { values, positionals } = parseArgs({
    options: { out: { type: "string" }, seed: { type: "string" }, "own-channel": { type: "string" } },
    allowPositionals: true,
  });
  if (!values.out || !positionals.length) {
    process.stderr.write(
      "usage: node scripts/scrub-fixture.ts --out <dir> [--seed <text>] [--own-channel <id>] <input>=<output.json>[@<video id>] ...\n",
    );
    process.exit(2);
  }
  const s = new Scrubber({
    ...(values.seed ? { seed: values.seed } : {}),
    ...(values["own-channel"] ? { ownChannel: values["own-channel"] } : {}),
  });
  for (const arg of positionals) {
    const [input, rest] = arg.split("=") as [string, string | undefined];
    const [output, hint] = (rest ?? basename(input)).split("@") as [string, string | undefined];
    const text = readFileSync(input, "utf8");
    if (/"(commentRenderer|commentThreadRenderer)"/.test(text))
      throw new Error(`${input}: comment pages hold other people's names and words and never become fixtures`);
    const raw = JSON.parse(text) as unknown;
    const name = output.replace(/\.json$/, "");
    const scrubbed = scrubFile(s, raw, name, hint);
    const target = join(values.out, output);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${JSON.stringify(scrubbed, null, (scrubbed as Obj).kind === "join" ? 1 : 0)}\n`);
    process.stderr.write(`wrote ${target}\n`);
  }
  process.stderr.write(
    `replaced: ${Object.entries(s.counts)
      .map(([k, n]) => `${n} ${k}`)
      .join(", ")}\n`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) main();
