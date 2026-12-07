// Checks whether search engines are allowed to index a URL.
// It reads the page the way a crawler would: HTTP status, redirects,
// X-Robots-Tag header, <meta name="robots">, canonical and robots.txt.
// Runs in Node 18+ and in Cloudflare Workers (only web-standard APIs).

import { parseRobots, isAllowed } from "./robots.js";

const ENGINES = [
  { name: "Google", ua: "googlebot" },
  { name: "Bing", ua: "bingbot" },
];
export const USER_AGENT = "Mozilla/5.0 (compatible; IndexChecker/1.0)";
const TIMEOUT_MS = 10_000;
// Cloudflare's free plan allows 50 outgoing requests per call, so keep redirect chains short.
const MAX_REDIRECTS = 5;
// Robots meta, canonical and title live in <head>; reading only that keeps CPU time low.
const MAX_HEAD_BYTES = 512 * 1024;
const MAX_ROBOTS_BYTES = 512 * 1024;
// X-Robots-Tag directives that contain a colon but are not a user-agent prefix
const DIRECTIVES_WITH_VALUE = ["unavailable_after", "max-snippet", "max-image-preview", "max-video-preview"];

// ---------- URL safety ----------

export function normalizeInput(input) {
  const trimmed = String(input).trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error("Not a valid link");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http:// and https:// links are supported");
  }
  url.hash = "";
  return url;
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isPrivateAddress(ip) {
  const v4 = IPV4.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  const v6 = ip.toLowerCase();
  if (!v6.includes(":")) return false;
  if (v6.startsWith("::ffff:")) {
    const mapped = v6.slice(7);
    if (IPV4.test(mapped)) return isPrivateAddress(mapped);
    // URL parsing turns ::ffff:127.0.0.1 into ::ffff:7f00:1
    const [hi, lo] = mapped.split(":").map((h) => parseInt(h, 16));
    if (Number.isInteger(hi) && Number.isInteger(lo)) {
      return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
  }
  return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6);
}

// Blocks localhost and private-network IPs so the checker cannot be pointed
// at the machine it runs on. (URL parsing already turns tricks like
// http://2130706433/ into 127.0.0.1.) On Cloudflare, Workers cannot reach
// private networks anyway; this is the extra guard for local runs.
export function assertPublicUrl(urlString) {
  const host = new URL(urlString).hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) {
    throw new Error("Local addresses are not allowed");
  }
  if (isPrivateAddress(host)) {
    throw new Error("Private network addresses are not allowed");
  }
}

// ---------- fetching ----------

// On Cloudflare Workers, a domain that does not exist (or cannot be reached) does not
// throw: fetch returns HTTP 530 with a body like "error code: 1016". Turn that into an
// error so it is reported as "domain not found" instead of a page status.
const CLOUDFLARE_DNS_ERRORS = ["1001", "1016"];

async function cloudflareConnectionCheck(res) {
  if (res.status !== 530) return res;
  const body = await readText(res, 2048);
  const code = /error code:\s*(\d+)/i.exec(body)?.[1];
  if (!code) return new Response(body, { status: res.status, headers: res.headers });
  throw new Error(CLOUDFLARE_DNS_ERRORS.includes(code) ? "domain not found" : `site could not be reached (Cloudflare error ${code})`);
}

// Follows redirects by hand so every hop is recorded and checked.
async function fetchFollowing(urlString) {
  const redirects = [];
  let current = urlString;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertPublicUrl(current);
    const res = await cloudflareConnectionCheck(
      await fetch(current, {
        redirect: "manual",
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    );
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      redirects.push({ url: current, status: res.status });
      res.body?.cancel().catch(() => {});
      current = new URL(location, current).href;
      continue;
    }
    return { res, finalUrl: current, redirects };
  }
  throw new Error(`Too many redirects (more than ${MAX_REDIRECTS})`);
}

// Reads the body as text, up to maxBytes. If stopAt is given, stops as soon
// as the text read so far matches it.
export async function readText(res, maxBytes, stopAt) {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    const before = text.length;
    text += decoder.decode(value, { stream: true });
    // Only look at the new part (plus a little overlap) so long pages stay cheap.
    if (stopAt && stopAt.test(text.slice(Math.max(0, before - 16)))) break;
  }
  reader.cancel().catch(() => {});
  return text;
}

