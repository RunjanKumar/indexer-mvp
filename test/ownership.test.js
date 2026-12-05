import test from "node:test";
import assert from "node:assert/strict";
import { normalizeHost, keyForHost, keyFileUrl, verifyOwnership } from "../lib/ownership.js";

const SECRET = "test-secret";

test("normalizeHost accepts URLs and bare domains", () => {
  assert.equal(normalizeHost("https://Example.com/some/page?x=1"), "example.com");
  assert.equal(normalizeHost("WWW.Example.COM"), "www.example.com");
  assert.equal(normalizeHost("  example.com.  "), "example.com");
  assert.equal(normalizeHost("my-site.pages.dev"), "my-site.pages.dev");
});

test("normalizeHost rejects empty, local and private hosts", () => {
  assert.throws(() => normalizeHost(""), /Enter a domain/);
  assert.throws(() => normalizeHost("localhost"), /domain name/);
  assert.throws(() => normalizeHost("app.localhost"), /Local addresses/);
  assert.throws(() => normalizeHost("192.168.1.10"), /Private network/);
  assert.throws(() => normalizeHost("http://[::1]/"), /domain name/);
});

test("keyForHost is stable, IndexNow-shaped, and different per host and secret", async () => {
  const a = await keyForHost("example.com", SECRET);
  assert.match(a, /^[a-f0-9]{32}$/);
  assert.equal(await keyForHost("example.com", SECRET), a);
  assert.notEqual(await keyForHost("www.example.com", SECRET), a);
  assert.notEqual(await keyForHost("example.com", "other-secret"), a);
  assert.equal(keyFileUrl("example.com", a), `https://example.com/${a}.txt`);
});

test("verifyOwnership passes when the key file holds the key (BOM and newline allowed)", async (t) => {
  const key = await keyForHost("example.com", SECRET);
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(`﻿${key}\n`));
  const result = await verifyOwnership("example.com", SECRET);
  assert.equal(result.verified, true);
  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, `https://example.com/${key}.txt`);
  assert.equal(options.redirect, "manual");
});

test("verifyOwnership fails with a clear reason", async (t) => {
  const cases = [
    [() => new Response("nope", { status: 404 }), /HTTP 404/],
    [() => new Response(null, { status: 301, headers: { location: "https://www.example.com/k.txt" } }), /redirects to https:\/\/www\.example\.com/],
    [() => new Response("<html>soft 404</html>"), /content is not the key/],
    [() => { throw new TypeError("fetch failed"); }, /Could not load/],
  ];
  for (const [respond, expected] of cases) {
    t.mock.method(globalThis, "fetch", async () => respond());
    const result = await verifyOwnership("example.com", SECRET);
    assert.equal(result.verified, false);
    assert.match(result.reason, expected);
    t.mock.restoreAll();
  }
});
