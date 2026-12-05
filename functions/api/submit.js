// POST /api/submit  { urls: [...] }  ->  sends the URLs to IndexNow
// Only works for a domain whose key file is live right now (checked on every call).
import { normalizeInput } from "../../lib/preflight.js";
import { normalizeHost, verifyOwnership } from "../../lib/ownership.js";
import { submitToIndexNow } from "../../lib/indexnow.js";
import { handle, json, readJson, requireSecret, HttpError } from "../../lib/http.js";

const MAX_URLS = 100;

export const onRequestPost = handle(async ({ request, env }) => {
  const secret = requireSecret(env);
  const { urls } = await readJson(request);
  if (!Array.isArray(urls) || !urls.length) throw new HttpError(400, "Send the links as { urls: [...] }.");
  if (urls.length > MAX_URLS) throw new HttpError(400, `Up to ${MAX_URLS} links per submit.`);

  let parsed;
  try {
    parsed = [...new Set(urls.map((u) => normalizeInput(u).href))].map((href) => new URL(href));
  } catch (err) {
    throw new HttpError(400, err.message);
  }

  const hosts = new Set(parsed.map((u) => u.hostname));
  if (hosts.size !== 1) throw new HttpError(400, "All links in one submit must be on the same domain.");

  let host;
  try {
    host = normalizeHost([...hosts][0]);
  } catch (err) {
    throw new HttpError(400, err.message);
  }

  const ownership = await verifyOwnership(host, secret);
  if (!ownership.verified) {
    return json({ ok: false, host, error: `${host} is not verified. ${ownership.reason}` }, 403);
  }

  const result = await submitToIndexNow({
    host,
    key: ownership.key,
    keyLocation: ownership.fileUrl,
    urls: parsed.map((u) => u.href),
  });
  return json({ host, count: parsed.length, ...result }, result.ok ? 200 : 502);
});
