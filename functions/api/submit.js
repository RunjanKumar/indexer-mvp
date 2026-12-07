// POST /api/submit  { url, title?, description? }
// Skips domain ownership verification: for third-party links, creates a crawlable bridge page
// on this site and (when running on a public URL) submits the bridge page to IndexNow.
import { assertPublicUrl, normalizeInput } from "../../lib/preflight.js";
import {
  DEFAULT_INDEXNOW_KEY,
  isPublicSite,
  resolveSiteUrl,
  saveBridge,
} from "../../lib/bridge.js";
import { submitToIndexNow } from "../../lib/indexnow.js";
import { handle, json, readJson, HttpError } from "../../lib/http.js";

export const onRequestPost = handle(async ({ request, env }) => {
  const body = await readJson(request);
  const rawUrl = typeof body.url === "string" ? body.url : Array.isArray(body.urls) ? body.urls[0] : "";
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new HttpError(400, "Send a link as { url }.");
  }

  let parsed;
  try {
    parsed = normalizeInput(rawUrl);
    assertPublicUrl(parsed.href);
  } catch (err) {
    throw new HttpError(400, err.message);
  }

  const siteUrl = resolveSiteUrl(request.url, env);
  const siteHost = new URL(siteUrl).hostname;
  const publicSite = isPublicSite(siteUrl);

  const isSameHost = publicSite && parsed.hostname === siteHost;
  let bridge = null;
  let submitUrl = parsed.href;

  if (!isSameHost) {
    bridge = await saveBridge(env, {
      targetUrl: parsed.href,
      title: body.title,
      description: body.description,
    });
    submitUrl = `${siteUrl}/guides/${bridge.slug}`;
  }

  if (!publicSite) {
    return json({
      ok: true,
      mode: "local-preview",
      targetUrl: parsed.href,
      bridgeUrl: submitUrl,
      slug: bridge?.slug || null,
      message:
        "Bridge page created locally. Deploy to a public domain (or set SITE_URL) to notify Bing & Yandex via IndexNow.",
    });
  }

  const key = String(env?.INDEXNOW_KEY || DEFAULT_INDEXNOW_KEY).trim();
  const result = await submitToIndexNow({
    host: siteHost,
    key,
    keyLocation: `${siteUrl}/${key}.txt`,
    urls: [submitUrl],
  });

  return json(
    {
      mode: "live",
      host: siteHost,
      targetUrl: parsed.href,
      bridgeUrl: bridge ? submitUrl : null,
      slug: bridge?.slug || null,
      ...result,
    },
    result.ok ? 200 : 502
  );
});
