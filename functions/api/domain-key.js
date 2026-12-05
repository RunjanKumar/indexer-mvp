// POST /api/domain-key  { host }  ->  the key file this domain must host
import { normalizeHost, keyForHost, keyFileUrl } from "../../lib/ownership.js";
import { handle, json, readJson, requireSecret, HttpError } from "../../lib/http.js";

export const onRequestPost = handle(async ({ request, env }) => {
  const secret = requireSecret(env);
  const body = await readJson(request);
  let host;
  try {
    host = normalizeHost(body.host);
  } catch (err) {
    throw new HttpError(400, err.message);
  }
  const key = await keyForHost(host, secret);
  return json({ host, key, fileName: `${key}.txt`, fileUrl: keyFileUrl(host, key), content: key });
});
