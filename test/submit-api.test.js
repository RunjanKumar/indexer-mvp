// Runs the /api/submit Pages Function directly, with fetch mocked.
import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost as submit } from "../functions/api/submit.js";
import { keyForHost } from "../lib/ownership.js";
import { INDEXNOW_ENDPOINT, INDEXNOW_ENDPOINTS } from "../lib/indexnow.js";

const env = { INDEXNOW_KEY_SECRET: "test-secret" };

function call(body, useEnv = env) {
  const request = new Request("https://checker.test/api/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return submit({ request, env: useEnv });
}

test("unverified domain gets 403 and IndexNow is never called", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response("not found", { status: 404 }));
  const res = await call({ urls: ["https://example.com/page"] });
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /example\.com is not verified/);
  const calledUrls = fetchMock.mock.calls.map((c) => String(c.arguments[0]));
  for (const endpoint of INDEXNOW_ENDPOINTS) {
    assert.ok(!calledUrls.includes(endpoint.url), `${endpoint.name} must not be called`);
  }
});

test("verified domain is submitted to IndexNow with its key", async (t) => {
  const key = await keyForHost("my-site.pages.dev", env.INDEXNOW_KEY_SECRET);
  const fetchMock = t.mock.method(globalThis, "fetch", async (url) =>
    String(url) === INDEXNOW_ENDPOINT ? new Response(null, { status: 202 }) : new Response(key)
  );
  const res = await call({ urls: ["https://my-site.pages.dev/", "my-site.pages.dev/about"] });
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.count, 2);

  const indexNowCall = fetchMock.mock.calls.find((c) => String(c.arguments[0]) === INDEXNOW_ENDPOINT);
  assert.deepEqual(JSON.parse(indexNowCall.arguments[1].body), {
    host: "my-site.pages.dev",
    key,
    keyLocation: `https://my-site.pages.dev/${key}.txt`,
    urlList: ["https://my-site.pages.dev/", "https://my-site.pages.dev/about"],
  });
});

test("links from different domains are refused", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response("x"));
  const res = await call({ urls: ["https://my-site.pages.dev/", "https://example.com/"] });
  assert.equal(res.status, 400);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("bad input and missing secret are reported", async () => {
  assert.equal((await call({})).status, 400);
  assert.equal((await call({ urls: ["ftp://x.com/a"] })).status, 400);
  assert.equal((await call({ urls: Array.from({ length: 101 }, (_, i) => `https://e.com/${i}`) })).status, 400);
  const noSecret = await call({ urls: ["https://example.com/"] }, {});
  assert.equal(noSecret.status, 500);
  assert.match((await noSecret.json()).error, /INDEXNOW_KEY_SECRET/);
});