// Reads the page only up to </head> (or <body>), where robots meta, canonical and title live.
export function readHead(res) {
  return readText(res, MAX_HEAD_BYTES, /<\/head\s*>|<body[\s>]/i);
}

async function fetchRobots(origin) {
  try {
    const { res } = await fetchFollowing(`${origin}/robots.txt`);
    if (res.ok) {
      return { status: res.status, groups: parseRobots(await readText(res, MAX_ROBOTS_BYTES)) };
    }
    res.body?.cancel().catch(() => {});
    // 4xx: no robots.txt, so crawlers may fetch everything.
    if (res.status >= 400 && res.status < 500) return { status: res.status, groups: [] };
    // 5xx: Google stops crawling the site until robots.txt loads again.
    return { status: res.status, error: `robots.txt returns HTTP ${res.status}, so crawlers treat the whole site as blocked` };
  } catch (err) {
    return { status: null, error: `robots.txt could not be loaded (${describeError(err)}), so crawlers treat the whole site as blocked` };
  }
}

// ---------- HTML / header parsing ----------

function parseAttributes(tag) {
  const attrs = {};
  const re = /([^\s=<>"'/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let m;
  while ((m = re.exec(tag))) attrs[m[1].toLowerCase()] = (m[2] ?? m[3] ?? m[4] ?? "").trim();
  return attrs;
}

// <meta name="robots|googlebot|bingbot|..." content="...">
export function extractRobotsMeta(html) {
  const found = [];
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = parseAttributes(tag);
    const name = (attrs.name || "").toLowerCase();
    if (attrs.content !== undefined && (name === "robots" || name.endsWith("bot"))) {
      found.push({ name, content: attrs.content });
    }
  }
  return found;
}

export function extractCanonical(html, baseUrl) {
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = parseAttributes(tag);
    const rels = (attrs.rel || "").toLowerCase().split(/\s+/);
    if (rels.includes("canonical") && attrs.href) return resolveUrl(attrs.href, baseUrl);
  }
  return null;
}

// Link: <https://example.com/page>; rel="canonical"
export function extractCanonicalHeader(linkHeader, baseUrl) {
  const m = /<([^>]+)>\s*;[^,]*\brel\s*=\s*"?canonical"?/i.exec(linkHeader || "");
  return m ? resolveUrl(m[1], baseUrl) : null;
}

export function extractTitle(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!m) return null;
  return decodeEntities(m[1].replace(/\s+/g, " ").trim()) || null;
}

export function extractDescription(html) {
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = parseAttributes(tag);
    const name = (attrs.name || "").toLowerCase();
    const prop = (attrs.property || "").toLowerCase();
    if ((name === "description" || prop === "og:description") && attrs.content) {
      return decodeEntities(attrs.content.replace(/\s+/g, " ").trim()) || null;
    }
  }
  return null;
}

