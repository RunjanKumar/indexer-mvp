import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeInput,
  isPrivateAddress,
  extractRobotsMeta,
  extractCanonical,
  extractCanonicalHeader,
  extractTitle,
  extractDescription,
  parseXRobotsTag,
  hasNoindex,
  readHead,
  checkUrl,
} from "../lib/preflight.js";

test("normalizeInput adds https:// and drops the #hash", () => {
  assert.equal(normalizeInput("example.com/page#top").href, "https://example.com/page");
  assert.equal(normalizeInput("  http://example.com  ").href, "http://example.com/");
});

test("normalizeInput rejects other schemes and garbage", () => {
  assert.throws(() => normalizeInput("ftp://example.com/file"), /Only http/);
  assert.throws(() => normalizeInput("http://"), /Not a valid link/);
});

test("isPrivateAddress spots local and private IPs", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "172.32.0.1", "2606:4700::1111", "example.com", "fdic.gov"]) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

test("checkUrl refuses localhost and private IPs, including disguised ones", async () => {
  const cases = {
    "http://localhost:3000/": /Local addresses are not allowed/,
    "http://LOCALHOST./": /Local addresses are not allowed/,
    "http://192.168.1.1/": /Private network addresses are not allowed/,
    "http://2130706433/": /Private network addresses are not allowed/, // = 127.0.0.1
    "http://[::ffff:127.0.0.1]/": /Private network addresses are not allowed/,
    "http://[::1]:8080/": /Private network addresses are not allowed/,
  };
  for (const [url, expected] of Object.entries(cases)) {
    const result = await checkUrl(url);
    assert.match(result.error, expected, url);
  }
});

test("Cloudflare's 530 'error code: 1016' is reported as domain not found", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("error code: 1016", { status: 530 }));
  const result = await checkUrl("https://no-such-domain-xyz.com/");
  assert.equal(result.error, "Could not load the page: domain not found");
});

test("a real 530 page from a site is still treated as a page status", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    new Response("<html><head><title>Down</title></head></html>", { status: 530, headers: { "content-type": "text/html" } })
  );
  const result = await checkUrl("https://example.com/");
  assert.equal(result.status, 530);
  assert.equal(result.title, "Down");
  assert.equal(result.engines[0].indexable, false);
});

test("readHead stops at </head> and never reads the body", async () => {
  const html = `<html><head><title>T</title><meta name="robots" content="noindex"></head><body>${"x".repeat(1e6)}</body></html>`;
  // Deliver the page in small chunks, like a real network response.
  const bytes = new TextEncoder().encode(html);
  let pos = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (pos >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(pos, pos + 64));
      pos += 64;
    },
  });
  const head = await readHead(new Response(stream));
  assert.ok(head.includes('content="noindex"'));
  assert.ok(head.length < 500, `read ${head.length} chars`);
});

test("readHead stops at <body> when </head> is missing", async () => {
  const head = await readHead(new Response(`<title>T</title><body class="x">${"y".repeat(1000)}`));
  assert.ok(head.startsWith("<title>T</title><body"));
});

test("extractRobotsMeta reads robots and bot-specific tags in any attribute order", () => {
  const html = `
    <meta content="index, follow" name="robots">
    <meta name='googlebot' content='noindex'>
    <meta name="description" content="not robots">`;
  assert.deepEqual(extractRobotsMeta(html), [
    { name: "robots", content: "index, follow" },
    { name: "googlebot", content: "noindex" },
  ]);
});

test("hasNoindex", () => {
  assert.equal(hasNoindex("NOINDEX, follow"), true);
  assert.equal(hasNoindex("none"), true);
  assert.equal(hasNoindex("index, follow"), false);
  assert.equal(hasNoindex("noimageindex"), false);
});

test("parseXRobotsTag keeps user-agent prefixes", () => {
  assert.deepEqual(parseXRobotsTag("noindex"), [{ ua: null, directive: "noindex" }]);
  assert.deepEqual(parseXRobotsTag("googlebot: noindex, nofollow"), [
    { ua: "googlebot", directive: "noindex" },
    { ua: "googlebot", directive: "nofollow" },
  ]);
  assert.deepEqual(parseXRobotsTag("unavailable_after: 25 Jun 2030"), [
    { ua: null, directive: "unavailable_after: 25 jun 2030" },
  ]);
  assert.deepEqual(parseXRobotsTag(null), []);
});

test("extractCanonical resolves relative links and multi-value rel", () => {
  const html = `<link rel="Canonical" href="/real-page"><link rel="stylesheet" href="/x.css">`;
  assert.equal(extractCanonical(html, "https://example.com/a?b=1"), "https://example.com/real-page");
  assert.equal(extractCanonical(`<link href="/p" rel="alternate canonical">`, "https://e.com/"), "https://e.com/p");
  assert.equal(extractCanonical("<p>no canonical</p>", "https://e.com/"), null);
});

test("extractCanonicalHeader reads the Link header", () => {
  assert.equal(
    extractCanonicalHeader('<https://example.com/doc.pdf>; rel="canonical"', "https://example.com/x"),
    "https://example.com/doc.pdf"
  );
  assert.equal(extractCanonicalHeader('<https://e.com/a>; rel="preload"', "https://e.com/"), null);
});

test("extractTitle trims whitespace and decodes entities", () => {
  assert.equal(extractTitle("<title>\n  Tom &amp; Jerry &#8211; Home \n</title>"), "Tom & Jerry – Home");
  assert.equal(extractTitle("<p>none</p>"), null);
});

test("extractDescription reads meta description and og:description", () => {
  assert.equal(
    extractDescription('<meta name="description" content="Helpful &amp; clear guide">'),
    "Helpful & clear guide"
  );
  assert.equal(
    extractDescription('<meta property="og:description" content="OG summary">'),
    "OG summary"
  );
  assert.equal(extractDescription("<p>none</p>"), null);
});
