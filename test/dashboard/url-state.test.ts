import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { channelSwitchHref, patchHref, videoTabHref, viewHref } from "../../dashboard/lib/nav.ts";
import {
  breakdownUrlKey,
  choiceValue,
  countValue,
  flagValue,
  nextSort,
  parseChoice,
  parseCount,
  parseFlag,
  parseSort,
  slug,
  sortValue,
  tableParam,
  type UrlSort,
  variantValues,
} from "../../dashboard/lib/url-state.ts";

const search = (s: string) => new URLSearchParams(s);
const SHARED = "channel=demo&days=28";

describe("view state in the URL: the helper", () => {
  const views: UrlSort = { key: "views", dir: "desc" };
  const keys = ["title", "views", "EXTERNAL_WATCH_TIME", "published"];

  test("a sort is written as key.dir and read back", () => {
    const s: UrlSort = { key: "title", dir: "asc" };
    assert.equal(sortValue(s, views), "title.asc");
    assert.deepEqual(parseSort("title.asc", keys, views), s);
    assert.deepEqual(parseSort("EXTERNAL_WATCH_TIME.desc", keys, views), { key: "EXTERNAL_WATCH_TIME", dir: "desc" });
    assert.deepEqual(parseSort(sortValue({ key: "views", dir: "asc" }, views), keys, views), {
      key: "views",
      dir: "asc",
    });
  });

  test("the default sort writes no parameter, and a table without a default writes every sort", () => {
    assert.equal(sortValue(views, views), null);
    assert.equal(sortValue({ ...views }, { key: "views", dir: "desc" }), null);
    assert.equal(sortValue(views, null), "views.desc");
    assert.equal(sortValue(null, views), null);
  });

  test("a missing, unknown or malformed sort falls back to the default without an error", () => {
    for (const v of [
      null,
      undefined,
      "",
      "views",
      ".desc",
      "views.",
      "views.up",
      "views.DESC",
      "nosuch.asc",
      "Views.asc",
      "title.asc.desc",
      "<script>.asc",
    ])
      assert.deepEqual(parseSort(v, keys, views), views, String(v));
    assert.equal(parseSort("nosuch.asc", keys, null), null);
  });

  test("a click on a header flips the same column, and starts another one high first when numeric", () => {
    assert.deepEqual(nextSort(views, "views", true), { key: "views", dir: "asc" });
    assert.deepEqual(nextSort({ key: "views", dir: "asc" }, "views", true), views);
    assert.deepEqual(nextSort(views, "title"), { key: "title", dir: "asc" });
    assert.deepEqual(nextSort(null, "views", true), views);
  });

  test("switches, choices and counts leave their defaults out and refuse anything else", () => {
    assert.equal(parseFlag("1"), true);
    for (const v of [null, undefined, "", "0", "true", "yes", "11"]) assert.equal(parseFlag(v), false, String(v));
    assert.equal(flagValue(true), "1");
    assert.equal(flagValue(false), null);

    const zones = ["studio", "browser"] as const;
    assert.equal(parseChoice("browser", zones), "browser");
    for (const v of [null, "", "Browser", "utc"]) assert.equal(parseChoice(v, zones), "studio", String(v));
    assert.equal(choiceValue("studio", zones), null);
    assert.equal(choiceValue("browser", zones), "browser");
    assert.equal(parseChoice("x", []), null);

    assert.equal(parseCount("3"), 3);
    for (const v of [null, "", "0", "-2", "1.5", "abc", "9999999", "2e3"]) assert.equal(parseCount(v), 1, String(v));
    assert.equal(parseCount("40", 10), 1);
    assert.equal(countValue(1), null);
    assert.equal(countValue(4), "4");
  });

  test("names stay short and readable, and tables on one page never share one", () => {
    assert.equal(tableParam("top", "sort"), "top.sort");
    assert.equal(tableParam("details", "q"), "details.q");
    assert.equal(tableParam("runs", "all"), "runs.all");
    assert.equal(slug("New viewers"), "new-viewers");
    assert.equal(slug("  Source types! "), "source-types");
    assert.deepEqual(variantValues(["All", "Videos", "Shorts"]), ["all", "videos", "shorts"]);
    assert.deepEqual(variantValues(["All", "All", "?"]), ["all", "all-2", "3"]);

    assert.equal(breakdownUrlKey("COUNTRY", "lifetime"), "by-country");
    assert.equal(breakdownUrlKey("DEVICE_PLATFORM_TYPE", "lifetime"), "by-device");
    assert.equal(breakdownUrlKey("COUNTRY", "since_publish_28d"), "by-country-since-publish-28d");
    assert.equal(breakdownUrlKey("SOME_NEW_DIMENSION", "lifetime"), "by-some-new-dimension");
    const video = [
      "totals",
      "captures",
      ...["TRAFFIC_SOURCE_TYPE", "COUNTRY", "DEVICE_PLATFORM_TYPE", "VIEWER_AGE", "VIEWER_GENDER"].flatMap((d) => [
        breakdownUrlKey(d, "lifetime"),
        breakdownUrlKey(d, "last_28_days"),
      ]),
    ];
    assert.equal(new Set(video).size, video.length);
  });
});