function decodeEntities(text) {
  return text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

// "googlebot: noindex, nofollow" -> [{ua:"googlebot", directive:"noindex"}, {ua:"googlebot", directive:"nofollow"}]
export function parseXRobotsTag(value) {
  const out = [];
  let ua = null;
  for (const raw of String(value || "").split(",")) {
    let token = raw.trim().toLowerCase();
    if (!token) continue;
    const m = /^([a-z0-9_-]+)\s*:\s*(.*)$/.exec(token);
    if (m && !DIRECTIVES_WITH_VALUE.includes(m[1])) {
      ua = m[1];
      token = m[2].trim();
      if (!token) continue;
    }
    out.push({ ua, directive: token });
  }
  return out;
}

export function hasNoindex(content) {
  return String(content)
    .toLowerCase()
    .split(/[\s,]+/)
    .some((t) => t === "noindex" || t === "none");
}

function resolveUrl(href, baseUrl) {
  try {
    return new URL(href, baseUrl).href;
  } catch {
    return href;
  }
}

function sameUrl(a, b) {
  const clean = (u) => {
    try {
      const url = new URL(u);
      url.hash = "";
      return url.href.replace(/\/$/, "");
    } catch {
      return u;
    }
  };
  return clean(a) === clean(b);
}

export function describeError(err) {
  if (err?.name === "TimeoutError") return `timed out after ${TIMEOUT_MS / 1000}s`;
  const code = err?.cause?.code || err?.code;
  if (code === "ENOTFOUND") return "domain not found";
  if (code === "ECONNREFUSED") return "connection refused";
  if (code) return code;
  return err?.message || String(err);
}

function searchLinks(urlString) {
  const u = new URL(urlString);
  const bare = `${u.host}${u.pathname}${u.search}`.replace(/\/$/, "");
  return {
    google: `https://www.google.com/search?q=${encodeURIComponent(`site:${bare}`)}`,
    bing: `https://www.bing.com/search?q=${encodeURIComponent(`url:${urlString}`)}`,
  };
}

// ---------- main check ----------

export async function checkUrl(input) {
  let url;
  try {
    url = normalizeInput(input);
  } catch (err) {
    return { input, error: err.message };
  }

  try {
    const { res, finalUrl, redirects } = await fetchFollowing(url.href);
    const contentType = res.headers.get("content-type") || "";
    const isHtml = /text\/html|application\/xhtml/i.test(contentType);
    const html = isHtml ? await readHead(res) : "";
    if (!isHtml) res.body?.cancel().catch(() => {});

    const xRobotsTag = res.headers.get("x-robots-tag");
    const xRobots = parseXRobotsTag(xRobotsTag);
    const metaRobots = isHtml ? extractRobotsMeta(html) : [];
    const canonical =
      (isHtml && extractCanonical(html, finalUrl)) || extractCanonicalHeader(res.headers.get("link"), finalUrl);

    // robots.txt must allow both the link you pasted and the page it ends on.
    const robotsTargets = [...new Set([url.href, finalUrl])];
    const robotsByOrigin = new Map();
    for (const target of robotsTargets) {
      const origin = new URL(target).origin;
      if (!robotsByOrigin.has(origin)) robotsByOrigin.set(origin, await fetchRobots(origin));
    }

    const warnings = [];
    if (redirects.length) {
      warnings.push(`Redirects to ${finalUrl}. Only the final URL can be indexed.`);
    }
    if (canonical && !sameUrl(canonical, finalUrl)) {
      warnings.push(`Canonical points to another URL (${canonical}). Search engines usually index that one instead.`);
    }

    const engines = ENGINES.map((engine) => {
      const issues = [];
      if (res.status !== 200) issues.push(`Page returns HTTP ${res.status} (needs 200)`);
      if (xRobots.some((d) => (d.ua === null || d.ua === engine.ua) && hasNoindex(d.directive))) {
        issues.push("X-Robots-Tag header says noindex");
      }
      const meta = metaRobots.find((m) => (m.name === "robots" || m.name === engine.ua) && hasNoindex(m.content));
      if (meta) issues.push(`<meta name="${meta.name}" content="${meta.content}"> blocks indexing`);

      for (const target of robotsTargets) {
        const robots = robotsByOrigin.get(new URL(target).origin);
        if (robots.error) {
          if (!issues.includes(robots.error)) issues.push(robots.error);
          continue;
        }
        const t = new URL(target);
        const verdict = isAllowed(robots.groups, engine.ua, t.pathname + t.search);
        if (!verdict.allowed) {
          const which = target === finalUrl ? "" : ` for ${target}`;
          issues.push(`robots.txt blocks ${engine.name}${which} (${verdict.rule})`);
        }
      }
      return { name: engine.name, indexable: issues.length === 0, issues };
    });

    return {
      input,
      url: url.href,
      finalUrl,
      status: res.status,
      redirects,
      contentType: contentType || null,
      title: isHtml ? extractTitle(html) : null,
      description: isHtml ? extractDescription(html) : null,
      xRobotsTag,
      metaRobots,
      canonical,
      robotsTxt: [...robotsByOrigin].map(([origin, r]) => ({ origin, status: r.status, error: r.error || null })),
      engines,
      warnings,
      checkLinks: searchLinks(finalUrl),
    };
  } catch (err) {
    return { input, url: url.href, error: `Could not load the page: ${describeError(err)}` };
  }
}

