import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  activeView,
  channelSwitchHref,
  legacyVideoHref,
  parseFromView,
  parseVideoTab,
  VIDEO_TABS,
  VIEWS,
  videoBackLink,
  videoHref,
  videoLinkHref,
  videoTabFor,
  videoTabHref,
  viewLabel,
  viewOfPath,
} from "../../dashboard/lib/nav.ts";

const search = (s: string) => new URLSearchParams(s);
const SHARED = "channel=demo&days=28";

describe("dashboard video navigation", () => {
  test("the video tab comes from ?tab=, Summary when missing or unknown", () => {
    for (const t of VIDEO_TABS) assert.equal(parseVideoTab(t.key), t.key);
    for (const v of [null, undefined, "", "Summary", "RETENTION", "overview", "../traffic", "audience"])
      assert.equal(parseVideoTab(v), "summary", String(v));
  });

  test("the view to go back to comes from ?from=, Overview when missing or unknown", () => {
    for (const v of VIEWS) assert.equal(parseFromView(v.key).key, v.key);
    for (const v of [
      null,
      "",
      "video",
      "/traffic",
      "https://example.invalid/",
      "//example.invalid",
      "Traffic",
      "summary",
    ])
      assert.equal(parseFromView(v).key, "overview", String(v));
  });

  test("the channel view of a path", () => {
    assert.equal(viewOfPath("/")?.key, "overview");
    assert.equal(viewOfPath("/traffic")?.key, "traffic");
    assert.equal(viewOfPath("/comments/")?.key, "comments");
    assert.equal(viewOfPath("/video"), null);
    assert.equal(viewOfPath("/elsewhere"), null);
    assert.equal(viewLabel("/video"), "Video");
    assert.equal(viewLabel("/history"), "History");
  });

  test("a video link opens the tab that matches the view", () => {
    assert.equal(videoTabFor("retention"), "retention");
    assert.equal(videoTabFor("traffic"), "traffic");
    assert.equal(videoTabFor("comments"), "comments");
    assert.equal(videoTabFor("overview"), "summary");
    assert.equal(videoTabFor("audience"), "summary");
    assert.equal(videoTabFor("history"), "summary");
  });

  test("video links keep the channel and period and leave out the defaults", () => {
    const s = search(`${SHARED}&metric=EXTERNAL_VIEWS&q=hello`);
    assert.equal(videoHref(s, "FakeVid0001"), "/video?channel=demo&days=28&id=FakeVid0001");
    assert.equal(
      videoHref(s, "FakeVid0001", { tab: "traffic", from: "traffic" }),
      "/video?channel=demo&days=28&id=FakeVid0001&tab=traffic&from=traffic",
    );
    assert.equal(
      videoHref(search("channel=demo&start=2026-11-01&end=2026-11-20"), "FakeVid0001", { from: "audience" }),
      "/video?channel=demo&start=2026-11-01&end=2026-11-20&id=FakeVid0001&from=audience",
    );
  });

  test("the link a video gets on each page", () => {
    const s = search(SHARED);
    const id = "FakeVid0002";
    assert.equal(videoLinkHref("/", s, id), `/video?${SHARED}&id=${id}`);
    assert.equal(videoLinkHref("/audience", s, id), `/video?${SHARED}&id=${id}&from=audience`);
    assert.equal(videoLinkHref("/history", s, id), `/video?${SHARED}&id=${id}&from=history`);
    assert.equal(videoLinkHref("/retention", s, id), `/video?${SHARED}&id=${id}&tab=retention&from=retention`);
    assert.equal(videoLinkHref("/traffic", s, id), `/video?${SHARED}&id=${id}&tab=traffic&from=traffic`);
    assert.equal(videoLinkHref("/comments", s, id), `/video?${SHARED}&id=${id}&tab=comments&from=comments`);
    const inVideo = search(`${SHARED}&id=FakeVid0001&tab=traffic&from=audience&source=YT_RELATED`);
    assert.equal(videoLinkHref("/video", inVideo, id), `/video?${SHARED}&id=${id}&tab=traffic&from=audience`);
  });

  test("switching tabs keeps the video and the way back and drops the tab's own controls", () => {
    const s = search(`${SHARED}&id=FakeVid0001&tab=retention&from=audience&snapshot=2026-11-20&compare=2026-11-10`);
    assert.equal(videoTabHref(s, "summary"), `/video?${SHARED}&id=FakeVid0001&from=audience`);
    assert.equal(videoTabHref(s, "history"), `/video?${SHARED}&id=FakeVid0001&tab=history&from=audience`);
    assert.equal(
      videoTabHref(search(`${SHARED}&id=FakeVid0001&from=nowhere`), "comments"),
      `/video?${SHARED}&id=FakeVid0001&tab=comments`,
    );
  });

  test("the back pill returns to the view the video was opened from, never to an outside address", () => {
    const back = (from: string) => videoBackLink(search(`${SHARED}&id=FakeVid0001&tab=history&from=${from}`));
    assert.deepEqual(back("audience"), { href: `/audience?${SHARED}`, label: "Audience" });
    assert.deepEqual(back("retention"), { href: `/retention?${SHARED}`, label: "Retention" });
    assert.deepEqual(back(""), { href: `/?${SHARED}`, label: "Overview" });
    assert.deepEqual(back(encodeURIComponent("https://example.invalid/")), { href: `/?${SHARED}`, label: "Overview" });
    assert.deepEqual(videoBackLink(search("id=FakeVid0001")), { href: "/", label: "Overview" });
  });

  test("the top bar marks the view, or inside a video the view it was opened from", () => {
    assert.equal(activeView("/traffic", search("")), "traffic");
    assert.equal(activeView("/video", search("from=audience")), "audience");
    assert.equal(activeView("/video", search("from=bogus")), "overview");
    assert.equal(activeView("/video", null), null);
    assert.equal(activeView("/elsewhere", search("")), null);
  });

  test("old one-video addresses move to the video's matching tab with their parameters", () => {
    assert.equal(
      legacyVideoHref("/retention", search(`${SHARED}&id=FakeVid0001&snapshot=2026-11-20&compare=2026-11-10`)),
      `/video?${SHARED}&id=FakeVid0001&snapshot=2026-11-20&compare=2026-11-10&tab=retention&from=retention`,
    );
    assert.equal(
      legacyVideoHref("/traffic", search(`${SHARED}&id=FakeVid0001&source=YT_SEARCH&period=lifetime`)),
      `/video?${SHARED}&id=FakeVid0001&source=YT_SEARCH&period=lifetime&tab=traffic&from=traffic`,
    );
    assert.equal(
      legacyVideoHref("/traffic", search("id=FakeVid0001&from=history")),
      "/video?id=FakeVid0001&from=history&tab=traffic",
    );
    assert.equal(
      legacyVideoHref("/traffic", search("id=FakeVid0001&from=overview")),
      "/video?id=FakeVid0001&tab=traffic",
    );
    assert.equal(legacyVideoHref("/retention", search(SHARED)), null);
    assert.equal(legacyVideoHref("/history", search("id=FakeVid0001")), null);
    assert.equal(legacyVideoHref("/video", search("id=FakeVid0001")), null);
  });

  test("a channel switch inside a video lands on the view the video was opened from", () => {
    assert.equal(
      channelSwitchHref("/video", search(`${SHARED}&id=FakeVid0001&tab=traffic&from=audience`), "other"),
      "/audience?channel=other&days=28",
    );
    assert.equal(
      channelSwitchHref("/retention", search(`${SHARED}&snapshot=2026-11-20&metric=X`), "other"),
      "/retention?channel=other&days=28&metric=X",
    );
  });
});
