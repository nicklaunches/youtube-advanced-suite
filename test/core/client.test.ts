import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { dateRange, type QuerySpec, videoRestrict } from "../../src/core/query/builder.ts";
import { JoinClient, type JoinExchange } from "../../src/core/query/client.ts";
import type { TransportResponse } from "../../src/core/query/transport.ts";
import type { JoinNode, JoinRequestBody } from "../../src/core/query/types.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";
import { fixture, type JoinFixture } from "../support/helpers.ts";

const studio = new FakeStudio({ videoCount: 4, days: 30 });
const range = dateRange(studio.startDay, studio.endDay);
const spec = (id: string, dimensions: string[], metrics: string[], extra: Partial<QuerySpec> = {}): QuerySpec => ({
  id,
  dimensions,
  metrics,
  range,
  ...extra,
});
const noSleep = async () => {};
const queryNodes = (body: unknown) =>
  (body as JoinRequestBody).nodes.filter(
    (n): n is Extract<JoinNode, { value: { query: unknown } }> => "query" in n.value,
  );

/** Studio's behaviour for an invalid combination it was not known for: every node of the request fails. */
function refusing(metric: string) {
  return new FakeTransport((path, body) => {
    const nodes = queryNodes(body);
    if (nodes.some((n) => n.value.query.metrics.some((m) => m.type === metric)))
      return {
        status: 200,
        json: {
          results: (body as JoinRequestBody).nodes.map((n) => ({
            key: n.key,
            value: { failure: { errorCode: "INVALID_ARGUMENT" } },
          })),
        },
      };
    return studio.handle(path, body);
  });
}

