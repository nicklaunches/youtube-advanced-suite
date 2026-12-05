import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { inspect } from "node:util";
import { sapisidHash } from "../../src/core/session/auth.ts";
import { CookieHostError, CookieJar, domainMatches, parseSetCookie } from "../../src/core/session/cookies.ts";
import { redactSecrets } from "../../src/core/session/redact.ts";
import { ROTATE_MIN_INTERVAL_MS, rotateCookies, rotationDisabled } from "../../src/core/session/rotate.ts";
import { readSessionFile, SavedSession, SessionFileError, sessionPaths } from "../../src/core/session/store.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { googleFetch, SECRET, testCookies, writeTestSession } from "./support.ts";

const dir = mkdtempSync(join(tmpdir(), "plaudo-yt-session-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const STUDIO = "https://studio.youtube.com/youtubei/v1/yta_web/join";
const ACCOUNTS = "https://accounts.google.com/RotateCookies";

describe("authorization header", () => {
  test("SHA-1 of timestamp, cookie and origin, for each cookie present", () => {
    const values: Record<string, string> = {
      SAPISID: "sapisid-value",
      "__Secure-1PAPISID": "p1-value",
      "__Secure-3PAPISID": "p3-value",
    };
    const h = sapisidHash((n) => values[n] ?? null, "https://studio.youtube.com", 1764800000_999);
    assert.equal(
      h,
      "SAPISIDHASH 1764800000_32545bd27ac807ccabe6b0a49656bab2c9b14188 " +
        "SAPISID1PHASH 1764800000_8bb5a1811eb0d1d34b9ffb3f11fb2f92c1023aed " +
        "SAPISID3PHASH 1764800000_45580880ab29e9677128e3764f9ffc9641ef681c",
    );
    assert.equal(
      sapisidHash((n) => (n === "SAPISID" ? "sapisid-value" : null), "https://studio.youtube.com", 1764800000_000),
      "SAPISIDHASH 1764800000_32545bd27ac807ccabe6b0a49656bab2c9b14188",
    );
    assert.equal(
      sapisidHash(() => null, "https://studio.youtube.com", 0),
      null,
    );
  });
});

describe("cookie jar", () => {
  test("domain matching: domain cookies cover subdomains, host-only cookies only their host", () => {
    assert.ok(domainMatches(".youtube.com", "studio.youtube.com"));
    assert.ok(domainMatches(".youtube.com", "youtube.com"));
    assert.ok(!domainMatches(".youtube.com", "notyoutube.com"));
    assert.ok(domainMatches("accounts.google.com", "accounts.google.com"));
    assert.ok(!domainMatches("accounts.google.com", "mail.accounts.google.com"));
  });

  test("Studio requests get only youtube.com cookies, rotation only google.com cookies; other domains are dropped", () => {
    const jar = new CookieJar(testCookies());
    const studio = jar.header(STUDIO);
    assert.match(studio, /SAPISID=/);
    assert.ok(studio.includes(SECRET.ysc));
    assert.ok(!studio.includes(SECRET.psid), "a google.com cookie went to Studio");
    assert.ok(!studio.includes(SECRET.accounts));
    const rotate = jar.header(ACCOUNTS);
    assert.ok(rotate.includes(SECRET.psid) && rotate.includes(SECRET.psidts) && rotate.includes(SECRET.accounts));
    assert.ok(!rotate.includes(SECRET.ysc), "a youtube.com cookie went to Google's sign-in host");
    assert.ok(!jar.secrets().includes(SECRET.other), "a cookie of another domain was kept");
  });

  test("only Google's own hosts over https get a Cookie header", () => {
    const jar = new CookieJar(testCookies());
    assert.throws(() => jar.header("https://example.com/"), CookieHostError);
    assert.throws(() => jar.header("http://studio.youtube.com/"), CookieHostError);
    assert.throws(() => jar.header("https://www.youtube.com/"), CookieHostError);
  });

  test("expired cookies are neither sent nor kept", () => {
    const now = Date.now();
    const jar = new CookieJar([
      ...testCookies(),
      {
        name: "OLD",
        value: "old-value-1",
        domain: ".youtube.com",
        path: "/",
        expires: 10,
        secure: true,
        httpOnly: false,
      },
    ]);
    assert.ok(!jar.header(STUDIO, now).includes("old-value-1"));
    assert.equal(
      jar.export(now).find((c) => c.name === "OLD"),
      undefined,
    );
    const soon = new CookieJar([
      {
        name: "SOON",
        value: "soon-value-1",
        domain: ".youtube.com",
        path: "/",
        expires: Math.floor(now / 1000) + 60,
        secure: true,
        httpOnly: false,
      },
    ]);
    assert.ok(soon.header(STUDIO, now).includes("soon-value-1"));
    assert.ok(!soon.header(STUDIO, now + 120_000).includes("soon-value-1"));
  });

  test("Set-Cookie: new values replace, Max-Age=0 deletes, another domain is refused, changed only when it changed", () => {
    const jar = new CookieJar(testCookies());
    assert.equal(jar.changed, false);
    assert.equal(jar.apply([`YSC=${SECRET.ysc}; Domain=.youtube.com; Path=/; Secure`], STUDIO), false, "same value");
    jar.markSaved();
    assert.equal(jar.apply(["YSC=fresh-ysc-1; Domain=.youtube.com; Path=/; Secure; HttpOnly"], STUDIO), true);
    assert.equal(jar.value("YSC"), "fresh-ysc-1");
    assert.equal(jar.changed, true);
    assert.equal(jar.apply(["SID=; Domain=.youtube.com; Path=/; Max-Age=0"], STUDIO), true);
    assert.equal(jar.value("SID"), null);
    assert.equal(jar.apply(["EVIL=1; Domain=.example.com; Path=/"], STUDIO), false);
    assert.equal(
      jar.apply(["GOOG=1; Domain=.google.com; Path=/"], STUDIO),
      false,
      "Studio cannot set a google.com cookie",
    );
    const hostOnly = parseSetCookie("A=b; Path=/", ACCOUNTS);
    assert.equal(hostOnly?.cookie.domain, "accounts.google.com");
    assert.equal(parseSetCookie("garbage", ACCOUNTS), null);
  });

  test("prints as a count, never a value", () => {
    const jar = new CookieJar(testCookies());
    assert.doesNotMatch(inspect(jar), /testsecret/);
    assert.doesNotMatch(JSON.stringify({ jar }), /testsecret/);
  });

  test("redaction replaces every secret", () => {
    assert.equal(redactSecrets(`a ${SECRET.sid} b ${SECRET.sid}`, [SECRET.sid]), "a [redacted] b [redacted]");
  });
});

describe("session file", () => {
  test("owner-only file in an owner-only folder, written atomically, saved again only when something changed", {
    skip: process.platform === "win32",
  }, () => {
    const home = join(dir, "store");
    const s = writeTestSession(home, "work");
    const { file, dir: folder } = sessionPaths(home, "work");
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(folder).mode & 0o777, 0o700);
    assert.deepEqual(
      readdirSync(folder).filter((f) => f.includes(".tmp-")),
      [],
      "no temporary file left behind",
    );
    const data = readSessionFile(file);
    assert.deepEqual(Object.keys(data ?? {}).sort(), [
      "channels",
      "cookies",
      "defaultChannel",
      "rotatedAt",
      "savedAt",
      "userAgent",
      "version",
    ]);
    assert.ok(!JSON.stringify(data).includes(SECRET.other), "a cookie of another domain was written");
    const before = statSync(file).mtimeMs;
    assert.equal(s.save(), false);
    assert.equal(statSync(file).mtimeMs, before);
    s.jar.apply(["YSC=changed-ysc-1; Domain=.youtube.com; Path=/"], STUDIO);
    assert.equal(s.save(), true);
    assert.equal(SavedSession.load(home, "work")?.jar.value("YSC"), "changed-ysc-1");
  });

  test("summaries and printing never carry a cookie value", () => {
    const s = writeTestSession(join(dir, "summary"), "main");
    assert.doesNotMatch(JSON.stringify(s), /testsecret/);
    assert.doesNotMatch(inspect(s, { depth: 10 }), /testsecret/);
    assert.equal(s.summary().canSign, true);
  });

  test("a damaged file is reported without echoing its content", () => {
    const home = join(dir, "damaged");
    writeTestSession(home, "main");
    writeFileSync(sessionPaths(home, "main").file, `{"cookies": "${SECRET.sid}"`);
    assert.throws(
      () => SavedSession.load(home, "main"),
      (e) => e instanceof SessionFileError && !e.message.includes(SECRET.sid),
    );
  });
});

describe("cookie rotation (unverified against Google: local fakes only)", () => {
  const studio = new FakeStudio({ videoCount: 1, days: 3 });

  test("posts to accounts.google.com with only google.com cookies, merges the new cookie and records the time", async () => {
    const home = join(dir, "rotate");
    const s = writeTestSession(home, "main");
    const f = googleFetch(studio);
    const r = await rotateCookies(s, { fetch: f });
    assert.equal(r.reason, "rotated");
    assert.equal(r.changed, true);
    assert.equal(f.seen.length, 1);
    assert.equal(f.seen[0]?.url, "https://accounts.google.com/RotateCookies");
    assert.equal(f.seen[0]?.body, '[000,"-0000000000000000000"]');
    assert.ok(!f.seen[0]?.headers.cookie?.includes(SECRET.ysc));
    const saved = SavedSession.load(home, "main");
    assert.equal(saved?.jar.value("__Secure-1PSIDTS", "https://accounts.google.com/"), "testsecret-rotated-1");
    assert.ok(saved?.rotatedAt);
    assert.equal(existsSync(sessionPaths(home, "main").lock), false, "the lock is released");
  });

  test("skipped within ten minutes of the last rotation, and again after them", async () => {
    const home = join(dir, "rotate-window");
    const s = writeTestSession(home, "main");
    let now = Date.parse("2026-12-01T10:00:00Z");
    const f = googleFetch(studio);
    assert.equal((await rotateCookies(s, { fetch: f, now: () => now })).reason, "rotated");
    now += ROTATE_MIN_INTERVAL_MS - 1000;
    assert.equal((await rotateCookies(s, { fetch: f, now: () => now })).reason, "recent");
    now += 2000;
    assert.equal((await rotateCookies(s, { fetch: f, now: () => now })).reason, "rotated");
    assert.equal(f.seen.length, 2);
  });

  test("a lock held by another process skips the rotation", async () => {
    const home = join(dir, "rotate-lock");
    const s = writeTestSession(home, "main");
    writeFileSync(sessionPaths(home, "main").lock, "999 now\n");
    const f = googleFetch(studio);
    assert.equal((await rotateCookies(s, { fetch: f })).reason, "locked");
    assert.equal(f.seen.length, 0);
  });

  test("without the cookies the endpoint reads it is a no-op that says why", async () => {
    const s = writeTestSession(join(dir, "rotate-missing"), "main", {
      cookies: testCookies().filter((c) => c.name !== "__Secure-1PSIDTS"),
    });
    const f = googleFetch(studio);
    const r = await rotateCookies(s, { fetch: f });
    assert.equal(r.reason, "missing_cookies");
    assert.match(r.message, /__Secure-1PSIDTS/);
    assert.equal(f.seen.length, 0);
  });

  test("turned off by PLAUDO_NO_ROTATE; a refusal does not move the rotation time", async () => {
    assert.equal(rotationDisabled({ PLAUDO_NO_ROTATE: "1" }), true);
    assert.equal(rotationDisabled({ PLAUDO_NO_ROTATE: "0" }), false);
    assert.equal(rotationDisabled({}), false);
    const s = writeTestSession(join(dir, "rotate-off"), "main");
    const f = googleFetch(studio, { rotateStatus: 401 });
    assert.equal((await rotateCookies(s, { fetch: f, disabled: true })).reason, "disabled");
    assert.equal(f.seen.length, 0);
    const r = await rotateCookies(s, { fetch: f });
    assert.equal(r.reason, "refused");
    assert.equal(r.status, 401);
    assert.equal(s.rotatedAt, null);
    assert.doesNotMatch(JSON.stringify(r), /testsecret/);
  });
});
