import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RetentionList } from "../../dashboard/lib/api.ts";
import {
  CAPTURE_THEM_MAX,
  captureThemLabel,
  checkedState,
  emptyCardAction,
  missingCurvesText,
  newVideoReason,
  retentionGapText,
} from "../../dashboard/lib/checks.ts";

const NOW = Date.parse("2026-12-01T12:00:00Z");
const empty = { checkedAt: "2026-12-01T11:58:00Z", outcome: "empty" as const };

describe("the asked-and-empty state of a card", () => {
  test("never asked, or Studio had rows: the card stays as it was", () => {
    assert.equal(checkedState(null, "retention", {}, NOW), null);
    assert.equal(checkedState(undefined, "retention", {}, NOW), null);
    assert.equal(checkedState({ ...empty, outcome: "ok" }, "retention", {}, NOW), null);
  });

  test("names the section and when it was checked", () => {
    assert.deepEqual(checkedState(empty, "retention", {}, NOW), {
      title: "No retention data in Studio yet",
      reason: null,
      checked: "Checked 2 min ago",
    });
    assert.equal(checkedState(empty, "comments", {}, NOW)?.title, "No comments in Studio yet");
    assert.equal(
      checkedState({ ...empty, checkedAt: "2026-12-01T12:00:00Z" }, "totals", {}, NOW)?.checked,
      "Checked just now",
    );
  });

  test("a video published in the last two days says Studio needs time", () => {
    assert.equal(
      newVideoReason("2026-12-01T07:00:00Z", NOW),
      "Published 5 hours ago. Studio usually needs a day or two.",
    );
    assert.equal(
      newVideoReason("2026-12-01T11:30:00Z", NOW),
      "Published less than an hour ago. Studio usually needs a day or two.",
    );
    assert.equal(
      newVideoReason("2026-12-01T11:00:00Z", NOW),
      "Published 1 hour ago. Studio usually needs a day or two.",
    );
    assert.equal(newVideoReason("2026-11-29T11:00:00Z", NOW), null, "older than two days");
    assert.equal(newVideoReason("2026-12-02T11:00:00Z", NOW), null, "in the future");
    assert.equal(newVideoReason(null, NOW), null);
    assert.equal(
      checkedState(empty, "retention", { publishedAt: "2026-12-01T07:00:00Z" }, NOW)?.reason,
      "Published 5 hours ago. Studio usually needs a day or two.",
    );
  });

  test("an older video gets no reason: the page does not guess one", () => {
    const old = "2026-10-01T00:00:00Z";
    assert.equal(checkedState(empty, "retention", { publishedAt: old }, NOW)?.reason, null);
    assert.equal(checkedState(empty, "traffic_details", { publishedAt: old }, NOW)?.reason, null);
  });

  test("a checked card offers Check again, never the primary Capture now", () => {
    const checked = checkedState(empty, "retention", {}, NOW);
    assert.equal(emptyCardAction(checked, { target: true, canCapture: true, command: true }), "check_again");
    assert.equal(emptyCardAction(null, { target: true, canCapture: true, command: true }), "capture_now");
    assert.equal(emptyCardAction(checked, { target: true, canCapture: false, command: true }), "command");
    assert.equal(emptyCardAction(checked, { target: false, canCapture: true, command: false }), null);
  });
});

describe("the videos without a retention curve", () => {
  const counts = (c: Partial<RetentionList["counts"]>): RetentionList["counts"] => ({
    withCurve: 0,
    missing: 0,
    tooNew: 0,
    studioHasNone: 0,
    notCaptured: 0,
    ...c,
  });

  test("one line with the count and the reasons, nothing when every video has a curve", () => {
    assert.equal(missingCurvesText(counts({ withCurve: 30 })), null);
    assert.equal(
      missingCurvesText(counts({ missing: 12, tooNew: 4, notCaptured: 8 })),
      "12 videos have no retention curve yet: 4 are too new for Studio, 8 have not been captured.",
    );
    assert.equal(
      missingCurvesText(counts({ missing: 1, notCaptured: 1 })),
      "1 video has no retention curve yet: 1 has not been captured.",
    );
    assert.equal(
      missingCurvesText(counts({ missing: 4, tooNew: 1, studioHasNone: 3 })),
      "4 videos have no retention curve yet: 1 is too new for Studio, 3 have none in Studio.",
    );
  });

  test("one reason per video, with when Studio was asked", () => {
    const check = { checkedAt: "2026-12-01T10:00:00Z", outcome: "empty" as const };
    assert.equal(retentionGapText("not_captured", null, NOW), "Not captured yet");
    assert.equal(retentionGapText("too_new", check, NOW), "No curve in Studio yet, checked 2 h ago");
    assert.equal(retentionGapText("studio_has_none", check, NOW), "Studio has no curve, checked 2 h ago");
  });

  test("the capture button says how many it asks for", () => {
    assert.equal(captureThemLabel(1), "Capture it");
    assert.equal(captureThemLabel(8), "Capture them");
    assert.equal(captureThemLabel(CAPTURE_THEM_MAX), "Capture them");
    assert.equal(captureThemLabel(CAPTURE_THEM_MAX + 1), `Capture ${CAPTURE_THEM_MAX} of them`);
  });
});
