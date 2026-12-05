import { AUDIENCE_ONLINE_CARD, type ChannelInsightTab } from "../catalog/insights.ts";
import { ParseError } from "../parsers/errors.ts";
import { PARSER_VERSIONS } from "../parsers/versions.ts";
import { collectCharts, type InsightChart, routeParamsOf } from "./parse.ts";
import { decodeInsightParams } from "./request.ts";

/** One hour of one day in the "when your viewers are on YouTube" grid. */
export interface HeatCell {
  /** Position of the day row as Studio sent it, from 0 (Sunday in every response seen). */
  day: number;
  /** Position of the cell in its row, from 0: the hour of the day in the grid's time zone. */
  hour: number;
  /** 1 (few viewers) to 4 (most viewers), from the cell's colour step; null when the step is not one Studio used. */
  level: number | null;
  /** Studio's colour token for the cell, kept as evidence for the level. */
  levelToken: string | null;
  /** Display text of the cell, never used to read it. */
  label: string | null;
}

export interface AudienceHeatmap {
  cardKey: string;
  /** Day rows in Studio's order, with Studio's own short names (display only). */
  days: { index: number; label: string | null }[];
  cells: HeatCell[];
  /**
   * Offset from UTC that the grid is expressed in, read from the card's own text (`GMT-07:00`). Studio computes the
   * grid in the time zone sent in the request context, and in UTC when the context names none. Null when the card
   * does not state it.
   */
  utcOffsetMinutes: number | null;
  /** The card's sublabel as Studio wrote it (display only). */
  sublabel: string | null;
}

export interface ListRow {
  idx: number;
  itemKind: "video" | "channel" | null;
  itemId: string | null;
  title: string | null;
  subtitle: string | null;
  /** The row's trailing figure as a number when it is a plain number or percentage, in its display unit. */
  value: number | null;
  valueText: string | null;
  /** Share of the card's whole, 0 to 1, from the row's bar or the card's segmented bar. */
  share: number | null;
}

export interface InsightList {
  /** The card's stable key, with the `analytics_hub.` and tab prefixes removed (for example `competition`). */
  cardKey: string;
  /** The card's selected chip, by its stable key (for example `audience_interests_video`), else `default`. */
  variant: string;
  label: string | null;
  sublabel: string | null;
  dimension: string | null;
  metric: string | null;
  timePeriod: string | null;
  exploreType: string | null;
  rows: ListRow[];
}

export interface ParsedChannelTab {
  parserVersion: number;
  tab: ChannelInsightTab | null;
  charts: InsightChart[];
  heatmap: AudienceHeatmap | null;
  lists: InsightList[];
}

