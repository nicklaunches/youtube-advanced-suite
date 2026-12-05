import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { EXPORT_TABLES } from "../../src/cli/commands/export.ts";
import { COMMENTS_PATH } from "../../src/core/comments/request.ts";
import { channelComments } from "../../src/storage/comments.ts";
import type { Db } from "../../src/storage/db.ts";
import { gunzipJson, ingestCommentsExchange, reparse } from "../../src/storage/ingest.ts";
import { DATA_TABLES } from "../../src/storage/queries.ts";
import { createRun, ensureChannel } from "../../src/storage/runs.ts";
import {
  FAKE_POST_ID,
  fakeCommentCounts,
  fakeCommentId,
  fakeCommentsPage,
  fakeReplyId,
} from "../../src/testing/fake-comments.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { memDb } from "../support/helpers.ts";

const studio = new FakeStudio({ videoCount: 6, days: 30 });
const CH = studio.channelId;
const AT = "2026-11-30T12:00:00.000Z";

function setup() {
  const db = memDb();
  ensureChannel(db, { id: CH, alias: "demo" });
  return db;
}

const newRun = (db: Db) => createRun(db, { channelId: CH, trigger: "cli", preset: "test", toolVersion: "0.0.0" });

function ingestAll(db: Db, capturedAt = AT, pages = [1, 2, 3], runId = newRun(db)) {
  return pages.map((n) =>
    ingestCommentsExchange(
      db,
      { runId, channelId: CH, capturedAt, snapshotDate: capturedAt.slice(0, 10) },
      { page: n - 1, status: 200, response: fakeCommentsPage(studio, n) },
    ),
  );
}

// biome-ignore lint/suspicious/noExplicitAny: rows are checked field by field
const row = (db: Db, id: string): any => ({
  ...db.prepare("SELECT * FROM comments WHERE comment_id = :id").get({ id }),
});
const n = (db: Db, sql: string) => db.prepare(sql).get<{ n: number }>()?.n ?? 0;

describe("comment storage", () => {
  test("one capture stores every comment, threads and replies, with the answered flag", () => {
    const db = setup();
    const results = ingestAll(db);
    const { threads, replies } = fakeCommentCounts();
    assert.equal(n(db, "SELECT count(*) AS n FROM comments"), threads + replies);
    assert.equal(n(db, "SELECT count(*) AS n FROM comments WHERE parent_id IS NULL"), threads);
    assert.equal(results[0]?.page.continuation, "fake-comments-page-2");
    assert.equal(results[2]?.page.continuation, null);
    assert.equal(results[0]?.page.unchanged, 0);

    const answered = row(db, fakeCommentId(2));
    assert.equal(answered.answered, 1);
    assert.equal(answered.hearted, 1);
    assert.equal(answered.published_text, "38 minutes ago");
    assert.equal(answered.published_at, "2026-11-30T11:22:00.000Z");
    assert.equal(answered.published_estimated, 1);
    assert.equal(answered.first_seen_at, AT);
    assert.equal(row(db, fakeCommentId(4)).answered, 0, "replies by viewers do not answer a thread");
    assert.equal(row(db, fakeCommentId(4)).like_count, 1200);
    assert.equal(row(db, fakeCommentId(7)).edited, 1);
    assert.equal(row(db, fakeReplyId(2, 2)).owner_authored, 1);
    assert.equal(row(db, fakeReplyId(2, 2)).parent_id, fakeCommentId(2));
  });

  test("the raw page is stored without pictures, tracking values and action tokens", () => {
    const db = setup();
    ingestAll(db, AT, [1]);
    const raw = db
      .prepare("SELECT kind, url_path AS path, body_gz FROM raw_payloads")
      .get<{ kind: string; path: string; body_gz: Uint8Array }>();
    assert.equal(raw?.kind, "comments");
    assert.equal(raw?.path, COMMENTS_PATH);
    const body = JSON.stringify(gunzipJson(raw?.body_gz ?? null));
    assert.ok(body.includes("commentRenderer"));
    for (const k of ["authorThumbnail", '"thumbnail"', "trackingParams", "avatar.example", "image.example"])
      assert.ok(!body.includes(k), k);
  });

  test("the same capture twice is a duplicate and a later one reports unchanged comments", () => {
    const db = setup();
    const runId = newRun(db);
    ingestAll(db, AT, [1, 2, 3], runId);
    const again = ingestAll(db, AT, [1, 2, 3], runId);
    assert.ok(again.every((r) => r.duplicate));
    const later = ingestAll(db, "2026-12-01T12:00:00.000Z", [1]);
    assert.equal(later[0]?.page.unchanged, later[0]?.page.comments);
    const c = row(db, fakeCommentId(2));
    assert.equal(c.first_seen_at, AT);
    assert.equal(c.last_seen_at, "2026-12-01T12:00:00.000Z");
    assert.equal(c.published_at, "2026-11-30T11:22:00.000Z", "the first estimate is kept");
  });

  test("an older sighting read after a newer one changes nothing but the first-seen time", () => {
    const db = setup();
    const runId = createRun(db, { channelId: CH, trigger: "cli", preset: "test", toolVersion: "0.0.0" });
    const page = (likes: string, time: string) => ({
      contents: {
        itemSectionRenderer: {
          contents: [
            {
              commentThreadRenderer: {
                comment: {
                  commentRenderer: {
                    commentId: "OrderTest0001",
                    contentText: { simpleText: "hello" },
                    voteCount: { simpleText: likes },
                    publishedTimeText: { simpleText: time },
                  },
                },
              },
            },
          ],
        },
      },
    });
    const ctx = (capturedAt: string) => ({ runId, channelId: CH, capturedAt, snapshotDate: capturedAt.slice(0, 10) });
    ingestCommentsExchange(db, ctx("2026-11-30T12:00:00.000Z"), {
      page: 0,
      status: 200,
      response: page("9", "1 day ago"),
    });
    ingestCommentsExchange(db, ctx("2026-11-29T13:00:00.000Z"), {
      page: 0,
      status: 200,
      response: page("2", "1 hour ago"),
    });
    const c = row(db, "OrderTest0001");
    assert.equal(c.like_count, 9);
    assert.equal(c.published_text, "1 day ago");
    assert.equal(c.first_seen_at, "2026-11-29T13:00:00.000Z");
    assert.equal(c.last_seen_at, "2026-11-30T12:00:00.000Z");
    assert.equal(c.published_at, "2026-11-29T12:00:00.000Z", "the earliest sighting's estimate wins");
  });

  test("a failed page stores the raw answer and no comment", () => {
    const db = setup();
    const runId = createRun(db, { channelId: CH, trigger: "cli", preset: "test", toolVersion: "0.0.0" });
    const r = ingestCommentsExchange(
      db,
      { runId, channelId: CH, capturedAt: AT, snapshotDate: "2026-11-30" },
      { page: 0, status: 400, response: { error: { code: 400 } } },
    );
    assert.equal(r.counts.comments, 0);
    assert.equal(n(db, "SELECT count(*) AS n FROM comments"), 0);
    assert.equal(n(db, "SELECT count(*) AS n FROM raw_payloads"), 1);
  });

  test("reparse rebuilds the comments from the raw pages", () => {
    const db = setup();
    ingestAll(db);
    const before = db.prepare("SELECT * FROM comments ORDER BY comment_id").all();
    db.exec("DELETE FROM comments");
    const r = reparse(db);
    assert.deepEqual(r.errors, []);
    assert.equal(r.counts.comments, before.length);
    assert.deepEqual(db.prepare("SELECT * FROM comments ORDER BY comment_id").all(), before);
  });

  test("comments are counted in stats and left out of exports", () => {
    assert.ok((DATA_TABLES as readonly string[]).includes("comments"));
    assert.ok(!EXPORT_TABLES.includes("comments" as never));
  });
});

