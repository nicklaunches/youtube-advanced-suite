import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CHANNEL_INSIGHT_BROWSE_IDS } from "../../src/core/catalog/insights.ts";
import { normalizeCardKey, parseChannelInsightTab, utcOffsetFromText } from "../../src/core/insights/channel-parse.ts";
import {
  channelVariant,
  decodeChannelParams,
  decodeContinuation,
  encodeChannelParams,
  encodeContinuation,
  fetchChannelInsightTab,
  firstContinuationToken,
  parseChannelVariant,
  replaceChannelInParams,
} from "../../src/core/insights/channel-request.ts";
import { ParseError } from "../../src/core/parsers/errors.ts";
import { FIXTURE_CHANNEL_ID, type Fixture } from "../../src/testing/demo.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { fixture } from "../support/helpers.ts";

type ChannelFixture = Extract<Fixture, { kind: "channel_insight" }>;
const fx = (name: string) => fixture<ChannelFixture>(`channel-insights/channel-${name}`);

describe("channel tab requests", () => {
  test("params: field 200 holding the channel id, as Studio's own tab links carry it", () => {
    const recorded = fx("overview").request as { browseId: string; params: string };
    assert.equal(recorded.browseId, CHANNEL_INSIGHT_BROWSE_IDS.overview);
    assert.equal(encodeChannelParams(FIXTURE_CHANNEL_ID, "overview"), recorded.params);
    assert.deepEqual(decodeChannelParams(recorded.params), { channelId: FIXTURE_CHANNEL_ID, rest: [] });
    assert.throws(() => encodeChannelParams("not-a-channel", "overview"), RangeError);
  });

  test("content type chips in a recorded page match the encoder", () => {
    const text = JSON.stringify(fx("content").response);
    for (const contentType of ["all", "videos", "posts"])
      assert.ok(text.includes(encodeChannelParams(FIXTURE_CHANNEL_ID, "content", { contentType })), contentType);
  });

  test("a period goes into the tab's own filter field", () => {
    const audience = decodeChannelParams(encodeChannelParams(FIXTURE_CHANNEL_ID, "audience", { period: "7d" }));
    assert.deepEqual(audience?.rest, [66, 2, 8, 8]);
    const content = decodeChannelParams(
      encodeChannelParams(FIXTURE_CHANNEL_ID, "content", { contentType: "videos", period: "90d" }),
    );
    assert.deepEqual(content?.rest, [50, 4, 8, 2, 16, 3]);
    assert.throws(() => encodeChannelParams(FIXTURE_CHANNEL_ID, "research", { period: "7d" }), RangeError);
    assert.throws(() => encodeChannelParams(FIXTURE_CHANNEL_ID, "audience", { contentType: "videos" }), RangeError);
  });

  test("variants name a request and read back", () => {
    assert.equal(channelVariant(), "default");
    assert.equal(channelVariant({ contentType: "videos", period: "90d" }), "videos+90d");
    assert.deepEqual(parseChannelVariant("videos+90d"), { contentType: "videos", period: "90d" });
    assert.deepEqual(parseChannelVariant("default"), {});
    assert.throws(() => parseChannelVariant("tomorrow"), RangeError);
  });

  test("the research page asks for its grid with a continuation for the same channel", () => {
    const token = firstContinuationToken(fx("research-page").response);
    assert.ok(token);
    const c = decodeContinuation(token);
    assert.equal(c?.browseId, CHANNEL_INSIGHT_BROWSE_IDS.research);
    assert.equal(decodeChannelParams(c?.params ?? "")?.channelId, FIXTURE_CHANNEL_ID);
    assert.equal((fx("research-grid").request as { continuation: string }).continuation, token);
    const round = encodeContinuation(CHANNEL_INSIGHT_BROWSE_IDS.research, c?.params ?? "");
    assert.deepEqual(decodeContinuation(round), c);
  });

  test("replacing the channel keeps the filters", () => {
    const p = encodeChannelParams(FIXTURE_CHANNEL_ID, "audience", { period: "90d" });
    const other = "UCFakeChannel00000000042";
    assert.deepEqual(decodeChannelParams(replaceChannelInParams(p, other) ?? ""), {
      channelId: other,
      rest: [66, 2, 8, 3],
    });
  });

  test("fetch: one request per tab, two for research (page, then its grid)", async () => {
    const t = FakeTransport.scripted([
      { status: 200, json: fx("research-page").response },
      { status: 200, json: fx("research-grid").response },
    ]);
    const ex = await fetchChannelInsightTab(t, FIXTURE_CHANNEL_ID, "research");
    assert.equal(ex.length, 2);
    assert.deepEqual(
      ex.map((e) => e.part),
      [0, 1],
    );
    assert.ok("continuation" in ((t.calls[1]?.body ?? {}) as object));
    const one = await fetchChannelInsightTab(
      FakeTransport.scripted([{ status: 200, json: fx("audience").response }]),
      FIXTURE_CHANNEL_ID,
      "audience",
    );
    assert.equal(one.length, 1);
    const signedOut = await fetchChannelInsightTab(
      FakeTransport.scripted([{ status: 401, json: {} }]),
      FIXTURE_CHANNEL_ID,
      "research",
    );
    assert.equal(signedOut.length, 1, "no continuation after a failed page");
  });
});

