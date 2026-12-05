import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { INSIGHT_BROWSE_IDS, INSIGHT_TABS } from "../../src/core/catalog/insights.ts";
import { parseInsightTab } from "../../src/core/insights/parse.ts";
import {
  buildInsightRequest,
  decodeInsightParams,
  encodeInsightParams,
  fetchInsightTab,
} from "../../src/core/insights/request.ts";
import { BROWSE_PATH } from "../../src/core/query/transport.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { fixture, type InsightFixture } from "../support/helpers.ts";

describe("insight requests", () => {
  test("params are base64 of seven fixed bytes and the video id", () => {
    const p = encodeInsightParams("FakeVid0001");
    const bytes = [...atob(p)].map((c) => c.charCodeAt(0));
    assert.deepEqual(bytes.slice(0, 7), [0xc2, 0x0c, 0x0f, 0x0a, 0x0d, 0x0a, 0x0b]);
    assert.equal(String.fromCharCode(...bytes.slice(7)), "FakeVid0001");
    assert.equal(decodeInsightParams(p), "FakeVid0001");
    assert.equal(decodeInsightParams(encodeURIComponent(p)), "FakeVid0001");
    assert.equal(decodeInsightParams("bm90IGl0"), null);
    assert.throws(() => encodeInsightParams("too-short"), RangeError);
  });

  test("one browse id per tab", () => {
    for (const tab of INSIGHT_TABS) {
      const r = buildInsightRequest("FakeVid0001", tab);
      assert.equal(r.path, BROWSE_PATH);
      assert.equal(r.body.browseId, INSIGHT_BROWSE_IDS[tab]);
      assert.equal(r.body.browseId, `FEanalytics_hub_video_${tab}`);
    }
  });

  test("fetchInsightTab records the exchange, and a transport error as status 0", async () => {
    const studio = new FakeStudio({ videoCount: 2, days: 10 });
    const ok = await fetchInsightTab(FakeTransport.fromStudio(studio), "FakeVid0001", "overview");
    assert.equal(ok.status, 200);
    assert.ok(parseInsightTab(ok.response, "overview").retention);
    const down = await fetchInsightTab(FakeTransport.scripted([new Error("closed")]), "FakeVid0001", "reach");
    assert.equal(down.status, 0);
    assert.match(down.error ?? "", /closed/);
  });
});

describe("parseInsightTab on recorded answers", () => {
  const cases: [string, number, boolean][] = [
    ["insights/long-overview", 2, true],
    ["insights/long-reach", 4, false],
    ["insights/long-audience", 2, false],
    ["insights/long-engagement", 5, true],
    ["insights/short-engagement", 5, true],
  ];
  for (const [name, charts, hasRetention] of cases) {
    test(`${name}: ${charts} charts, retention ${hasRetention ? "found" : "absent"}`, () => {
      const f = fixture<InsightFixture>(name);
      const r = parseInsightTab(f.response, f.tab);
      assert.equal(r.charts.length, charts);
      assert.equal(r.retention !== null, hasRetention);
      if (r.retention) {
        assert.equal(r.retention.identifiedBy, "explore_type");
        assert.equal(r.retention.points.length, 100);
        assert.equal(r.retention.points[0]?.position, 0);
        assert.ok(
          r.retention.points.every((p, i) => i === 0 || p.position >= (r.retention?.points[i - 1]?.position ?? 0)),
        );
      }
      for (const c of r.charts.filter((c) => !c.isRetention)) {
        assert.equal(c.domain, "time");
        assert.equal(c.exploreType, "TABLE_AND_CHART");
        assert.match(c.metric ?? "", /^[A-Z_]+$/);
      }
    });
  }

  test("retention is found by structure: labels are placeholders in fixtures, and changing them changes nothing", () => {
    const f = fixture<InsightFixture>("insights/long-overview");
    const relabelled = JSON.parse(
      JSON.stringify(f.response).replaceAll(/"label":"[^"]*"/g, '"label":"Something else"'),
    );
    const a = parseInsightTab(f.response, f.tab).retention;
    const b = parseInsightTab(relabelled, f.tab).retention;
    assert.ok(a && b);
    assert.deepEqual(a.points, b.points);
  });

  test("without the explore_type route parameter, the shape fallback still finds the curve", () => {
    const f = fixture<InsightFixture>("insights/short-engagement");
    const stripped = JSON.parse(JSON.stringify(f.response).replaceAll('"AUDIENCE_RETENTION"', '"SOMETHING_NEW"'));
    const r = parseInsightTab(stripped, f.tab);
    assert.equal(r.retention?.identifiedBy, "shape");
    assert.equal(r.retention?.points.length, 100);
    assert.deepEqual(r.retention?.points, parseInsightTab(f.response, f.tab).retention?.points);
  });

  test("Shorts retention can exceed 100 percent", () => {
    const f = fixture<InsightFixture>("insights/short-engagement");
    const r = parseInsightTab(f.response, f.tab);
    assert.ok(r.retention?.points.some((p) => p.pct > 100));
  });

  test("a response without charts parses to nothing", () => {
    assert.deepEqual(parseInsightTab({ contents: {} }, "reach"), {
      parserVersion: 1,
      tab: "reach",
      charts: [],
      retention: null,
    });
  });
});
