import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../../src/server/app.ts";
import { inlineHashes, pageCsp } from "../../src/server/security.ts";
import type { Db } from "../../src/storage/db.ts";
import { memDb } from "../support/helpers.ts";
import { app, get, PORT, TOKEN } from "./setup.ts";

let db: Db;
before(() => {
  db = memDb();
});

const text = async (path: string, status = 200) => {
  const res = await get(app(db), path);
  assert.equal(res.status, status, path);
  return { res, body: await res.text() };
};

describe("static dashboard files", () => {
  test("exported routes map to their HTML files", async () => {
    assert.match((await text("/")).body, /overview page/);
    assert.match((await text("/index.html")).body, /overview page/);
    assert.match((await text("/video")).body, /video page/);
    assert.match((await text("/video/")).body, /video page/);
    assert.match((await text("/video?id=FakeVid0001")).body, /video page/);
    const { res } = await text("/video");
    assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(res.headers.get("cache-control"), "no-cache");
  });

  test("assets are served with their type, hashed assets are cached", async () => {
    const { res, body } = await text("/_next/static/chunks/app.js");
    assert.match(body, /fixture chunk/);
    assert.equal(res.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.match(res.headers.get("cache-control") ?? "", /immutable/);
    assert.equal((await text("/video.txt")).res.headers.get("content-type"), "text/plain; charset=utf-8");
  });

  test("unknown paths get the exported 404 page with status 404", async () => {
    assert.match((await text("/nope", 404)).body, /fixture not found page/);
    assert.match((await text("/_next/static/missing.js", 404)).body, /fixture not found page/);
  });

  test("paths cannot leave the build folder", async () => {
    for (const p of ["/..%2fsetup.ts", "/%2e%2e%2fsetup.ts", "/_next/..%2f..%2fsetup.ts", "/..%5csetup.ts", "/%00"]) {
      const res = await get(app(db), p);
      assert.ok(res.status === 400 || res.status === 404, `${p}: ${res.status}`);
      assert.doesNotMatch(await res.text(), /STATIC_FIXTURE/);
    }
  });

  test("only GET and HEAD", async () => {
    const head = await app(db).request("/video", { method: "HEAD", headers: { Host: `127.0.0.1:${PORT}` } });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    const put = await app(db).request("/video", {
      method: "PUT",
      headers: { Host: `127.0.0.1:${PORT}`, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(put.status, 405);
  });

  test("pages carry a CSP that allows exactly their inline scripts and styles", async () => {
    const { res } = await text("/");
    const csp = res.headers.get("content-security-policy") ?? "";
    const script = createHash("sha256").update("self.__fixture = 1;").digest("base64");
    assert.match(csp, /default-src 'self'/);
    assert.ok(csp.includes(`script-src 'self' 'sha256-${script}'`), csp);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    assert.match(csp, /connect-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /object-src 'none'/);
    const video = (await text("/video")).res.headers.get("content-security-policy") ?? "";
    const style = createHash("sha256").update("main{color:inherit}").digest("base64");
    assert.ok(video.includes(`style-src 'self' 'sha256-${style}'`), video);
  });

  test("JSON data blocks are not hashed as scripts", () => {
    assert.deepEqual(inlineHashes('<script type="application/json">{"a":1}</script><script src="/x.js"></script>'), {
      scripts: [],
      styles: [],
    });
  });

  test("without a build the root says how to build it and the API still works", async () => {
    const bare = createApp({ db, port: () => PORT, token: TOKEN, staticDir: null });
    const res = await bare.request("/", { headers: { Host: `127.0.0.1:${PORT}` } });
    assert.equal(res.status, 503);
    assert.match(await res.text(), /build:dashboard/);
    assert.equal((await bare.request("/api/health", { headers: { Host: `127.0.0.1:${PORT}` } })).status, 200);
  });
});

const OUT = fileURLToPath(new URL("../../dashboard/out/", import.meta.url));
const BUILT = existsSync(join(OUT, "index.html"));

function htmlFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? htmlFiles(join(dir, e.name)) : e.name.endsWith(".html") ? [join(dir, e.name)] : [],
  );
}

/** The markup outside inline scripts, where the React payload may mention the word style as data. */
const markup = (html: string) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

describe("built dashboard pages stay inside the CSP", {
  skip: BUILT ? false : "dashboard/out is not built: run npm run build:dashboard",
}, () => {
  test("no exported page has a style attribute or a style element", () => {
    const files = htmlFiles(OUT);
    assert.ok(files.length >= 7, `only ${files.length} HTML files in dashboard/out`);
    for (const file of files) {
      const name = relative(OUT, file);
      const html = markup(readFileSync(file, "utf8"));
      const attr = /<[a-z][^>]*\sstyle\s*=/i.exec(html);
      assert.equal(attr, null, `${name} has a style attribute: ${attr?.[0].slice(0, 120)}`);
      assert.doesNotMatch(html, /<style[\s>]/i, `${name} has a <style> element`);
    }
  });

  test("every exported page gets a policy without unsafe-inline, its inline scripts hashed", () => {
    for (const file of htmlFiles(OUT)) {
      const html = readFileSync(file, "utf8");
      const hashes = inlineHashes(html);
      const csp = pageCsp(hashes);
      assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/, relative(OUT, file));
      assert.deepEqual(hashes.styles, [], `${relative(OUT, file)} needs style hashes`);
      for (const h of hashes.scripts) assert.ok(csp.includes(`'sha256-${h}'`));
    }
  });
});
