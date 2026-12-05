import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Meta } from "../../dashboard/lib/api.ts";
import {
  AVG_DURATION,
  byViewsFirst,
  CTR,
  cardPeriodLabel,
  dimensionLabel,
  dimensionValueLabel,
  duration,
  formatChange,
  formatDay,
  formatMultiple,
  formatNumber,
  formatTick,
  formatValue,
  humanize,
  IMPRESSIONS,
  metricKeys,
  metricLabel,
  periodLabel,
  shortMetricLabel,
  sourceLabel,
  VIEWS,
  WATCH_TIME,
} from "../../dashboard/lib/format.ts";

const meta: Meta = {
  metrics: [
    { key: VIEWS, unit: "counts", label: "Views" },
    { key: WATCH_TIME, unit: "milliseconds", label: "Watch time (hours)" },
    { key: AVG_DURATION, unit: "milliseconds", label: "Average view duration" },
    { key: CTR, unit: "percentages", label: "Impressions click-through rate" },
    { key: IMPRESSIONS, unit: "counts", label: "Impressions" },
    { key: "SOME_RATIO", unit: "ratios", label: null },
    { key: "ESTIMATED_EARNINGS", unit: "earnings", label: null },
  ],
  metricLabels: { [VIEWS]: "Views", [WATCH_TIME]: "Watch time (hours)", [CTR]: "Impressions click-through rate" },
  dimensionLabels: { TRAFFIC_SOURCE_TYPE: "Traffic source" },
  trafficSources: [{ type: "YT_SEARCH", label: "YouTube search", detailKind: "search_term" }],
};

