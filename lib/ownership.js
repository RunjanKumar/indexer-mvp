// Domain ownership via a key file, the same way IndexNow proves ownership:
// the site owner uploads https://<host>/<key>.txt containing <key>.
// The key is derived from a server secret, so no database is needed:
// the same host always gets the same key, and nobody can guess it without the secret.

import { assertPublicUrl, describeError, readText, USER_AGENT } from "./preflight.js";

const TIMEOUT_MS = 10_000;
const MAX_KEY_FILE_BYTES = 1024;

// "https://Example.com/page" or "example.com" -> "example.com"
export function normalizeHost(input) {
  const trimmed = String(input ?? "").trim();
  if (!trimmed) throw new Error("Enter a domain, for example example.com");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error("Not a valid domain");
  }
  const host = url.hostname.replace(/\.$/, "").toLowerCase();
  if (!host.includes(".") || host.startsWith("[")) throw new Error("Enter a domain name, for example example.com");
  assertPublicUrl(`https://${host}/`);
  return host;
}

export async function keyForHost(host, secret) {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(`indexnow:${host}`));
  return [...new Uint8Array(sig)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

export function keyFileUrl(host, key) {
  return `https://${host}/${key}.txt`;
}

// Fetches the key file and checks its content. Never follows redirects:
// IndexNow needs the file at that exact address.
export async function verifyOwnership(host, secret) {
  const key = await keyForHost(host, secret);
  const fileUrl = keyFileUrl(host, key);
  const base = { host, key, fileUrl, verified: false };

  let res;
  try {
    res = await fetch(fileUrl, {
      redirect: "manual",
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    return { ...base, reason: `Could not load ${fileUrl} (${describeError(err)})` };
  }

  if (res.status >= 300 && res.status < 400) {
    res.body?.cancel().catch(() => {});
    const to = res.headers.get("location");
    return { ...base, reason: `${fileUrl} redirects${to ? ` to ${to}` : ""}. The file must load directly at this address.` };
  }
  if (res.status !== 200) {
    res.body?.cancel().catch(() => {});
    return { ...base, reason: `${fileUrl} returns HTTP ${res.status}. Upload the file to the root of ${host}.` };
  }

  const body = (await readText(res, MAX_KEY_FILE_BYTES)).replace(/^﻿/, "").trim();
  if (body !== key) {
    return { ...base, reason: `${fileUrl} was found but its content is not the key. The file must contain only: ${key}` };
  }
  return { ...base, verified: true, reason: null };
}
