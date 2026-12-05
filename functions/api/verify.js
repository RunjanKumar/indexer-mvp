// POST /api/verify  { host }  ->  { verified, reason, fileUrl }
import { normalizeHost, verifyOwnership } from "../../lib/ownership.js";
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
  const result = await verifyOwnership(host, secret);
  return json({ host, verified: result.verified, reason: result.reason, fileUrl: result.fileUrl });
});
