import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  approximateTime,
  commentAuthor,
  HIDE_NAMES_STORAGE_KEY,
  initials,
  shownTime,
  studioCommentsUrl,
} from "../../dashboard/lib/comments.ts";

describe("comment display helpers", () => {
  test("hidden names read Viewer, except the channel's own", () => {
    const viewer = { authorName: "Ada Tinkers", ownerAuthored: false };
    const owner = { authorName: "Demo Channel", ownerAuthored: true };
    assert.equal(commentAuthor(viewer, false), "Ada Tinkers");
    assert.equal(commentAuthor(viewer, true), "Viewer");
    assert.equal(commentAuthor(owner, true), "Demo Channel");
    assert.equal(commentAuthor({ authorName: null, ownerAuthored: false }, false), "Unknown viewer");
    assert.equal(HIDE_NAMES_STORAGE_KEY, "plaudo-yt.hide-commenter-names");
  });

  test("initials: two letters at most, handles and symbols skipped", () => {
    assert.equal(initials("Ada Tinkers"), "AT");
    assert.equal(initials("gear_curious"), "GC");
    assert.equal(initials("@pocket"), "P");
    assert.equal(initials("Rotor Fan 42"), "RF");
    assert.equal(initials("élan vital"), "ÉV");
    assert.equal(initials("  "), "?");
    assert.equal(initials(null), "?");
    assert.equal(initials("!!!"), "?");
  });

  test("Studio links only for video ids", () => {
    assert.equal(studioCommentsUrl("FakeVid0001"), "https://studio.youtube.com/video/FakeVid0001/comments");
    assert.equal(studioCommentsUrl("FakePost0001"), null);
    assert.equal(studioCommentsUrl("bad/id/0001"), null);
    assert.equal(studioCommentsUrl(null), null);
  });

  test("times: Studio's text shown, the estimate on hover called approximate", () => {
    const c = {
      publishedText: "3 days ago (edited)",
      publishedAt: "2026-11-27T12:00:00.000Z",
      firstSeenAt: "2026-11-30T12:00:00.000Z",
    };
    assert.equal(shownTime(c), "3 days ago");
    assert.match(approximateTime(c), /^About Nov 27, 2026 \(approximate/);
    const unknown = { publishedText: null, publishedAt: null, firstSeenAt: "2026-11-30T12:00:00.000Z" };
    assert.equal(shownTime(unknown), "seen Nov 30, 2026");
    assert.equal(approximateTime(unknown), "Exact date unknown; first captured Nov 30, 2026");
  });
});
