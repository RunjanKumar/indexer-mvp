// Sends URLs to IndexNow, which shares them with Bing, Yandex, Seznam, Naver and Yep.
// Google does not use IndexNow.
// Protocol: https://www.indexnow.org/documentation
//
// Submitting to any one participating engine is enough: it shares the URLs with the others.
// The shared endpoint sometimes answers 429 for requests from Cloudflare's shared IPs, so if
// an endpoint is busy (429) or unreachable we try the next one, once each.

export const INDEXNOW_ENDPOINTS = [
  { name: "IndexNow", url: "https://api.indexnow.org/indexnow" },
  { name: "Bing", url: "https://www.bing.com/indexnow" },
  { name: "Yandex", url: "https://yandex.com/indexnow" },
];
export const INDEXNOW_ENDPOINT = INDEXNOW_ENDPOINTS[0].url;
const TIMEOUT_MS = 15_000;

const MESSAGES = {
  200: "Submitted. Bing, Yandex and the other IndexNow engines have been notified.",
  202: "Accepted. IndexNow is still checking the key file; the URLs will be processed once it is confirmed.",
  400: "IndexNow rejected the request as invalid.",
  403: "IndexNow says the key is not valid (key file missing or wrong).",
  422: "IndexNow says the URLs do not belong to this domain, or the key does not match.",
  429: "Too many requests. Wait a while before submitting again.",
};

export async function submitToIndexNow({ host, key, keyLocation, urls }) {
  const body = JSON.stringify({ host, key, keyLocation, urlList: urls });
  const attempts = [];

  for (const endpoint of INDEXNOW_ENDPOINTS) {
    let res;
    try {
      res = await fetch(endpoint.url, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      attempts.push({ endpoint: endpoint.name, status: null, error: err?.message || String(err) });
      continue;
    }
    res.body?.cancel().catch(() => {});
    attempts.push({ endpoint: endpoint.name, status: res.status });
    if (res.status === 429) continue;

    return {
      ok: res.status === 200 || res.status === 202,
      status: res.status,
      endpoint: endpoint.name,
      message: MESSAGES[res.status] || `IndexNow returned HTTP ${res.status}.`,
      attempts,
    };
  }

  const last = attempts[attempts.length - 1];
  const allBusy = attempts.every((a) => a.status === 429);
  return {
    ok: false,
    status: last?.status ?? null,
    endpoint: last?.endpoint ?? null,
    message: allBusy
      ? MESSAGES[429]
      : `Could not reach IndexNow (${attempts.map((a) => `${a.endpoint}: ${a.status ?? a.error}`).join(", ")})`,
    attempts,
  };
}
