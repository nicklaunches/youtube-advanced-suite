import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { CapturePresetPlan, CaptureSetup, RunSummary } from "../../dashboard/lib/api.ts";
import {
  captureButtonLabel,
  durationText,
  estimateText,
  freshness,
  leftOutText,
  modeText,
  runDuration,
  sessionText,
  tasksText,
  videoPlanText,
  videosText,
} from "../../dashboard/lib/capture.ts";
import { formatAgo } from "../../dashboard/lib/format.ts";

const NOW = Date.parse("2026-12-03T22:28:00Z");
const run = (over: Partial<RunSummary>): RunSummary => ({
  id: 4,
  status: "done",
  trigger: "api",
  preset: "quick",
  startedAt: "2026-12-03T20:28:00Z",
  finishedAt: "2026-12-03T20:29:10Z",
  ...over,
});

describe("dashboard capture helpers", () => {
  test("freshness: none, fresh, stale by age, partial, failed, sign-in, running", () => {
    assert.equal(freshness(null, NOW), "none");
    assert.equal(freshness(run({}), NOW), "fresh");
    assert.equal(
      freshness(run({ startedAt: "2026-12-01T10:00:00Z", finishedAt: "2026-12-01T10:02:00Z" }), NOW),
      "stale",
    );
    assert.equal(freshness(run({ status: "partial" }), NOW), "stale");
    assert.equal(freshness(run({ status: "failed" }), NOW), "failed");
    assert.equal(freshness(run({ status: "needs_login" }), NOW), "failed");
    assert.equal(freshness(run({ status: "running", finishedAt: null }), NOW), "running");
  });

  test("the button label states time and result in words", () => {
    assert.match(captureButtonLabel(run({}), NOW), /^Capture, last run Dec 3, \d{1,2}:28 (AM|PM), done$/);
    assert.match(captureButtonLabel(run({ status: "needs_login" }), NOW), /needs sign-in$/);
    assert.match(
      captureButtonLabel(run({ startedAt: "2026-11-30T07:00:00Z", finishedAt: "2026-11-30T07:01:00Z" }), NOW),
      /done, more than a day ago$/,
    );
    assert.equal(captureButtonLabel(null, NOW), "Capture, not captured yet");
  });

  test("run duration and task counts", () => {
    assert.equal(runDuration(run({})), "1 min 10 s");
    assert.equal(runDuration(run({ finishedAt: "2026-12-03T20:28:09Z" })), "9 s");
    assert.equal(runDuration(run({ finishedAt: null })), null);
    assert.equal(tasksText({ tasks: 86, failedTasks: 2 }), "84 tasks done, 2 failed");
    assert.equal(tasksText({ tasks: 1, failedTasks: 0 }), "1 task done, 0 failed");
  });

  test("estimates come from the plan and say when they are unknown or capped", () => {
    const plan: CapturePresetPlan = {
      name: "quick",
      requests: 10,
      specs: 17,
      videos: 1,
      videoListKnown: true,
      seconds: { min: 4, typical: 6 },
    };
    assert.equal(estimateText(plan, 300), "up to 10 requests, 1 video, 4 to 6 s.");
    assert.match(estimateText({ ...plan, requests: 420 }, 300), /stops at 300 requests\.$/);
    assert.match(estimateText({ ...plan, videoListKnown: false }, 300), /video part is a guess/);
    assert.match(estimateText({ ...plan, requests: null, specs: null, seconds: null }, 300), /^No estimate/);
    assert.match(estimateText(undefined, 300), /^No estimate/);
    assert.equal(
      estimateText({ ...plan, thumbnails: 50 }, 300),
      "up to 10 requests, 1 video, 4 to 6 s. Then up to 50 thumbnails.",
      "thumbnails are told apart from the Studio requests",
    );
    assert.equal(estimateText({ ...plan, thumbnails: 0 }, 300), "up to 10 requests, 1 video, 4 to 6 s.");
  });

  test("the videos a preset asks for, with the ones added for their retention and those left for later", () => {
    const plan: CapturePresetPlan = {
      name: "quick",
      requests: 120,
      specs: 40,
      videos: 20,
      backfill: { reason: "never_asked", videos: 10, leftOut: 12 },
      videoListKnown: true,
      seconds: { min: 48, typical: 72 },
    };
    assert.equal(videosText(plan), "20 recent videos plus 10 not yet captured");
    assert.equal(leftOutText(plan), "12 more videos not yet captured wait for a later capture.");
    assert.equal(
      estimateText(plan, 300),
      "up to 120 requests, 20 recent videos plus 10 not yet captured, 48 s to 1 min 12 s. 12 more videos not yet captured wait for a later capture.",
    );
    assert.equal(
      videoPlanText(plan),
      "Videos: 20 recent videos plus 10 not yet captured. 12 more videos not yet captured wait for a later capture.",
    );
    const standard = { ...plan, backfill: { reason: "no_curve" as const, videos: 4, leftOut: 1 } };
    assert.equal(videosText(standard), "20 recent videos plus 4 without a retention curve");
    assert.equal(leftOutText(standard), "1 more video without a retention curve waits for a later capture.");
    assert.equal(
      videosText({ videos: 0, backfill: { reason: "never_asked", videos: 3, leftOut: 0 } }),
      "3 videos not yet captured",
    );
    assert.equal(videosText({ videos: 1, backfill: null }), "1 video");
    assert.equal(videosText({ videos: 0 }), "");
    assert.equal(videoPlanText({ ...plan, videos: 0, backfill: null }), "");
    assert.equal(videoPlanText({ ...plan, requests: null }), "");
  });

  test("a preset card says the typical time in a few words", () => {
    const plan: CapturePresetPlan = {
      name: "quick",
      requests: 10,
      specs: 17,
      videos: 1,
      videoListKnown: true,
      seconds: { min: 30, typical: 45 },
    };
    assert.equal(durationText(plan), "under 1 min");
    assert.equal(durationText({ ...plan, seconds: { min: 54, typical: 80 } }), "about 1 min");
    assert.equal(durationText({ ...plan, seconds: { min: 69, typical: 103 } }), "about 2 min");
    assert.equal(durationText({ ...plan, seconds: null }), "time unknown");
    assert.equal(durationText({ ...plan, requests: null }), "no estimate");
    assert.equal(durationText(undefined), "no estimate");
  });

  test("mode and session text never need a secret", () => {
    const setup: CaptureSetup = {
      mode: "http",
      session: { savedAt: "2026-11-30T07:00:00Z", refreshedAt: null, hasChannel: true, canSign: true },
      maxRequests: 300,
      delayMs: 400,
      jitterMs: 400,
    };
    assert.match(modeText(setup), /no browser window/);
    assert.match(modeText({ ...setup, mode: "browser" }), /Chrome window/);
    assert.match(modeText(null), /computer that serves/);
    assert.equal(sessionText(setup).ok, true);
    assert.equal(sessionText({ ...setup, session: null, mode: "http" }).ok, false);
    assert.equal(modeText({ ...setup, session: null }), "Runs in the background. Not signed in yet.");
    assert.match(sessionText({ ...setup, session: null }).text, /^Not signed in yet\./);
    assert.equal(sessionText({ ...setup, session: null, mode: "browser" }).ok, true);
    assert.equal(sessionText({ ...setup, session: null, mode: "cdp" }).ok, true);
    assert.equal(sessionText({ ...setup, session: null, mode: "auto" }).ok, false);
    assert.equal(sessionText({ ...setup, session: { ...setup.session!, hasChannel: false } }).ok, false);
  });

  test("formatAgo", () => {
    assert.equal(formatAgo("2026-12-03T22:27:40Z", NOW), "just now");
    assert.equal(formatAgo("2026-12-03T22:10:00Z", NOW), "18 min ago");
    assert.equal(formatAgo("2026-12-03T20:28:00Z", NOW), "2 h ago");
    assert.equal(formatAgo("2026-12-02T20:28:00Z", NOW), "1 day ago");
    assert.equal(formatAgo("2026-11-30T07:00:00Z", NOW), "3 days ago");
    assert.equal(formatAgo("2026-09-01T07:00:00Z", NOW), "Sep 1, 2026");
    assert.equal(formatAgo(null, NOW), "never");
  });
});
