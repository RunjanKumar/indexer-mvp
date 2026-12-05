const fs = require("fs");
const path = require("path");

const config = JSON.parse(fs.readFileSync(path.join(__dirname, "links.json"), "utf8"));
const siteUrl = config.siteUrl.replace(/\/+$/, "");
const publicDir = path.join(__dirname, "public");
const guidesDir = path.join(publicDir, "guides");

fs.mkdirSync(guidesDir, { recursive: true });

const nowIso = new Date().toISOString();
const nowRfc = new Date().toUTCString();

for (const item of config.links) {
  const pageUrl = `${siteUrl}/guides/${item.slug}.html`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${item.title}</title>
  <meta name="description" content="${item.description}" />
  <meta name="robots" content="index, follow" />
  <link rel="canonical" href="${pageUrl}" />
  <link rel="alternate" type="application/rss+xml" title="Updates" href="${siteUrl}/rss.xml" />
</head>
<body>
  <main>
    <h1>${item.title}</h1>
    <p>${item.description}</p>
    <p>
      Direct Document Link:
      <a href="${item.targetUrl}">${item.title}</a>
    </p>
    <p><a href="/">Back to Archive</a></p>
  </main>
</body>
</html>`;
  fs.writeFileSync(path.join(guidesDir, `${item.slug}.html`), html, "utf8");
}

const listItems = config.links
  .map((item) => `      <li><a href="/guides/${item.slug}.html">${item.title}</a></li>`)
  .join("\n");

const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Public Document Reference Archive</title>
  <meta name="robots" content="index, follow" />
  <link rel="canonical" href="${siteUrl}/" />
</head>
<body>
  <main>
    <h1>Public Document Reference Archive</h1>
    <ul>
${listItems}
    </ul>
  </main>
</body>
</html>`;
fs.writeFileSync(path.join(publicDir, "index.html"), indexHtml, "utf8");

const sitemapEntries = [
  `  <url>\n    <loc>${siteUrl}/</loc>\n    <lastmod>${nowIso}</lastmod>\n  </url>`,
  ...config.links.map(
    (item) =>
      `  <url>\n    <loc>${siteUrl}/guides/${item.slug}.html</loc>\n    <lastmod>${nowIso}</lastmod>\n  </url>`
  )
].join("\n");

fs.writeFileSync(
  path.join(publicDir, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapEntries}\n</urlset>`,
  "utf8"
);

const rssItems = config.links
  .map(
    (item) => `    <item>
      <title>${item.title}</title>
      <link>${siteUrl}/guides/${item.slug}.html</link>
      <description>${item.description}</description>
      <pubDate>${nowRfc}</pubDate>
    </item>`
  )
  .join("\n");

fs.writeFileSync(
  path.join(publicDir, "rss.xml"),
  `<?xml version="1.0" encoding="UTF-8" ?>\n<rss version="2.0">\n  <channel>\n    <title>Public Document Reference Archive</title>\n    <link>${siteUrl}/</link>\n    <description>Latest PDF references</description>\n${rssItems}\n  </channel>\n</rss>`,
  "utf8"
);

console.log(`Built ${config.links.length} bridge page(s) in /public`);