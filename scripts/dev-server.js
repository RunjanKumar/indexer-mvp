// Local dev server that runs the Cloudflare Pages site in plain Node:
// static files from web/, and functions/**/*.js as API routes (same code that runs on Cloudflare).
// Use this when `wrangler pages dev` cannot start, e.g. when Windows Smart App Control
// blocks workerd.exe. Secrets come from .dev.vars, like wrangler.
//
// Run: npm run dev  ->  http://localhost:8788

import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = path.join(ROOT, "web");
const FUNCTIONS = path.join(ROOT, "functions");
const START_PORT = Number(process.env.PORT) || 8788;
const MAX_PORT_TRIES = 10;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".xml": "application/xml",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function loadDevVars() {
  const env = {};
  const file = path.join(ROOT, ".dev.vars");
  if (!existsSync(file)) return env;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return env;
}

const env = loadDevVars();

// /api/check -> functions/api/check.js, calling onRequestPost / onRequestGet / onRequest
async function runFunction(pathname, request) {
  const file = path.join(FUNCTIONS, ...pathname.split("/").filter(Boolean)) + ".js";
  if (!file.startsWith(FUNCTIONS + path.sep) || !existsSync(file)) return null;
  const mod = await import(pathToFileURL(file).href);
  const method = request.method.charAt(0) + request.method.slice(1).toLowerCase();
  const handler = mod[`onRequest${method}`] || mod.onRequest;
  if (!handler) return new Response("Method not allowed", { status: 405 });
  return handler({ request, env, params: {} });
}

async function serveStatic(pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.join(WEB, rel);
  if (!file.startsWith(WEB + path.sep)) return new Response("Not found", { status: 404 });
  try {
    const body = await readFile(file);
    return new Response(body, { headers: { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const request = new Request(url, {
        method: req.method,
        headers: { "Content-Type": req.headers["content-type"] || "" },
        body: hasBody ? Buffer.concat(chunks) : undefined,
      });

      const response = (await runFunction(url.pathname, request)) ?? (await serveStatic(url.pathname));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("Server error");
    }
  });

// If the port is busy (for example an old dev server is still running), try the next one.
let port = START_PORT;
server.on("error", (err) => {
  if (err.code === "EADDRINUSE" && port < START_PORT + MAX_PORT_TRIES - 1) {
    console.warn(`Port ${port} is already in use, trying ${port + 1}...`);
    port += 1;
    server.listen(port);
    return;
  }
  if (err.code === "EADDRINUSE") {
    console.error(`Ports ${START_PORT}-${port} are all in use. Close the other server, or run with another port: set PORT=9000 && npm run dev`);
  } else {
    console.error(err);
  }
  process.exit(1);
});
server.on("listening", () => {
  console.log(`Index Checker dev server: http://localhost:${port}`);
  if (!env.INDEXNOW_KEY_SECRET) console.warn("Warning: INDEXNOW_KEY_SECRET missing in .dev.vars (domain features will fail)");
});
server.listen(port);
