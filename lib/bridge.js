// Bridge page storage and HTML/XML rendering.
// Uses Web-standard APIs only so it runs identically in Node and Cloudflare Pages Functions.
// Persistence uses env.BRIDGES (Cloudflare KV in production, or a local file-backed KV shim in dev-server.js),
// with an in-memory fallback when no KV binding is configured.

import { assertPublicUrl, normalizeInput } from "./preflight.js";

export const DEFAULT_INDEXNOW_KEY = "0c1b29b2ff8c9957424e728e419f6fc3";
const BRIDGE_PREFIX = "bridge:";
const memoryStore = new Map();

function createMemoryKv() {
  return {
    async get(key) {
      return memoryStore.get(key) ?? null;
    },
    async put(key, value) {
      memoryStore.set(key, String(value));
    },
    async list({ prefix = "" } = {}) {
      const keys = [];
      for (const name of memoryStore.keys()) {
        if (name.startsWith(prefix)) keys.push({ name });
      }
      return { keys };
    },
  };
}

export function getBridgeStore(env) {
  return env?.BRIDGES || createMemoryKv();
}

export function clearMemoryBridges() {
  memoryStore.clear();
}

export function resolveSiteUrl(requestUrl, env) {
  const configured = String(env?.SITE_URL || "").trim().replace(/\/+$/, "");
  if (configured) return configured;
  return new URL(requestUrl).origin;
}

