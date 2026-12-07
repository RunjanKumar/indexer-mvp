import { listBridges, renderSitemapXml, resolveSiteUrl } from "../lib/bridge.js";

export async function onRequestGet({ request, env }) {
  const siteUrl = resolveSiteUrl(request.url, env);
  const items = await listBridges(env);
  return new Response(renderSitemapXml(items, siteUrl), {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
