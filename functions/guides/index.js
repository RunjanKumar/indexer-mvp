import { listBridges, renderArchiveHtml, resolveSiteUrl } from "../../lib/bridge.js";

export async function onRequestGet({ request, env }) {
  const siteUrl = resolveSiteUrl(request.url, env);
  const items = await listBridges(env);
  return new Response(renderArchiveHtml(items, siteUrl), {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