const P = "channel insights";
const V = PARSER_VERSIONS.channelInsights;
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const BIDI = /[‎‏⁦-⁩]/g;
const text = (x: unknown): string | null => {
  const c = isObj(x) ? x.content : null;
  return typeof c === "string" ? c.replace(BIDI, "").trim() : null;
};
/** Keys whose contents are pop-ups or charts, not rows of the card. */
const NOT_ROWS = new Set(["tooltip", "hoverCardViewModel", "lineChartViewModel", "barChartViewModel", "topContent"]);
const VIDEO_IN_URL = /[?&]v=([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/;
const VIDEO_IN_PATH = /\/(?:video|vi|shorts)\/([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/;
const CHANNEL_IN_URL = /\/channel\/(UC[A-Za-z0-9_-]{22})(?![A-Za-z0-9_-])/;

export function normalizeCardKey(key: string): string {
  return key.replace(/^analytics_hub\./, "").replace(/^FEanalytics_hub_channel_[a-z]+\./, "");
}

function collect(v: unknown, key: string, skip: ReadonlySet<string> = new Set(), out: unknown[] = [], depth = 0) {
  if (depth > 60 || !v || typeof v !== "object") return out;
  if (Array.isArray(v)) {
    for (const x of v) collect(x, key, skip, out, depth + 1);
    return out;
  }
  const o = v as Record<string, unknown>;
  if (o[key] !== undefined) out.push(o[key]);
  for (const [k, x] of Object.entries(o)) if (k !== key && !skip.has(k)) collect(x, key, skip, out, depth + 1);
  return out;
}

/** The offset in a text such as `Your local time (GMT-07:00)`; `GMT` or `UTC` alone is 0. */
export function utcOffsetFromText(s: string | null): number | null {
  if (!s) return null;
  const m = /(?:GMT|UTC)(?:\s*([+\-−])\s*(\d{1,2})(?::?(\d{2}))?)?/.exec(s.replace(BIDI, ""));
  if (!m) return null;
  if (!m[1]) return 0;
  const minutes = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === "+" ? minutes : -minutes;
}

function levelOf(token: string | null): number | null {
  const n = token ? /_(\d+)$/.exec(token)?.[1] : undefined;
  if (n === undefined) return null;
  const step = Number(n);
  return step >= 1 && step <= 7 && step % 2 === 1 ? (step + 1) / 2 : null;
}

function parseHeatmap(card: Record<string, unknown>, hm: Record<string, unknown>, path: string): AudienceHeatmap {
  if (!Array.isArray(hm.days)) throw new ParseError(P, V, `${path}.days`, "missing");
  const days: AudienceHeatmap["days"] = [];
  const cells: HeatCell[] = [];
  hm.days.forEach((d, di) => {
    if (!isObj(d) || !Array.isArray(d.cells)) throw new ParseError(P, V, `${path}.days[${di}].cells`, "missing");
    days.push({ index: di, label: typeof d.dayLabelMessage === "string" ? d.dayLabelMessage : null });
    d.cells.forEach((c, hi) => {
      if (!isObj(c)) throw new ParseError(P, V, `${path}.days[${di}].cells[${hi}]`, "not an object");
      const color = isObj(c.color) ? Object.values(c.color).find((x) => typeof x === "string") : undefined;
      const token = typeof color === "string" ? color : null;
      cells.push({
        day: di,
        hour: hi,
        level: levelOf(token),
        levelToken: token,
        label: typeof c.accessibilityLabel === "string" ? c.accessibilityLabel : null,
      });
    });
  });
  const header = isObj(card.topContent) ? card.topContent.sectionHeaderViewModel : null;
  const sublabel = isObj(header) ? text(header.sublabel) : null;
  return {
    cardKey: normalizeCardKey(typeof card.accessibilityId === "string" ? card.accessibilityId : AUDIENCE_ONLINE_CARD),
    days,
    cells,
    utcOffsetMinutes: utcOffsetFromText(sublabel),
    sublabel,
  };
}

function itemOf(row: Record<string, unknown>): { kind: ListRow["itemKind"]; id: string | null } {
  const cmd = (row.rendererContext as { commandContext?: { onTap?: { innertubeCommand?: unknown } } } | undefined)
    ?.commandContext?.onTap?.innertubeCommand;
  const strings: string[] = [];
  const grab = (v: unknown, depth: number) => {
    if (depth > 8) return;
    if (typeof v === "string") strings.push(v);
    else if (Array.isArray(v)) for (const x of v) grab(x, depth + 1);
    else if (isObj(v)) for (const [k, x] of Object.entries(v)) if (!/tracking/i.test(k)) grab(x, depth + 1);
  };
  grab(cmd, 0);
  const browse = isObj(cmd) && isObj(cmd.browseEndpoint) ? cmd.browseEndpoint : null;
  if (browse && typeof browse.params === "string") {
    const own = decodeInsightParams(browse.params);
    if (own) return { kind: "video", id: own };
  }
  for (const s of strings) {
    const ch = CHANNEL_IN_URL.exec(s);
    if (ch) return { kind: "channel", id: ch[1] as string };
    const v = VIDEO_IN_URL.exec(s) ?? VIDEO_IN_PATH.exec(s);
    if (v) return { kind: "video", id: v[1] as string };
  }
  strings.length = 0;
  grab(row.leadingImage, 0);
  for (const s of strings) {
    const v = VIDEO_IN_PATH.exec(s);
    if (v) return { kind: "video", id: v[1] as string };
  }
  return { kind: null, id: null };
}

const PLAIN_NUMBER = /^[+-]?\d+(?:[.,]\d+)?\s*%?$/;
const numberOf = (s: string | null): number | null =>
  s && PLAIN_NUMBER.test(s) ? Number(s.replace("%", "").replace(",", ".").trim()) : null;

function barSegments(bar: unknown): number[] {
  const segs = isObj(bar) && Array.isArray(bar.segments) ? bar.segments : [];
  return segs.map((s) => (isObj(s) && typeof s.percentage === "number" ? s.percentage : Number.NaN));
}

function parseList(card: Record<string, unknown>, cardKey: string, variant: string): InsightList | null {
  const body = card.bodyContent;
  const rows = collect(body, "listItemViewModel", NOT_ROWS).filter(isObj);
  const cardBars = collect(body, "horizontalBarViewModel", new Set([...NOT_ROWS, "listItemViewModel"]));
  const cardShares = cardBars.length === 1 ? barSegments(cardBars[0]) : [];
  const out: ListRow[] = rows.map((r, idx) => {
    const ownBar = collect(r.bottomAccessory, "horizontalBarViewModel")[0];
    const share = ownBar ? barSegments(ownBar)[0] : cardShares.length >= rows.length ? cardShares[idx] : undefined;
    const valueText = text(r.trailingLabel) ?? text(r.trailingText);
    const item = itemOf(r);
    return {
      idx,
      itemKind: item.kind,
      itemId: item.id,
      title: text(r.title),
      subtitle: text(r.subtitle),
      value: numberOf(valueText),
      valueText,
      share: share !== undefined && Number.isFinite(share) ? share : null,
    };
  });
  if (!out.length && cardShares.length >= 2) {
    const metrics = collect(body, "simpleMetricViewModel", NOT_ROWS).filter(isObj);
    if (metrics.length === cardShares.length && metrics.every((m) => text(m.subtitle) !== null))
      metrics.forEach((m, idx) => {
        const valueText = text(m.value);
        const share = cardShares[idx];
        out.push({
          idx,
          itemKind: null,
          itemId: null,
          title: text(m.subtitle),
          subtitle: null,
          value: numberOf(valueText),
          valueText,
          share: share !== undefined && Number.isFinite(share) ? share : null,
        });
      });
  }
  if (!out.length) return null;
  const header = isObj(card.topContent) ? card.topContent.sectionHeaderViewModel : null;
  const params = routeParamsOf(card);
  return {
    cardKey,
    variant,
    label: isObj(header) ? text(header.headline) : null,
    sublabel: isObj(header) ? text(header.sublabel) : null,
    dimension: params.dimension ?? null,
    metric: params.metric ?? null,
    timePeriod: params.time_period ?? null,
    exploreType: params.explore_type ?? null,
    rows: out,
  };
}

function selectedChipKey(card: Record<string, unknown>): string | null {
  for (const chip of collect(card.bodyContent, "chipViewModel", NOT_ROWS)) {
    if (!isObj(chip) || chip.selected !== true) continue;
    const key = (chip.tapCommand as { innertubeCommand?: { suspenseCommand?: { configKey?: unknown } } } | undefined)
      ?.innertubeCommand?.suspenseCommand?.configKey;
    if (typeof key === "string") return key.replace(/^\.+/, "");
  }
  return null;
}

/** The research tab's grid: other creators' videos that did well, each with Studio's outlier badge. */
function parseResearchGrid(json: Record<string, unknown>): InsightList[] {
  const out: InsightList[] = [];
  const reloads = collect(json, "reloadContinuationItemsCommand").concat(
    collect(json, "appendContinuationItemsAction"),
  );
  for (const r of reloads) {
    if (!isObj(r) || !Array.isArray(r.continuationItems)) continue;
    const items = r.continuationItems.map((x) => (isObj(x) && isObj(x.richItemRenderer) ? x.richItemRenderer : null));
    const rows: ListRow[] = [];
    for (const it of items) {
      if (!it) continue;
      const content = isObj(it.content) ? it.content : {};
      const lockup = Object.values(content).find(isObj) ?? {};
      const meta = collect(lockup, "lockupMetadataViewModel").find(isObj) ?? {};
      const parts = collect(meta, "metadataParts")
        .flatMap((x) => (Array.isArray(x) ? x : []))
        .map((p) => (isObj(p) ? text(p.text) : null))
        .filter((s): s is string => !!s);
      const badge = collect(meta, "badgeViewModel").find(isObj);
      const badgeText = badge && typeof badge.badgeText === "string" ? badge.badgeText : null;
      const entity = typeof lockup.entityId === "string" ? /([A-Za-z0-9_-]{11})$/.exec(lockup.entityId)?.[1] : null;
      const item = itemOf({ rendererContext: { commandContext: { onTap: lockup.onTap } } });
      const factor = badgeText ? /(\d+(?:[.,]\d+)?)/.exec(badgeText)?.[1] : undefined;
      rows.push({
        idx: rows.length,
        itemKind: item.id || entity ? "video" : null,
        itemId: item.kind === "video" ? item.id : (entity ?? null),
        title: text(meta.title),
        subtitle: parts.join(" · ") || null,
        value: factor ? Number(factor.replace(",", ".")) : null,
        valueText: badgeText,
        share: null,
      });
    }
    if (!rows.length) continue;
    out.push({
      cardKey: typeof r.targetId === "string" ? r.targetId : "research_grid",
      variant: "default",
      label: null,
      sublabel: null,
      dimension: null,
      metric: null,
      timePeriod: null,
      exploreType: null,
      rows,
    });
  }
  return out;
}

/**
 * Reads a channel tab's `browse` answer: the line charts of its cards, the "when your viewers are on YouTube" grid, and
 * every card that lists rows (videos, channels, countries, devices, age groups, audience segments ...), plus the
 * research tab's grid of other creators' videos.
 *
 * Cards are told apart by their own stable keys (`accessibilityId`) and the stable key of their selected chip, never
 * by their English titles. Cards Studio repeats once per chip (all content, videos, Shorts) come back once per chip.
 */
export function parseChannelInsightTab(json: unknown, tab: ChannelInsightTab | null = null): ParsedChannelTab {
  if (!isObj(json)) throw new ParseError(P, V, "$", "not an object");
  const charts = collectCharts(json).map((c) => ({ ...c, cardKey: c.cardKey ? normalizeCardKey(c.cardKey) : null }));
  let heatmap: AudienceHeatmap | null = null;
  const lists: InsightList[] = [];
  const seen = new Map<string, number>();
  const walk = (v: unknown, path: string, depth: number) => {
    if (depth > 60) return;
    if (Array.isArray(v)) {
      v.forEach((x, i) => {
        walk(x, `${path}[${i}]`, depth + 1);
      });
      return;
    }
    if (!isObj(v)) return;
    const card = v.cardViewModel;
    if (isObj(card)) {
      const hms = collect(card.bodyContent, "audienceOnlineHeatmapViewModel").filter(isObj);
      if (hms.length) {
        heatmap ??= parseHeatmap(card, hms[0] as Record<string, unknown>, `${path}.cardViewModel`);
        return;
      }
      const key = normalizeCardKey(typeof card.accessibilityId === "string" ? card.accessibilityId : `card_${depth}`);
      let variant = selectedChipKey(card) ?? "default";
      const k = `${key}\u0000${variant}`;
      const n = (seen.get(k) ?? 0) + 1;
      seen.set(k, n);
      if (n > 1) variant = `${variant}#${n}`;
      const list = parseList(card, key, variant);
      if (list) lists.push(list);
      return;
    }
    for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`, depth + 1);
  };
  walk(json, "$", 0);
  lists.push(...parseResearchGrid(json));
  return { parserVersion: V, tab, charts, heatmap, lists };
}