describe("channel tab parser", () => {
  test("the online-times grid: 7 days by 24 hours, levels 1 to 4, offset from the card's own text", () => {
    const r = parseChannelInsightTab(fx("audience").response, "audience");
    const h = r.heatmap;
    assert.ok(h);
    assert.equal(h.days.length, 7);
    assert.equal(h.cells.length, 168);
    assert.deepEqual(
      h.days.map((d) => d.label),
      ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    );
    assert.ok(h.cells.every((c) => c.level !== null && c.level >= 1 && c.level <= 4));
    assert.equal(h.cells[25]?.day, 1);
    assert.equal(h.cells[25]?.hour, 1);
    assert.equal(h.utcOffsetMinutes, 0);
    assert.equal(h.cardKey, "audience_online");
  });

  test("time zone text: an offset when the card states one, null when it does not", () => {
    assert.equal(utcOffsetFromText("‎Your local time (GMT-07:00) • Last 28 days"), -420);
    assert.equal(utcOffsetFromText("Your local time (GMT+05:30)"), 330);
    assert.equal(utcOffsetFromText("UTC"), 0);
    assert.equal(utcOffsetFromText("Last 28 days"), null);
    assert.equal(utcOffsetFromText(null), null);
    const studio = new FakeStudio({ videoCount: 3, days: 30 });
    const bare = studio.handle("/youtubei/v1/browse", {
      browseId: CHANNEL_INSIGHT_BROWSE_IDS.audience,
      params: encodeChannelParams(studio.channelId, "audience"),
      context: { client: { utcOffsetMinutes: 60 } },
    });
    assert.equal(parseChannelInsightTab((bare as { json: unknown }).json, "audience").heatmap?.utcOffsetMinutes, 60);
  });

  test("list cards come back by their stable key and selected chip, whatever their titles say", () => {
    const r = parseChannelInsightTab(fx("audience").response, "audience");
    const by = (key: string, variant = "default") => r.lists.find((l) => l.cardKey === key && l.variant === variant);
    const channels = by("competition");
    assert.ok(channels);
    assert.ok(channels.rows.length > 0);
    assert.ok(channels.rows.every((x) => x.itemKind === "channel" && /^UCFakeChannel\d{11}$/.test(x.itemId ?? "")));
    for (const v of ["audience_interests_default", "audience_interests_video", "audience_interests_shorts"]) {
      const l = by("interests", v);
      assert.ok(l, v);
      assert.ok(l.rows.every((x) => x.itemKind === "video" && /^FakeVid\d{4}$/.test(x.itemId ?? "")));
    }
    const geo = by("audience_top_geographies_all", "top_countries_CONTENT_ANALYSIS_TYPE_ALL_CONTENT");
    assert.ok(geo);
    assert.equal(geo.dimension, "COUNTRY");
    const sum = geo.rows.reduce((s, x) => s + (x.share ?? 0), 0);
    assert.ok(geo.rows.every((x) => x.share !== null) && sum > 0 && sum <= 1.0001);
    const segments = by("audience_segments");
    assert.equal(segments?.rows.length, 3);
    assert.ok(segments?.rows.every((x) => x.share !== null));
    const subs = by("watch_time_from_subscribers");
    assert.equal(subs?.rows.length, 2, "metric pairs under a bar become rows");
    assert.equal(
      r.lists.filter((l) => l.cardKey === "device_type").length,
      3,
      "one list per chip of a card Studio repeats",
    );
    assert.equal(normalizeCardKey("analytics_hub.FEanalytics_hub_channel_audience.competition"), "competition");
  });

  test("own videos in a list are read from their analytics link", () => {
    const r = parseChannelInsightTab(fx("overview").response, "overview");
    const top = r.lists.find((l) => l.cardKey === "top_content");
    assert.ok(top);
    assert.ok(top.rows.every((x) => x.itemKind === "video" && /^FakeVid\d{4}$/.test(x.itemId ?? "")));
    assert.ok(r.charts.some((c) => c.cardKey === "key_metric_views" && c.metric === "EXTERNAL_VIEWS"));
  });

  test("the research grid: other creators' videos with their outlier factor", () => {
    assert.deepEqual(parseChannelInsightTab(fx("research-page").response, "research").lists, []);
    const r = parseChannelInsightTab(fx("research-grid").response, "research");
    assert.equal(r.lists.length, 1);
    const grid = r.lists[0];
    assert.equal(grid?.cardKey, "content_research_grid");
    assert.equal(grid?.rows.length, 12);
    assert.ok(grid?.rows.every((x) => x.itemKind === "video" && x.value !== null && x.value >= 1));
  });

  test("an empty answer parses to nothing; a non-object throws", () => {
    assert.deepEqual(parseChannelInsightTab({}, "audience"), {
      parserVersion: 1,
      tab: "audience",
      charts: [],
      heatmap: null,
      lists: [],
    });
    assert.throws(() => parseChannelInsightTab("nope"), ParseError);
  });
});