describe("dashboard number formatting", () => {
  test("counts are whole numbers with thousands separators", () => {
    assert.equal(formatValue(meta, VIEWS, 1234567.4), "1,234,567");
    assert.equal(formatValue(meta, VIEWS, 0), "0");
  });

  test("missing values read n/a, never zero", () => {
    for (const v of [null, undefined, Number.NaN]) assert.equal(formatValue(meta, VIEWS, v), "n/a");
    assert.equal(formatNumber(null), "n/a");
    assert.equal(formatNumber(undefined, 1), "n/a");
  });

  test("watch time is shown in hours, with one decimal below 100 hours", () => {
    assert.equal(formatValue(meta, WATCH_TIME, 5_400_000), "1.5 h");
    assert.equal(formatValue(meta, WATCH_TIME, 99 * 3_600_000), "99.0 h");
    assert.equal(formatValue(meta, WATCH_TIME, 2180.4 * 3_600_000), "2,180 h");
  });

  test("other millisecond metrics are durations", () => {
    assert.equal(formatValue(meta, AVG_DURATION, 490_000), "8:10");
    assert.equal(formatValue(meta, AVG_DURATION, 3_725_000), "1:02:05");
  });

  test("percentages, ratios and earnings", () => {
    assert.equal(formatValue(meta, CTR, 5.456), "5.5%");
    assert.equal(formatValue(meta, "SOME_RATIO", 1.234), "1.23");
    assert.equal(formatValue(meta, "ESTIMATED_EARNINGS", 12), "12.00");
  });

  test("without metadata, _VTR keys are percentages and the rest are counts", () => {
    assert.equal(formatValue(null, CTR, 4), "4.0%");
    assert.equal(formatValue(null, WATCH_TIME, 1500), "1,500");
  });

  test("durations", () => {
    assert.equal(duration(0), "0:00");
    assert.equal(duration(59.6), "1:00");
    assert.equal(duration(61), "1:01");
    assert.equal(duration(3600), "1:00:00");
  });

  test("axis ticks are compact", () => {
    assert.equal(formatTick(meta, VIEWS, 12_500), "12.5K");
    assert.equal(formatTick(meta, WATCH_TIME, 3_600_000 * 1500), "1.5K h");
    assert.equal(formatTick(meta, AVG_DURATION, 90_000), "1:30");
    assert.equal(formatTick(meta, CTR, 4), "4%");
  });

  test("formatNumber digits", () => {
    assert.equal(formatNumber(1234.567), "1,235");
    assert.equal(formatNumber(1234.567, 1), "1,234.6");
    assert.equal(formatNumber(1234.567, 2), "1,234.57");
  });

  test("changes carry a sign and an arrow, so colour is never the only cue", () => {
    assert.deepEqual(formatChange(110, 100), { text: "▲ +10.0%", direction: "up" });
    assert.deepEqual(formatChange(90, 100), { text: "▼ -10.0%", direction: "down" });
    assert.deepEqual(formatChange(100, 100), { text: "no change", direction: "flat" });
    assert.deepEqual(formatChange(100.01, 100), { text: "no change", direction: "flat" });
    assert.deepEqual(formatChange(5, 0), { text: "new", direction: "up" });
    assert.deepEqual(formatChange(0, 0), { text: "no change", direction: "flat" });
    assert.deepEqual(formatChange(-5, -10), { text: "▲ +50.0%", direction: "up" });
    assert.deepEqual(formatChange(null, 10), { text: "no earlier data", direction: "none" });
    assert.deepEqual(formatChange(10, undefined), { text: "no earlier data", direction: "none" });
  });

  test("rises above 1,000% read as a multiple of the previous value", () => {
    assert.deepEqual(formatChange(1100, 100), { text: "▲ +1,000%", direction: "up" });
    assert.deepEqual(formatChange(1101, 100), { text: "▲ 11.0×", direction: "up" });
    assert.deepEqual(formatChange(1790, 100), { text: "▲ 17.9×", direction: "up" });
    assert.deepEqual(formatChange(168_700, 100), { text: "▲ 1,687×", direction: "up" });
    assert.deepEqual(formatChange(100, -5), { text: "▲ +2,100%", direction: "up" }, "no multiple of a negative value");
    assert.deepEqual(formatChange(-200, 10), { text: "▼ -2,100%", direction: "down" });
  });

  test("multiples", () => {
    assert.equal(formatMultiple(17.94), "17.9");
    assert.equal(formatMultiple(99.94), "99.9");
    assert.equal(formatMultiple(1687.4), "1,687");
  });

  test("days and periods", () => {
    assert.equal(formatDay("2026-11-30"), "Nov 30, 2026");
    assert.equal(formatDay("2026-11-30T23:59:00Z"), "Nov 30, 2026");
    assert.equal(formatDay(null), "n/a");
    assert.equal(periodLabel("lifetime"), "Lifetime");
    assert.equal(periodLabel("28d"), "Last 28 days");
    assert.equal(periodLabel("2026-11-01..2026-11-30"), "Nov 1, 2026 to Nov 30, 2026");
    assert.equal(periodLabel("something_else"), "something_else");
    assert.equal(cardPeriodLabel(null), "the card's own period");
    assert.equal(cardPeriodLabel("since_publish"), "since publish");
    assert.equal(cardPeriodLabel("last_28_days"), "last 28 days");
  });

  test("labels come from the metadata, else from the key", () => {
    assert.equal(humanize("SUBSCRIBERS_NET_CHANGE"), "Subscribers net change");
    assert.equal(metricLabel(meta, CTR), "Impressions click-through rate");
    assert.equal(metricLabel(null, "RATINGS_LIKES"), "Ratings likes");
    assert.equal(shortMetricLabel(meta, CTR), "CTR");
    assert.equal(shortMetricLabel(meta, VIEWS), "Views");
    assert.equal(dimensionLabel(meta, "TRAFFIC_SOURCE_TYPE"), "Traffic source");
    assert.equal(dimensionLabel(null, "DEVICE_PLATFORM_TYPE"), "Device platform type");
    assert.equal(sourceLabel(meta, "YT_SEARCH"), "YouTube search");
    assert.equal(sourceLabel(meta, "EXT_URL"), "Ext url");
  });

  test("breakdown values read as people say them", () => {
    assert.equal(dimensionValueLabel(meta, "TRAFFIC_SOURCE_TYPE", "YT_SEARCH"), "YouTube search");
    assert.equal(dimensionValueLabel(meta, "COUNTRY", "DE"), "Germany");
    assert.equal(dimensionValueLabel(meta, "VIEWER_AGE", "AGE_18_24"), "18 to 24");
    assert.equal(dimensionValueLabel(meta, "VIEWER_AGE", "AGE_65_PLUS"), "65 and over");
    assert.equal(dimensionValueLabel(meta, "DEVICE_PLATFORM_TYPE", "MOBILE_PHONE"), "Mobile phone");
    assert.equal(dimensionValueLabel(meta, "CITY", "Springfield"), "Springfield");
    assert.equal(dimensionValueLabel(meta, "COUNTRY", "DE", "Stated label"), "Stated label");
  });

  test("metric keys put views first, then the rest in order", () => {
    assert.deepEqual(["B", VIEWS, "A"].sort(byViewsFirst), [VIEWS, "A", "B"]);
    assert.deepEqual(metricKeys([{ values: { Z: 1, [VIEWS]: 2 } }, { values: { A: null } }]), [VIEWS, "A", "Z"]);
    assert.deepEqual(metricKeys([]), []);
  });
});
