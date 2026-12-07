import { listBridges, renderRssXml, resolveSiteUrl } from "../lib/bridge.js";

export async function onRequestGet({ request, env }) {
  const siteUrl = resolveSiteUrl(request.url, env);
  const items = await listBridges(env);
  return new Response(renderRssXml(items, siteUrl), {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