export function isPublicSite(siteUrl) {
  try {
    assertPublicUrl(siteUrl);
    return true;
  } catch {
    return false;
  }
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const escapeXml = escapeHtml;

async function shortHash(input) {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .slice(0, 4)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function makeSlug(targetUrl, title) {
  const u = new URL(targetUrl);
  const rawBase = title || `${u.hostname} ${u.pathname}`;
  const clean = rawBase
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const hash = await shortHash(targetUrl);
  return clean ? `${clean}-${hash}` : `link-${hash}`;
}

export async function saveBridge(env, { targetUrl, title, description }) {
  const normalized = normalizeInput(targetUrl);
  assertPublicUrl(normalized.href);

  const store = getBridgeStore(env);
  const slug = await makeSlug(normalized.href, title);
  const key = `${BRIDGE_PREFIX}${slug}`;

  let existing = null;
  try {
    const raw = await store.get(key);
    if (raw) existing = JSON.parse(raw);
  } catch {
    existing = null;
  }

  const now = new Date().toISOString();
  const cleanTitle = String(title || "").trim() || `${normalized.hostname}${normalized.pathname === "/" ? "" : normalized.pathname}`;
  const cleanDesc =
    String(description || "").trim() ||
    `Reference link and crawlable archive entry for ${normalized.hostname}.`;

  const record = {
    slug,
    targetUrl: normalized.href,
    host: normalized.hostname,
    title: cleanTitle.slice(0, 200),
    description: cleanDesc.slice(0, 500),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  await store.put(key, JSON.stringify(record));
  return record;
}

export async function getBridge(env, slug) {
  if (!slug || !/^[a-z0-9-]+$/i.test(slug)) return null;
  const raw = await getBridgeStore(env).get(`${BRIDGE_PREFIX}${slug}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function listBridges(env) {
  const store = getBridgeStore(env);
  const listed = await store.list({ prefix: BRIDGE_PREFIX });
  const items = [];
  for (const entry of listed.keys || []) {
    const raw = await store.get(entry.name);
    if (!raw) continue;
    try {
      items.push(JSON.parse(raw));
    } catch {
      // skip malformed entries
    }
  }
  items.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  return items;
}

export function renderBridgeHtml(item, siteUrl) {
  const base = siteUrl.replace(/\/+$/, "");
  const pageUrl = `${base}/guides/${item.slug}`;
  const title = escapeHtml(item.title);
  const desc = escapeHtml(item.description);
  const target = escapeHtml(item.targetUrl);
  const host = escapeHtml(item.host);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <meta name="description" content="${desc}" />
  <meta name="robots" content="index, follow" />
  <link rel="canonical" href="${escapeHtml(pageUrl)}" />
  <link rel="alternate" type="application/rss+xml" title="Updates" href="${escapeHtml(base)}/rss.xml" />
  <style>
    body { margin: 0; font: 16px/1.6 system-ui, -apple-system, sans-serif; background: #f6f7f9; color: #1a1d21; }
    main { max-width: 720px; margin: 48px auto; padding: 28px; background: #fff; border: 1px solid #dde1e6; border-radius: 12px; }
    h1 { margin: 0 0 12px; font-size: 24px; overflow-wrap: anywhere; }
    p { margin: 0 0 16px; color: #3c424a; }
    .cta { display: inline-block; padding: 10px 16px; border-radius: 8px; background: #2557d6; color: #fff; text-decoration: none; font-weight: 600; }
    .meta { font-size: 14px; color: #5f6670; word-break: break-all; }
    .nav { margin-top: 24px; padding-top: 16px; border-top: 1px solid #dde1e6; font-size: 14px; display: flex; gap: 16px; }
    .nav a { color: #2557d6; text-decoration: none; }
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>
    <p>${desc}</p>
    <p><a class="cta" href="${target}" rel="noopener noreferrer">Open Reference Link ↗</a></p>
    <p class="meta">Source domain: <strong>${host}</strong><br />Direct URL: <a href="${target}" rel="noopener noreferrer">${target}</a></p>
    <nav class="nav">
      <a href="/guides">All Bridge Pages</a>
      <a href="/">Index Checker</a>
      <a href="/sitemap.xml">Sitemap</a>
    </nav>
  </main>
</body>
</html>`;
}

export function renderArchiveHtml(items, siteUrl) {
  const base = siteUrl.replace(/\/+$/, "");
  const listHtml = items.length
    ? items
        .map(
          (item) =>
            `<li><a href="/guides/${escapeHtml(item.slug)}">${escapeHtml(item.title)}</a> <span class="host">(${escapeHtml(item.host)})</span></li>`
        )
        .join("\n      ")
    : "<li>No bridge pages published yet.</li>";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Published Bridge Pages</title>
  <meta name="robots" content="index, follow" />
  <link rel="canonical" href="${escapeHtml(base)}/guides" />
  <link rel="alternate" type="application/rss+xml" title="Updates" href="${escapeHtml(base)}/rss.xml" />
  <style>
    body { margin: 0; font: 16px/1.6 system-ui, -apple-system, sans-serif; background: #f6f7f9; color: #1a1d21; }
    main { max-width: 720px; margin: 48px auto; padding: 28px; background: #fff; border: 1px solid #dde1e6; border-radius: 12px; }
    h1 { margin: 0 0 16px; font-size: 24px; }
    ul { padding-left: 20px; }
    li { margin-bottom: 8px; }
    a { color: #2557d6; }
    .host { color: #5f6670; font-size: 14px; }
  </style>
</head>
<body>
  <main>
    <h1>Published Bridge Pages</h1>
    <ul>
      ${listHtml}
    </ul>
    <p><a href="/">← Back to Index Checker</a> · <a href="/sitemap.xml">Sitemap</a> · <a href="/rss.xml">RSS</a></p>
  </main>
</body>
</html>`;
}

export function renderSitemapXml(items, siteUrl) {
  const base = siteUrl.replace(/\/+$/, "");
  const urls = [
    `  <url>\n    <loc>${escapeXml(base)}/guides</loc>\n  </url>`,
    ...items.map(
      (item) =>
        `  <url>\n    <loc>${escapeXml(`${base}/guides/${item.slug}`)}</loc>\n    <lastmod>${escapeXml(item.updatedAt)}</lastmod>\n  </url>`
    ),
  ].join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`;
}

export function renderRssXml(items, siteUrl) {
  const base = siteUrl.replace(/\/+$/, "");
  const rssItems = items
    .map((item) => {
      const link = escapeXml(`${base}/guides/${item.slug}`);
      const pubDate = new Date(item.updatedAt || Date.now()).toUTCString();
      return `    <item>
      <title>${escapeXml(item.title)}</title>
      <link>${link}</link>
      <guid>${link}</guid>
      <description>${escapeXml(item.description)}</description>
      <pubDate>${escapeXml(pubDate)}</pubDate>
    </item>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0">\n  <channel>\n    <title>Published Bridge Pages</title>\n    <link>${escapeXml(base)}/guides</link>\n    <description>Crawlable reference links</description>\n${rssItems}\n  </channel>\n</rss>`;
}
