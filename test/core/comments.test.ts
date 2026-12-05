import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  buildCommentsRequest,
  COMMENTS_PATH,
  estimatePublished,
  fetchCommentsPage,
  parseCommentsPage,
  parseCount,
  stripCommentsPayload,
} from "../../src/core/comments/index.ts";
import { ParseError } from "../../src/core/parsers/errors.ts";
import {
  FAKE_POST_ID,
  fakeCommentCounts,
  fakeCommentId,
  fakeCommentsPage,
  fakeCommentsToken,
  fakeReplyId,
} from "../../src/testing/fake-comments.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { FakeTransport } from "../../src/testing/fake-transport.ts";

const studio = new FakeStudio({ videoCount: 6, days: 30 });

describe("comment list parser", () => {
  test("first page: threads, inline replies, flags and the continuation", () => {
    const p = parseCommentsPage(fakeCommentsPage(studio, 1));
    assert.equal(p.threads, 10);
    assert.equal(p.continuation, fakeCommentsToken(2));
    const tops = p.comments.filter((c) => c.parentId === null);
    assert.equal(tops.length, 10);

    const hearted = p.comments.find((c) => c.commentId === fakeCommentId(2));
    assert.ok(hearted);
    assert.equal(hearted.hearted, true);
    assert.equal(hearted.liked, true);
    assert.equal(hearted.likeCount, 12);
    assert.equal(hearted.replyCount, 2);
    assert.equal(hearted.authorUrl, "/@demo-viewer-02");
    assert.equal(hearted.ownerAuthored, false);

    const ownerReply = p.comments.find((c) => c.commentId === fakeReplyId(2, 2));
    assert.ok(ownerReply);
    assert.equal(ownerReply.parentId, fakeCommentId(2));
    assert.equal(ownerReply.ownerAuthored, true);
    assert.equal(ownerReply.videoId, hearted.videoId, "a reply inherits its thread's video");
    assert.equal(ownerReply.videoTitle, hearted.videoTitle);

    const post = p.comments.find((c) => c.commentId === fakeCommentId(3));
    assert.equal(post?.videoId, FAKE_POST_ID);

    const big = p.comments.find((c) => c.commentId === fakeCommentId(4));
    assert.equal(big?.likeCount, 1200);
    assert.equal(p.comments.find((c) => c.commentId === fakeCommentId(5))?.hasAttachment, true);
    assert.equal(p.comments.find((c) => c.commentId === fakeCommentId(1))?.likeCount, 0, "no vote count is 0");
  });

  test("text runs are joined, the relative time is kept as shown", () => {
    const p = parseCommentsPage(fakeCommentsPage(studio, 1));
    const multi = p.comments.find((c) => c.commentId === fakeCommentId(9));
    assert.equal(multi?.text, "Could you add metric units next time?\n\nGreat video otherwise.");
    assert.equal(p.comments.find((c) => c.commentId === fakeCommentId(7))?.publishedText, "1 day ago (edited)");
  });

  test("a later page comes under continuationContents, the last one has no continuation", () => {
    const two = parseCommentsPage(fakeCommentsPage(studio, 2));
    assert.equal(two.threads, 10);
    assert.equal(two.continuation, fakeCommentsToken(3));
    const end = parseCommentsPage(fakeCommentsPage(studio, 3));
    assert.equal(end.continuation, null);
    const all = [1, 2, 3].map((n) => parseCommentsPage(fakeCommentsPage(studio, n)));
    const counts = fakeCommentCounts();
    assert.equal(
      all.reduce((s, p) => s + p.threads, 0),
      counts.threads,
    );
    assert.equal(
      all.reduce((s, p) => s + p.comments.length, 0),
      counts.threads + counts.replies,
    );
  });

  test("missing keys and unknown items are tolerated", () => {
    assert.deepEqual(parseCommentsPage({}).comments, []);
    assert.equal(parseCommentsPage({}).continuation, null);
    const p = parseCommentsPage({
      contents: {
        itemSectionRenderer: {
          contents: [
            { messageRenderer: { text: { simpleText: "Nothing more" } } },
            { somethingNew: {} },
            { commentThreadRenderer: { comment: { commentRenderer: { authorText: { simpleText: "no id" } } } } },
            { commentThreadRenderer: { comment: { commentRenderer: { commentId: "Bare0001" } } } },
          ],
        },
      },
    });
    assert.equal(p.threads, 1);
    assert.deepEqual(p.comments[0], {
      commentId: "Bare0001",
      parentId: null,
      videoId: null,
      videoTitle: null,
      authorName: null,
      authorUrl: null,
      text: "",
      likeCount: 0,
      replyCount: 0,
      ownerAuthored: false,
      hearted: false,
      liked: false,
      hasAttachment: false,
      publishedText: null,
    });
    assert.throws(() => parseCommentsPage(null), ParseError);
    assert.throws(() => parseCommentsPage([]), ParseError);
  });

  test("stripping pictures, tracking values and action tokens leaves the parse unchanged", () => {
    for (const n of [1, 2, 3]) {
      const raw = fakeCommentsPage(studio, n);
      const stripped = stripCommentsPayload(raw);
      assert.deepEqual(parseCommentsPage(stripped), parseCommentsPage(raw));
      const text = JSON.stringify(stripped);
      for (const k of ["authorThumbnail", "thumbnail", "trackingParams", 'image"']) assert.ok(!text.includes(k), k);
    }
  });
});

