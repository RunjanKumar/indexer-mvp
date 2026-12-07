// Runs the /api/submit Pages Function directly, with fetch mocked.
import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost as submit } from "../functions/api/submit.js";
import { clearMemoryBridges, DEFAULT_INDEXNOW_KEY } from "../lib/bridge.js";
import { INDEXNOW_ENDPOINT, INDEXNOW_ENDPOINTS } from "../lib/indexnow.js";

function call(body, { origin = "https://my-checker.pages.dev", env = {} } = {}) {
  const request = new Request(`${origin}/api/submit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return submit({ request, env });
}

test("local preview creates a bridge page without calling IndexNow", async (t) => {
  clearMemoryBridges();
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
  const res = await call(
    { url: "https://third-party.com/article", title: "Third Party Article" },
    { origin: "http://localhost:8788" }
  );
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.mode, "local-preview");
  assert.match(data.bridgeUrl, /^http:\/\/localhost:8788\/guides\/third-party-article-/);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("public deployment creates a bridge page for third-party URLs and submits it to IndexNow", async (t) => {
  clearMemoryBridges();
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 202 }));

  const res = await call({
    url: "https://third-party.com/pdf-guide",
    title: "External Guide",
    description: "Helpful reference",
  });
  const data = await res.json();

  assert.equal(res.status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.mode, "live");
  assert.equal(data.host, "my-checker.pages.dev");
  assert.match(data.bridgeUrl, /^https:\/\/my-checker\.pages\.dev\/guides\/external-guide-/);

  assert.equal(fetchMock.mock.callCount(), 1);
  const [endpointUrl, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(endpointUrl, INDEXNOW_ENDPOINT);
  assert.deepEqual(JSON.parse(options.body), {
    host: "my-checker.pages.dev",
    key: DEFAULT_INDEXNOW_KEY,
    keyLocation: `https://my-checker.pages.dev/${DEFAULT_INDEXNOW_KEY}.txt`,
    urlList: [data.bridgeUrl],
  });
});

test("same-host URL on a public deployment is submitted directly without a bridge page", async (t) => {
  clearMemoryBridges();
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
  const res = await call({ url: "https://my-checker.pages.dev/about" });
  const data = await res.json();

  assert.equal(res.status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.bridgeUrl, null);
  assert.deepEqual(JSON.parse(fetchMock.mock.calls[0].arguments[1].body).urlList, [
    "https://my-checker.pages.dev/about",
  ]);
});

test("rejects missing, invalid, or private URLs without calling IndexNow", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
  assert.equal((await call({})).status, 400);
  assert.equal((await call({ url: "ftp://x.com/a" })).status, 400);
  assert.equal((await call({ url: "http://127.0.0.1/admin" })).status, 400);
  for (const endpoint of INDEXNOW_ENDPOINTS) {
    assert.ok(!fetchMock.mock.calls.some((c) => String(c.arguments[0]) === endpoint.url));
  }
});
