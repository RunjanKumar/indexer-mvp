import test from "node:test";
import assert from "node:assert/strict";
import { submitToIndexNow, INDEXNOW_ENDPOINT, INDEXNOW_ENDPOINTS } from "../lib/indexnow.js";

const PAYLOAD = {
  host: "example.com",
  key: "0123456789abcdef0123456789abcdef",
  keyLocation: "https://example.com/0123456789abcdef0123456789abcdef.txt",
  urls: ["https://example.com/a", "https://example.com/b"],
};

test("sends the IndexNow JSON body to the shared endpoint", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
  const result = await submitToIndexNow(PAYLOAD);

  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, INDEXNOW_ENDPOINT);
  assert.equal(options.method, "POST");
  assert.deepEqual(JSON.parse(options.body), {
    host: PAYLOAD.host,
    key: PAYLOAD.key,
    keyLocation: PAYLOAD.keyLocation,
    urlList: PAYLOAD.urls,
  });
  assert.deepEqual(result.ok, true);
  assert.equal(result.status, 200);
});

test("maps IndexNow status codes", async (t) => {
  const expected = { 202: true, 400: false, 403: false, 422: false, 429: false, 418: false };
  for (const [status, ok] of Object.entries(expected)) {
    t.mock.method(globalThis, "fetch", async () => new Response(null, { status: Number(status) }));
    const result = await submitToIndexNow(PAYLOAD);
    assert.equal(result.ok, ok, `HTTP ${status}`);
    assert.equal(result.status, Number(status));
    assert.ok(result.message.length > 0);
    t.mock.restoreAll();
  }
});

test("if the shared endpoint answers 429, the next engine gets the same body", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async (url) =>
    new Response(null, { status: url === INDEXNOW_ENDPOINT ? 429 : 200 })
  );
  const result = await submitToIndexNow(PAYLOAD);
  assert.equal(result.ok, true);
  assert.equal(result.endpoint, "Bing");
  assert.equal(fetchMock.mock.callCount(), 2);
  const [first, second] = fetchMock.mock.calls.map((c) => c.arguments);
  assert.equal(second[0], INDEXNOW_ENDPOINTS[1].url);
  assert.equal(second[1].body, first[1].body);
  assert.deepEqual(result.attempts.map((a) => a.status), [429, 200]);
});

test("a real answer like 403 is final: no other engine is tried", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 403 }));
  const result = await submitToIndexNow(PAYLOAD);
  assert.equal(result.ok, false);
  assert.equal(result.status, 403);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("all engines busy gives the 429 message", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429 }));
  const result = await submitToIndexNow(PAYLOAD);
  assert.equal(result.ok, false);
  assert.equal(result.status, 429);
  assert.match(result.message, /Too many requests/);
  assert.equal(fetchMock.mock.callCount(), INDEXNOW_ENDPOINTS.length);
});

test("network failure is reported, not thrown", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed");
  });
  const result = await submitToIndexNow(PAYLOAD);
  assert.equal(result.ok, false);
  assert.equal(result.status, null);
  assert.match(result.message, /Could not reach IndexNow/);
});
