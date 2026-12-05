// POST /api/check  { url }  ->  indexability report for one link
import { checkUrl } from "../../lib/preflight.js";
import { handle, json, readJson, HttpError } from "../../lib/http.js";

export const onRequestPost = handle(async ({ request }) => {
  const { url } = await readJson(request);
  if (typeof url !== "string" || !url.trim()) throw new HttpError(400, "Send one link as { url }.");
  return json(await checkUrl(url));
});