describe("view state in the URL: a table", () => {
  const TOP = tableParam("top", "sort");
  const fallback: UrlSort = { key: "views", dir: "desc" };
  const keys = ["title", "views", "published"];

  test("sorting the Overview's top videos writes the sort, and the same URL reads it back", () => {
    const sorted = nextSort(fallback, "title");
    const href = patchHref("/", search(SHARED), { [TOP]: sortValue(sorted, fallback) });
    assert.equal(href, "/?channel=demo&days=28&top.sort=title.asc");
    const back = new URL(href, "http://127.0.0.1").searchParams;
    assert.deepEqual(parseSort(back.get(TOP), keys, fallback), sorted);
  });

  test("going back to the default sort removes the parameter", () => {
    const href = patchHref("/", search(`${SHARED}&top.sort=title.asc`), { [TOP]: sortValue(fallback, fallback) });
    assert.equal(href, "/?channel=demo&days=28");
  });

  test("two tables on one page keep their own state", () => {
    const href = patchHref("/history", search(`${SHARED}&daily.sort=day.asc`), {
      [tableParam("totals", "sort")]: "title.asc",
      [tableParam("totals", "q")]: "tutorial",
    });
    const p = new URL(href, "http://127.0.0.1").searchParams;
    assert.equal(p.get("daily.sort"), "day.asc");
    assert.equal(p.get("totals.sort"), "title.asc");
    assert.equal(p.get("totals.q"), "tutorial");
  });

  test("a sort, filter and Show all stay on a channel switch and go with a page change or a video tab", () => {
    const state = `${SHARED}&top.sort=title.asc&top.q=how&top.all=1`;
    assert.equal(
      channelSwitchHref("/", search(state), "other"),
      "/?channel=other&days=28&top.sort=title.asc&top.q=how&top.all=1",
    );
    assert.equal(viewHref(search(state), "/traffic"), "/traffic?channel=demo&days=28");
    assert.equal(
      videoTabHref(search(`${SHARED}&id=FakeVid0001&tab=traffic&details.sort=title.asc`), "summary"),
      "/video?channel=demo&days=28&id=FakeVid0001",
    );
  });
});

describe("view state in the URL: beyond tables", () => {
  test("Show more of the Comments view is a page count that a channel switch drops", () => {
    const href = patchHref("/comments", search(`${SHARED}&unanswered=1`), { pages: countValue(3) });
    assert.equal(href, "/comments?channel=demo&days=28&unanswered=1&pages=3");
    assert.equal(parseCount(new URL(href, "http://127.0.0.1").searchParams.get("pages")), 3);
    assert.equal(
      channelSwitchHref("/comments", search(`${SHARED}&q=hi&pages=3`), "other"),
      "/comments?channel=other&days=28&q=hi",
    );
  });

  test("a card's variant and the online-times zone stay on a channel switch", () => {
    const state = `${SHARED}&audience_top_geographies.v=videos&zone=browser`;
    assert.equal(
      channelSwitchHref("/audience", search(state), "other"),
      "/audience?channel=other&days=28&audience_top_geographies.v=videos&zone=browser",
    );
    const values = variantValues(["All", "Videos", "Shorts"]);
    const p = search(state);
    assert.equal(parseChoice(p.get("audience_top_geographies.v"), values), "videos");
    assert.equal(parseChoice(p.get("zone"), ["studio", "browser"] as const), "browser");
  });
});