describe("vote counts", () => {
  test("plain, grouped and abbreviated counts", () => {
    assert.equal(parseCount("7"), 7);
    assert.equal(parseCount("1,234"), 1234);
    assert.equal(parseCount("1.2K"), 1200);
    assert.equal(parseCount("15K"), 15000);
    assert.equal(parseCount("2.3M"), 2_300_000);
    assert.equal(parseCount("1.5B"), 1_500_000_000);
    assert.equal(parseCount(" 12 "), 12);
  });
  test("anything else is null", () => {
    assert.equal(parseCount(null), null);
    assert.equal(parseCount(""), null);
    assert.equal(parseCount("1.2 Tsd."), null);
    assert.equal(parseCount("12,34"), null);
    assert.equal(parseCount("many"), null);
  });
});

describe("published time estimate", () => {
  const at = "2026-11-30T12:00:00.000Z";
  test("English relative times count back from the capture", () => {
    assert.deepEqual(estimatePublished("7 minutes ago", at), { at: "2026-11-30T11:53:00.000Z", edited: false });
    assert.equal(estimatePublished("1 hour ago", at).at, "2026-11-30T11:00:00.000Z");
    assert.equal(estimatePublished("3 days ago", at).at, "2026-11-27T12:00:00.000Z");
    assert.equal(estimatePublished("2 weeks ago", at).at, "2026-11-16T12:00:00.000Z");
    assert.equal(estimatePublished("1 month ago", at).at, "2026-10-31T12:00:00.000Z");
    assert.equal(estimatePublished("1 year ago", at).at, "2025-11-30T12:00:00.000Z");
    assert.equal(estimatePublished("an hour ago", at).at, "2026-11-30T11:00:00.000Z");
    assert.equal(estimatePublished("just now", at).at, at);
  });
  test("an (edited) suffix is flagged and the time still read", () => {
    assert.deepEqual(estimatePublished("1 day ago (edited)", at), { at: "2026-11-29T12:00:00.000Z", edited: true });
  });
  test("text it cannot read gives null", () => {
    assert.deepEqual(estimatePublished("vor 3 Tagen", at), { at: null, edited: false });
    assert.deepEqual(estimatePublished("Streamed 2 days ago", at), { at: null, edited: false });
    assert.deepEqual(estimatePublished(null, at), { at: null, edited: false });
    assert.equal(estimatePublished("3 days ago", "not a time").at, null);
  });
});

describe("comment list request", () => {
  test("the first page asks for published comments, newest first; later pages send only the token", () => {
    const first = buildCommentsRequest("UCFakeChannel00000000001");
    assert.equal("continuation" in first, false);
    assert.deepEqual(
      {
        sort: (first as { sortOrder: string }).sortOrder,
        moderation: (first as { moderationState: string }).moderationState,
      },
      { sort: "NEWEST", moderation: "PUBLISHED" },
    );
    assert.deepEqual(buildCommentsRequest("UCFakeChannel00000000001", "tok"), { continuation: "tok" });
  });

  test("fetchCommentsPage goes through transport.post and reports a missing answer as status 0", async () => {
    const t = FakeTransport.fromStudio(studio);
    const ex = await fetchCommentsPage(t, studio.channelId, 0, null);
    assert.equal(ex.status, 200);
    assert.equal(t.calls[0]?.path, COMMENTS_PATH);
    const broken = FakeTransport.scripted([new Error("offline")]);
    const failed = await fetchCommentsPage(broken, studio.channelId, 0, null);
    assert.equal(failed.status, 0);
    assert.match(failed.error ?? "", /offline/);
  });

  test("the fake Studio refuses an unknown sort or moderation state like Studio does", () => {
    const body = buildCommentsRequest(studio.channelId) as unknown as Record<string, unknown>;
    assert.equal(studio.handle(COMMENTS_PATH, { ...body, moderationState: "HELD_FOR_REVIEW" }).status, 400);
    assert.equal(studio.handle(COMMENTS_PATH, { ...body, sortOrder: "OLDEST" }).status, 400);
    assert.equal(studio.handle(COMMENTS_PATH, { continuation: "made-up" }).status, 400);
  });
});
