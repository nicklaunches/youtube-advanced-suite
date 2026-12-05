import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AutoCaptureState } from "../../dashboard/lib/api.ts";
import {
  AUTO_CAPTURE_CHOICES,
  autoCaptureLock,
  autoCaptureText,
  saveAutoCapture,
  triggerText,
} from "../../dashboard/lib/auto-capture.ts";
import { captureButtonLabel } from "../../dashboard/lib/capture.ts";

const NOW = Date.parse("2026-12-01T12:00:00Z");
const state = (o: Partial<AutoCaptureState>): AutoCaptureState => ({
  everyHours: 6,
  status: "scheduled",
  reason: null,
  nextAt: null,
  failures: 0,
  ...o,
});

describe("auto-capture wording", () => {
  test("the four choices match the server's", () => {
    assert.deepEqual(
      AUTO_CAPTURE_CHOICES.map((c) => c.hours),
      [0, 6, 12, 24],
    );
    assert.deepEqual(
      AUTO_CAPTURE_CHOICES.map((c) => c.label),
      ["Off", "Every 6 hours", "Every 12 hours", "Every 24 hours"],
    );
  });

  test("the capture dialog's line", () => {
    assert.equal(autoCaptureText(null, NOW), null);
    assert.equal(
      autoCaptureText(state({ nextAt: "2026-12-01T17:10:00Z" }), NOW),
      "Next automatic capture in about 5 h",
    );
    assert.equal(
      autoCaptureText(state({ nextAt: "2026-12-01T12:02:00Z" }), NOW),
      "Next automatic capture in a few minutes",
    );
    assert.equal(
      autoCaptureText(state({ nextAt: "2026-12-01T11:00:00Z" }), NOW),
      "Next automatic capture in a few minutes",
    );
    assert.equal(
      autoCaptureText(state({ nextAt: "2026-12-02T12:00:00Z", reason: "failures", failures: 4 }), NOW),
      "Next automatic capture in about 24 h, waiting longer after 4 failed runs",
    );
    assert.equal(
      autoCaptureText(state({ status: "off", reason: "setting", everyHours: 0 }), NOW),
      "Auto-capture is off",
    );
    assert.equal(
      autoCaptureText(state({ status: "off", reason: "server" }), NOW),
      "Auto-capture is off for this server.",
    );
    assert.equal(
      autoCaptureText(state({ status: "paused", reason: "signed_out" }), NOW),
      "Auto-capture is paused until you sign in again.",
    );
    assert.equal(
      autoCaptureText(state({ status: "paused", reason: "terms" }), NOW),
      "Auto-capture waits until the notice is accepted.",
    );
  });

  test("read-only with a reason", () => {
    assert.equal(autoCaptureLock({ settingsDashboard: true, disabledByServer: false }), null);
    assert.match(autoCaptureLock({ settingsDashboard: false, disabledByServer: false }) ?? "", /--no-capture-button/);
    assert.match(autoCaptureLock({ settingsDashboard: true, disabledByServer: true }) ?? "", /--no-auto-capture/);
  });

  test("automatic runs say so", () => {
    assert.equal(triggerText("schedule"), "automatic");
    assert.equal(triggerText("api"), "api");
    const run = {
      id: 1,
      status: "done",
      trigger: "schedule",
      preset: "quick",
      startedAt: "2026-12-01T11:00:00Z",
      finishedAt: null,
    };
    assert.match(captureButtonLabel(run, NOW), /, automatic, done$/);
    assert.doesNotMatch(captureButtonLabel({ ...run, trigger: "api" }, NOW), /automatic/);
  });

  test("saving goes through a one-time nonce and refreshes the page", async () => {
    const calls: unknown[] = [];
    let invalidated = 0;
    const saved = await saveAutoCapture(
      {
        postJson: async <T>(path: string, body: unknown) => {
          calls.push(["POST", path, body]);
          return { nonce: "n-1" } as T;
        },
        putJson: async <T>(path: string, body: unknown, headers?: Record<string, string>) => {
          calls.push(["PUT", path, body, headers]);
          return { autoCapture: { everyHours: 12, disabledByServer: false } } as T;
        },
        invalidate: () => {
          invalidated++;
        },
      },
      12,
    );
    assert.deepEqual(calls, [
      ["POST", "/api/capture/nonce", {}],
      ["PUT", "/api/settings", { autoCapture: { everyHours: 12 } }, { "X-Capture-Nonce": "n-1" }],
    ]);
    assert.equal(invalidated, 1);
    assert.equal(saved.autoCapture.everyHours, 12);
  });
});