describe("JoinClient", () => {
  test("runs a batch and returns outcomes in input order", async () => {
    const transport = FakeTransport.fromStudio(studio);
    const exchanges: JoinExchange[] = [];
    const client = new JoinClient({ transport, sleep: noSleep, onExchange: (e) => void exchanges.push(e) });
    const out = await client.run([
      spec("daily", ["DAY"], ["EXTERNAL_VIEWS"]),
      spec("totals", [], ["EXTERNAL_VIEWS", "EXTERNAL_WATCH_TIME"]),
      spec("videos", ["VIDEO"], ["EXTERNAL_VIEWS"], { lookups: ["videos"] }),
    ]);
    assert.deepEqual(
      out.map((o) => [o.id, o.status, o.attempts]),
      [
        ["daily", "ok", 1],
        ["totals", "ok", 1],
        ["videos", "ok", 1],
      ],
    );
    assert.equal(transport.calls.length, 1);
    assert.ok(out[2]?.lookups.videos, "side table returned with the node");
    assert.deepEqual(
      exchanges[0]?.nodes.map((n) => n.id),
      ["daily", "totals", "videos"],
    );
  });

  test("an empty table is `empty`, not `ok`", async () => {
    const client = new JoinClient({ transport: FakeTransport.fromStudio(studio), sleep: noSleep });
    const [o] = await client.run([
      spec("nothing", ["COUNTRY"], ["EXTERNAL_VIEWS"], { restricts: [videoRestrict(["FakeVid0999"])] }),
    ]);
    assert.equal(o?.status, "empty");
  });

  test("one invalid node fails the batch; the client retries node by node and keeps the good ones", async () => {
    const transport = refusing("SHARINGS");
    const client = new JoinClient({ transport, sleep: noSleep });
    const out = await client.run([
      spec("a", ["COUNTRY"], ["EXTERNAL_VIEWS"]),
      spec("bad", ["COUNTRY"], ["SHARINGS"]),
      spec("b", ["DAY"], ["EXTERNAL_VIEWS"]),
    ]);
    assert.deepEqual(
      out.map((o) => [o.id, o.status]),
      [
        ["a", "ok"],
        ["bad", "invalid"],
        ["b", "ok"],
      ],
    );
    assert.equal(out[1]?.error?.code, "invalid_argument");
    assert.deepEqual(
      out.map((o) => o.attempts),
      [2, 2, 2],
    );
    assert.equal(transport.calls.length, 4, "one batch, then each node alone");
  });

  test("without allowFailureResultNodes the same refusal is a bare HTTP 400, handled the same way", async () => {
    const transport = new FakeTransport((_path, body) => {
      const nodes = queryNodes(body);
      if (nodes.some((n) => n.value.query.metrics.some((m) => m.type === "SHARINGS")))
        return {
          status: 400,
          json: { error: { code: 400, message: "Request contains an invalid argument.", status: "INVALID_ARGUMENT" } },
        };
      return studio.handle("/youtubei/v1/yta_web/join", body);
    });
    const out = await new JoinClient({ transport, sleep: noSleep }).run([
      spec("a", ["COUNTRY"], ["EXTERNAL_VIEWS"]),
      spec("bad", ["COUNTRY"], ["SHARINGS"]),
    ]);
    assert.deepEqual(
      out.map((o) => [o.id, o.status, o.error?.code]),
      [
        ["a", "ok", undefined],
        ["bad", "invalid", "invalid_argument"],
      ],
    );
  });

  test("a name the catalog does not know is sent alone, so a 400 for it cannot fail other nodes", async () => {
    const transport = FakeTransport.fromStudio(studio);
    const out = await new JoinClient({ transport, sleep: noSleep }).run([
      spec("a", ["COUNTRY"], ["EXTERNAL_VIEWS"]),
      spec("typo", ["COUNTRY"], ["EXTERNAL_VIEWZ"]),
      spec("b", ["DAY"], ["EXTERNAL_VIEWS"]),
    ]);
    assert.deepEqual(
      out.map((o) => [o.id, o.status]),
      [
        ["a", "ok"],
        ["typo", "invalid"],
        ["b", "ok"],
      ],
    );
    assert.equal(out[1]?.error?.code, "unknown_enum");
    assert.match(out[1]?.error?.message ?? "", /EXTERNAL_VIEWZ/);
    assert.equal(transport.calls.length, 2);
  });

  test("a 400 naming one node (recorded answer) makes that node invalid and resends the rest together", async () => {
    const recorded = fixture<JoinFixture>("errors/unknown-enum-400");
    let n = 0;
    const transport = new FakeTransport((path, body) =>
      n++ === 0 ? { status: recorded.status, json: recorded.response } : studio.handle(path, body),
    );
    const out = await new JoinClient({ transport, sleep: noSleep }).run([
      spec("a", ["COUNTRY"], ["EXTERNAL_VIEWS"]),
      spec("named", ["COUNTRY"], ["EXTERNAL_VIEWS"]),
      spec("b", ["DAY"], ["EXTERNAL_VIEWS"]),
    ]);
    assert.deepEqual(
      out.map((o) => [o.id, o.status, o.error?.code]),
      [
        ["a", "ok", undefined],
        ["named", "invalid", "unknown_enum"],
        ["b", "ok", undefined],
      ],
    );
    assert.equal(transport.calls.length, 2);
    assert.deepEqual(queryNodes(transport.calls[1]?.body).length, 2);
  });

  test("transient answers are retried with backoff, then fail", async () => {
    const sleeps: number[] = [];
    const transport = FakeTransport.scripted([
      { status: 503, json: {} },
      new Error("socket hang up"),
      { status: 429, json: {} },
    ]);
    const [o] = await new JoinClient({
      transport,
      transientRetries: 2,
      backoffMs: 10,
      sleep: async (ms) => void sleeps.push(ms),
    }).run([spec("t", [], ["EXTERNAL_VIEWS"])]);
    assert.equal(o?.status, "failed");
    assert.equal(o?.error?.code, "http_429");
    assert.deepEqual(sleeps, [10, 20]);
  });

  test("a recovered transient error succeeds", async () => {
    let n = 0;
    const transport = new FakeTransport(
      (path, body): TransportResponse => (n++ === 0 ? { status: 502, json: {} } : studio.handle(path, body)),
    );
    const [o] = await new JoinClient({ transport, sleep: noSleep }).run([spec("t", [], ["EXTERNAL_VIEWS"])]);
    assert.equal(o?.status, "ok");
  });

  test("signed out stops the run: later batches fail without being sent", async () => {
    const transport = FakeTransport.scripted([{ status: 401, json: {} }]);
    const specs = Array.from({ length: 30 }, (_, i) => spec(`s${i}`, ["COUNTRY"], ["EXTERNAL_VIEWS"]));
    const out = await new JoinClient({ transport, concurrency: 1, sleep: noSleep }).run(specs);
    assert.ok(out.every((o) => o.status === "failed" && o.error?.code === "signed_out"));
    assert.equal(transport.calls.length, 1);
  });

  test("specs the catalog rules out are never sent", async () => {
    const transport = FakeTransport.fromStudio(studio);
    const [o] = await new JoinClient({ transport, sleep: noSleep }).run([
      spec("x", ["TRAFFIC_SOURCE_TYPE"], ["ESTIMATED_UNIQUE_VIEWERS"]),
    ]);
    assert.deepEqual([o?.status, o?.error?.code, o?.attempts], ["invalid", "incompatible", 0]);
    assert.equal(transport.calls.length, 0);
  });

  test("other per-node failure codes are `failed` with the code", async () => {
    const transport = new FakeTransport((_p, body) => ({
      status: 200,
      json: {
        results: (body as JoinRequestBody).nodes.map((n) => ({
          key: n.key,
          value: { failure: { errorCode: "UNKNOWN" } },
        })),
      },
    }));
    const [o] = await new JoinClient({ transport, sleep: noSleep }).run([spec("c", ["COUNTRY"], ["EXTERNAL_VIEWS"])]);
    assert.deepEqual([o?.status, o?.error?.code], ["failed", "unknown"]);
  });
});
