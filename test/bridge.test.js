import test from "node:test";
import assert from "node:assert/strict";
import {
  clearMemoryBridges,
  getBridge,
  listBridges,
  makeSlug,
  renderArchiveHtml,
  renderBridgeHtml,
  renderRssXml,
  renderSitemapXml,
  saveBridge,
} from "../lib/bridge.js";
import { onRequestGet as getBridgesApi } from "../functions/api/bridges.js";
import { onRequestGet as getArchive } from "../functions/guides/index.js";
import { onRequestGet as getGuide } from "../functions/guides/[slug].js";
import { onRequestGet as getSitemap } from "../functions/sitemap.xml.js";
import { onRequestGet as getRss } from "../functions/rss.xml.js";

test("makeSlug is deterministic for the same URL and URL-safe", async () => {
  const a = await makeSlug("https://example.com/some/page", "My Test <Guide> & Notes!");
  const b = await makeSlug("https://example.com/some/page", "My Test <Guide> & Notes!");
  assert.equal(a, b);
  assert.match(a, /^my-test-guide-notes-[a-f0-9]{8}$/);
});

test("saveBridge, getBridge, and listBridges persist and update cleanly", async () => {
  clearMemoryBridges();
  const saved = await saveBridge({}, {
    targetUrl: "example.com/docs/guide.pdf",
    title: "Reference PDF",
    description: "Guide summary",
  });
  assert.equal(saved.targetUrl, "https://example.com/docs/guide.pdf");
  assert.equal(saved.host, "example.com");

  const fetched = await getBridge({}, saved.slug);
  assert.deepEqual(fetched, saved);

  const all = await listBridges({});
  assert.equal(all.length, 1);
  assert.equal(all[0].slug, saved.slug);
});

test("saveBridge rejects localhost and private URLs", async () => {
  await assert.rejects(
    () => saveBridge({}, { targetUrl: "http://127.0.0.1/secret" }),
    /Private network/
  );
});

test("renderers escape HTML and XML special characters", async () => {
  clearMemoryBridges();
  const item = await saveBridge({}, {
    targetUrl: "https://example.com/a?x=1&y=2",
    title: 'Tom & Jerry <script>alert("xss")</script>',
    description: 'Desc with "quotes" & <tags>',
  });

  const html = renderBridgeHtml(item, "https://my-checker.pages.dev");
  assert.ok(!html.includes("<script>alert"));
  assert.ok(html.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"));
  assert.ok(html.includes('<link rel="canonical" href="https://my-checker.pages.dev/guides/'));

  const archive = renderArchiveHtml([item], "https://my-checker.pages.dev");
  assert.ok(!archive.includes("<script>alert"));

  const sitemap = renderSitemapXml([item], "https://my-checker.pages.dev");
  assert.ok(sitemap.includes(`<loc>https://my-checker.pages.dev/guides/${item.slug}</loc>`));

  const rss = renderRssXml([item], "https://my-checker.pages.dev");
  assert.ok(rss.includes("&lt;script&gt;"));
});

test("bridge Pages Functions serve list, HTML guide, archive, sitemap, and RSS", async () => {
  clearMemoryBridges();
  const saved = await saveBridge({}, {
    targetUrl: "https://example.com/demo-doc",
    title: "Client Demo Document",
    description: "Demo description",
  });

  const base = "https://my-checker.pages.dev";
  const listRes = await getBridgesApi({ request: new Request(`${base}/api/bridges`), env: {} });
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.bridges.length, 1);
  assert.equal(listJson.bridges[0].bridgeUrl, `${base}/guides/${saved.slug}`);

  const guideRes = await getGuide({
    request: new Request(`${base}/guides/${saved.slug}`),
    env: {},
    params: { slug: saved.slug },
  });
  assert.equal(guideRes.status, 200);
  assert.ok((await guideRes.text()).includes("https://example.com/demo-doc"));

  const missingRes = await getGuide({
    request: new Request(`${base}/guides/does-not-exist`),
    env: {},
    params: { slug: "does-not-exist" },
  });
  assert.equal(missingRes.status, 404);

  const archiveRes = await getArchive({ request: new Request(`${base}/guides`), env: {} });
  assert.equal(archiveRes.status, 200);
  assert.ok((await archiveRes.text()).includes(saved.slug));

  const sitemapRes = await getSitemap({ request: new Request(`${base}/sitemap.xml`), env: {} });
  assert.equal(sitemapRes.status, 200);
  assert.ok((await sitemapRes.text()).includes(saved.slug));

  const rssRes = await getRss({ request: new Request(`${base}/rss.xml`), env: {} });
  assert.equal(rssRes.status, 200);
  assert.ok((await rssRes.text()).includes(saved.slug));
});