describe("comment queries", () => {
  const db = setup();
  ingestAll(db);

  test("threads newest first with their replies oldest first, and the summary of the period", () => {
    const r = channelComments(db, CH, { from: "2026-11-01", to: "2026-11-30" });
    const first = r.threads[0];
    assert.equal(first?.id, fakeCommentId(1));
    const answered = r.threads.find((t) => t.id === fakeCommentId(2));
    assert.deepEqual(
      answered?.replies.map((x) => x.id),
      [fakeReplyId(2, 1), fakeReplyId(2, 2)],
    );
    assert.equal(r.span.last, "2026-11-30");
    assert.equal(r.capturedAt, AT);
    const s = r.summary;
    assert.equal(s.unanswered, s.threads - s.answered);
    assert.equal(s.shareAnswered, s.answered / s.threads);
    assert.ok(s.comments > s.threads);
    assert.equal(
      r.threads.some((t) => t.ownerAuthored),
      true,
      "the channel's own top comments are listed",
    );
  });

  test("filters: video, unanswered, questions, search, paging", () => {
    const all = channelComments(db, CH);
    const post = channelComments(db, CH, { videoId: FAKE_POST_ID });
    assert.equal(post.total, 1);
    assert.equal(post.threads[0]?.contentKind, "post");
    assert.equal(post.threads[0]?.videoKnown, false);
    assert.ok(all.videos.some((v) => v.id === FAKE_POST_ID && v.contentKind === "post"));

    const open = channelComments(db, CH, { unanswered: true });
    assert.ok(open.threads.every((t) => !t.answered && !t.ownerAuthored));
    assert.equal(open.total, all.summary.unanswered);

    const questions = channelComments(db, CH, { questions: true });
    assert.ok(questions.total > 0);
    assert.ok(questions.threads.every((t) => t.text.includes("?")));

    assert.equal(channelComments(db, CH, { search: "ESCAPEMENT" }).total, 1);
    assert.equal(channelComments(db, CH, { search: "plant do you" }).threads[0]?.id, fakeCommentId(4), "replies match");
    assert.equal(channelComments(db, CH, { search: "%" }).total, 0, "% is a literal");
    assert.equal(channelComments(db, CH, { search: "a_r" }).total, 0, "_ is a literal");
    assert.ok(channelComments(db, CH, { search: "air" }).total > 0);

    const page = channelComments(db, CH, { limit: 5, offset: 5 });
    assert.equal(page.threads.length, 5);
    assert.equal(page.threads[0]?.id, all.threads[5]?.id);
    assert.equal(page.total, all.total);
  });

  test("the time basis: first seen puts every comment on the capture day", () => {
    const seen = channelComments(db, CH, { time: "seen", from: "2026-11-30", to: "2026-11-30" });
    assert.equal(seen.total, fakeCommentCounts().threads);
    const estimated = channelComments(db, CH, { from: "2026-11-30", to: "2026-11-30" });
    assert.ok(estimated.total < seen.total);
  });
});
