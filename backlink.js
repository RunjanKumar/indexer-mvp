const targetUrl = process.argv[2];

if (!targetUrl) {
  console.error("Usage: node backlink.js <URL>");
  process.exit(1);
}

function extractMetaRobots(html) {
  const m1 = html.match(/<meta[^>]+name=["']robots["'][^>]+content=["']([^"']+)["']/i);
  const m2 = html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']robots["']/i);
  return (m1?.[1] || m2?.[1] || "none").trim();
}

function extractCanonical(html) {
  const m1 = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i);
  const m2 = html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i);
  return (m1?.[1] || m2?.[1] || "none").trim();
}

function extractTitle(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].replace(/\s+/g, " ").trim() : "none";
}

async function checkUrl(url) {
  try {
    const parsed = new URL(url);

    // Use GET so we can inspect HTML <meta name="robots"> and <link rel="canonical">
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; IndexerPreFlight/1.0)" }
    });

    const contentType = res.headers.get("content-type") || "unknown";
    const xRobots = res.headers.get("x-robots-tag") || "none";
    let metaRobots = "n/a (not HTML)";
    let canonical = "n/a";
    let title = "n/a";

    if (contentType.toLowerCase().includes("text/html")) {
      const html = await res.text();
      metaRobots = extractMetaRobots(html);
      canonical = extractCanonical(html);
      title = extractTitle(html);
    }

    const isNoIndex =
      xRobots.toLowerCase().includes("noindex") ||
      metaRobots.toLowerCase().includes("noindex");

    const robotsRes = await fetch(`${parsed.origin}/robots.txt`);
    let pathBlocked = false;
    if (robotsRes.ok) {
      const robotsText = await robotsRes.text();
      pathBlocked = robotsText.split("\n").some((line) => {
        const clean = line.trim().toLowerCase();
        if (!clean.startsWith("disallow:")) return false;
        const rule = clean.replace("disallow:", "").trim();
        return rule.length > 1 && parsed.pathname.toLowerCase().startsWith(rule);
      });
    }

    console.log({
      url,
      finalUrl: res.url,
      status: res.status,
      contentType,
      title,
      xRobotsTag: xRobots,
      metaRobots,
      canonical,
      blockedByRobotsTxt: pathBlocked,
      indexable: res.status === 200 && !isNoIndex && !pathBlocked,
      googleCheckLink: `https://www.google.com/search?q=site:${encodeURIComponent(url)}`,
      bingCheckLink: `https://www.bing.com/search?q=url:${encodeURIComponent(url)}`
    });
  } catch (err) {
    console.error("Pre-flight failed:", err.message);
  }
}

checkUrl(targetUrl);