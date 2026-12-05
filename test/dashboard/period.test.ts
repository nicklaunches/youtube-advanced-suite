import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  isIsoDay,
  isoToLocalDate,
  localDateToIso,
  MAX_DAYS,
  parsePeriod,
  periodDays,
} from "../../dashboard/lib/period.ts";

const params = (days: string | null, start: string | null = null, end: string | null = null) => ({ days, start, end });

describe("dashboard period parsing", () => {
  test("ISO days must be real calendar days", () => {
    for (const s of ["2026-11-30", "2024-02-29", "2000-01-01"]) assert.equal(isIsoDay(s), true, s);
    for (const s of ["2026-02-29", "2026-13-01", "2026-11-31", "2026-1-1", "20261130", "", null, undefined, "x"])
      assert.equal(isIsoDay(s), false, String(s));
  });

  test("no parameters give the fallback days", () => {
    assert.deepEqual(parsePeriod(params(null)), {
      days: 28,
      start: null,
      end: null,
      isRange: false,
      query: { days: 28 },
    });
    assert.equal(parsePeriod(params(null), 90).days, 90);
  });

  test("days takes whole numbers from 0 to the server's limit", () => {
    assert.equal(parsePeriod(params("7")).days, 7);
    assert.equal(parsePeriod(params("0")).days, 0);
    assert.equal(parsePeriod(params(String(MAX_DAYS))).days, MAX_DAYS);
    for (const bad of [String(MAX_DAYS + 1), "-1", "1.5", "abc", "7d"])
      assert.equal(parsePeriod(params(bad), 28).days, 28, bad);
  });

  test("a valid range wins over days and becomes the query", () => {
    const p = parsePeriod(params("7", "2026-11-01", "2026-11-15"));
    assert.equal(p.isRange, true);
    assert.equal(p.start, "2026-11-01");
    assert.equal(p.end, "2026-11-15");
    assert.deepEqual(p.query, { start: "2026-11-01", end: "2026-11-15" });
    assert.equal(p.days, 7);
  });

  test("a one-day range is allowed", () => {
    assert.equal(parsePeriod(params(null, "2026-11-01", "2026-11-01")).isRange, true);
  });

  test("a range that is reversed, half given or not a real day is ignored", () => {
    for (const [s, e] of [
      ["2026-11-15", "2026-11-01"],
      ["2026-11-01", null],
      [null, "2026-11-01"],
      ["2026-11-01", "2026-11-31"],
      ["yesterday", "2026-11-01"],
    ] as const) {
      const p = parsePeriod(params("90", s, e));
      assert.equal(p.isRange, false, `${s} ${e}`);
      assert.equal(p.start, null);
      assert.equal(p.end, null);
      assert.deepEqual(p.query, { days: 90 });
    }
  });

  test("periodDays reads the range, the last days of the span or the whole span", () => {
    const span = { first: "2026-09-02", last: "2026-11-30" };
    assert.deepEqual(periodDays(parsePeriod(params("7")), span), { from: "2026-11-24", to: "2026-11-30" });
    assert.deepEqual(periodDays(parsePeriod(params("1")), span), { from: "2026-11-30", to: "2026-11-30" });
    assert.deepEqual(periodDays(parsePeriod(params("0")), span), { from: "2026-09-02", to: "2026-11-30" });
    assert.deepEqual(periodDays(parsePeriod(params("7", "2026-10-01", "2026-10-05")), span), {
      from: "2026-10-01",
      to: "2026-10-05",
    });
    assert.deepEqual(periodDays(parsePeriod(params("28")), { first: "2026-02-15", last: "2026-03-01" }), {
      from: "2026-02-02",
      to: "2026-03-01",
    });
  });

  test("periodDays is null when nothing is stored", () => {
    assert.equal(periodDays(parsePeriod(params("7")), { first: null, last: null }), null);
    assert.equal(periodDays(parsePeriod(params("0")), { first: null, last: "2026-11-30" }), null);
  });

  test("local dates round-trip to the same ISO day", () => {
    for (const iso of ["2026-01-01", "2026-03-29", "2026-10-25", "2026-12-31"]) {
      const d = isoToLocalDate(iso);
      assert.equal(d.getHours(), 0);
      assert.equal(localDateToIso(d), iso);
    }
  });
});
