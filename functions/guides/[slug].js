import { getBridge, renderBridgeHtml, resolveSiteUrl } from "../../lib/bridge.js";

export async function onRequestGet({ request, env, params }) {
  const slug = String(params?.slug || "").replace(/\.html$/i, "");
  const item = await getBridge(env, slug);
  if (!item) {
    return new Response("Bridge page not found", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const siteUrl = resolveSiteUrl(request.url, env);
  return new Response(renderBridgeHtml(item, siteUrl), {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
