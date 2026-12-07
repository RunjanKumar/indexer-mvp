// GET /api/bridges  ->  lists created bridge pages for the UI
import { listBridges, resolveSiteUrl } from "../../lib/bridge.js";
import { handle, json } from "../../lib/http.js";

export const onRequestGet = handle(async ({ request, env }) => {
  const siteUrl = resolveSiteUrl(request.url, env);
  const items = await listBridges(env);
  return json({
    bridges: items.map((item) => ({
      ...item,
      bridgeUrl: `${siteUrl}/guides/${item.slug}`,
    })),
  });
});
