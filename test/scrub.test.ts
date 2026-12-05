import assert from "node:assert/strict";
import { test } from "node:test";
import { Scrubber, scrubFile } from "../scripts/scrub-fixture.ts";
import { isFakeId } from "../src/testing/fake-ids.ts";

const REAL_VIDEO = "aB3dE_6hI9k";
const OTHER_VIDEO = "Zz9-Yy8Xx7w";
const REAL_CHANNEL = "UCaB3dE_6hI9kL2mN4pQ6rS8";

const recording = {
  request: {
    nodes: [
      {
        key: "0__D",
        value: {
          query: {
            dimensions: [{ type: "TRAFFIC_SOURCE_DETAIL" }],
            metrics: [{ type: "EXTERNAL_VIEWS", includeTotal: true }],
            restricts: [{ dimension: { type: "VIDEO" }, inValues: [REAL_VIDEO] }],
            orders: [],
            timeRange: { dateIdRange: { inclusiveStart: 20261101, exclusiveEnd: 20261129 } },
            currency: "USD",
          },
        },
      },
      { key: "0__D_TSD", value: { getTrafficSources: { trafficSourceIds: [] } } },
    ],
    connectors: [
      { extractorParams: { resultKey: "0__D" }, fillerParams: { targetKey: "0__D_TSD", idFillerParams: {} } },
    ],
    context: { client: { visitorData: "secret" } },
  },
  status: 200,
  response: JSON.stringify({
    responseContext: { visitorData: "secret" },
    results: [
      {
        key: "0__D",
        value: {
          resultTable: {
            dimensionColumns: [
              {
                dimension: { type: "TRAFFIC_SOURCE_DETAIL" },
                strings: {
                  values: [`YT_RELATED.${OTHER_VIDEO}`, "YT_SEARCH.my private search", "EXT_URL.private-site.example"],
                },
              },
            ],
            metricColumns: [{ metric: { type: "EXTERNAL_VIEWS" }, counts: { values: [1200, 340, 56], total: 1596 } }],
            anomalyContext: { startDate: 20261101, endDate: 20261128 },
          },
        },
      },
      {
        key: "0__D_TSD",
        value: {
          getTrafficSources: {
            trafficSources: [
              {
                key: `YT_RELATED.${OTHER_VIDEO}`,
                value: {
                  id: { typeId: "TRAFFIC_SOURCE_TYPE.YT_RELATED", detail: `YT_RELATED.${OTHER_VIDEO}` },
                  videoId: OTHER_VIDEO,
                },
              },
              {
                key: "YT_SEARCH.my private search",
                value: {
                  id: { typeId: "TRAFFIC_SOURCE_TYPE.YT_SEARCH", detail: "YT_SEARCH.my private search" },
                  metadata: { title: "my private search" },
                },
              },
            ],
          },
        },
      },
      {
        key: "0__D_VID",
        value: {
          getCreatorVideos: {
            videos: [
              {
                videoId: OTHER_VIDEO,
                title: "My Secret Title",
                channelId: REAL_CHANNEL,
                trackingParams: "abc",
                lengthSeconds: "300",
              },
            ],
          },
        },
      },
    ],
  }),
};

test("scrubbing replaces ids, titles, terms and sites, drops tracking, keeps the structure", () => {
  const s = new Scrubber({ seed: "test" });
  const out = scrubFile(s, recording, "join/sample") as Record<string, unknown>;
  const text = JSON.stringify(out);
  for (const secret of [
    REAL_VIDEO,
    OTHER_VIDEO,
    REAL_CHANNEL,
    "My Secret Title",
    "my private search",
    "private-site",
    "visitorData",
    "secret",
    "trackingParams",
  ])
    assert.ok(!text.includes(secret), `${secret} must not survive`);
  const ids = text.match(/FakeVid\d{4}|UCFakeChannel\d{11}/g) ?? [];
  assert.ok(ids.length > 0 && ids.every(isFakeId));
  const res = out.response as {
    results: {
      key: string;
      value: Record<string, { trafficSources?: { key: string; value: { metadata?: { title: string } } }[] }>;
    }[];
  };
  assert.deepEqual(
    res.results.map((r) => r.key),
    ["0__D", "0__D_TSD", "0__D_VID"],
    "node keys stay",
  );
  const ts = res.results[1]?.value.getTrafficSources?.trafficSources ?? [];
  assert.match(ts[0]?.key ?? "", /^YT_RELATED\.FakeVid9\d{3}$/);
  assert.equal(
    ts[1]?.value.metadata?.title,
    (ts[1]?.key ?? "").split(".")[1],
    "a title that repeats the term gets the same placeholder",
  );
  const req = out.request as {
    nodes: { value: { query?: { timeRange: { dateIdRange: { inclusiveStart: number } } } } }[];
    context?: unknown;
  };
  assert.equal(req.context, undefined);
  assert.notEqual(req.nodes[0]?.value.query?.timeRange.dateIdRange.inclusiveStart, 20261101, "days are shifted");
});

test("the same original gets the same placeholder within a run", () => {
  const s = new Scrubber({ seed: "x" });
  assert.equal(s.video(REAL_VIDEO), s.video(REAL_VIDEO));
  assert.notEqual(s.video(REAL_VIDEO), s.video(OTHER_VIDEO));
  assert.equal(s.detailValue("YT_SEARCH.term"), s.detailValue("YT_SEARCH.term"));
});

test("numbers change but stay plausible; enums and error lines stay", () => {
  const s = new Scrubber({ seed: "n" });
  const v = s.count(1000, "c", 0);
  assert.ok(v !== 1000 && v > 400 && v < 1700);
  assert.equal(s.string("EXTERNAL_VIEWS", "type"), "EXTERNAL_VIEWS");
  assert.equal(s.string("Request contains an invalid argument.", "message"), "Request contains an invalid argument.");
  assert.match(s.string("https://example.org/private", "url"), /^https:\/\/example\.com\/u\/\d+$/);
});

test("a get_creator_channels answer keeps its shape, with placeholders for the channel, name, handle and pictures", () => {
  const s = new Scrubber({ seed: "t" });
  const out = JSON.stringify(
    scrubFile(
      s,
      {
        responseContext: { visitorData: "secret" },
        channels: [
          {
            channelId: REAL_CHANNEL,
            title: "My Real Channel",
            channelHandle: "@myrealhandle",
            thumbnailDetails: {
              thumbnails: [
                { url: "https://yt3.ggpht.com/RealPath123=s88-c-k-c0x00ffffff-no-rj", width: 88, height: 88 },
              ],
            },
            loggingDirectives: { trackingParams: "secret" },
          },
        ],
      },
      "creator/creator-channels",
    ),
  );
  for (const real of [REAL_CHANNEL, "My Real Channel", "myrealhandle", "ggpht", "RealPath123", "secret"])
    assert.equal(out.includes(real), false, real);
  assert.match(out, /"url":"https:\/\/avatar\.example\/picture-1=s88","width":88,"height":88/);
  assert.match(out, /"channelHandle":"@handle1"/);
  assert.match(out, /"kind":"creator_channels"/);
});
