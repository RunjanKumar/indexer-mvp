// Local dev server that runs the Cloudflare Pages site in plain Node:
// static files from web/, and functions/**/*.js as API/dynamic routes (same code that runs on Cloudflare).
// Bridge pages persist locally in .wrangler/dev-bridges.json via a KV-compatible shim on env.BRIDGES.
//
// Run: npm run dev  ->  http://localhost:8788

import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = path.join(ROOT, "web");
const FUNCTIONS = path.join(ROOT, "functions");
const BRIDGE_FILE = path.join(ROOT, ".wrangler", "dev-bridges.json");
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

function createLocalKv(filePath) {
  function readAll() {
    if (!existsSync(filePath)) return {};
    try {
      return JSON.parse(readFileSync(filePath, "utf8"));
    } catch {
      return {};
    }
  }
  function writeAll(data) {
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
  }
  return {
    async get(key) {
      const all = readAll();
      return Object.prototype.hasOwnProperty.call(all, key) ? all[key] : null;
    },
    async put(key, value) {
      const all = readAll();
      all[key] = String(value);
      writeAll(all);
    },
    async list({ prefix = "" } = {}) {
      const all = readAll();
      return {
        keys: Object.keys(all)
          .filter((k) => k.startsWith(prefix))
          .map((name) => ({ name })),
      };
    },
  };
}

const env = {
  ...loadDevVars(),
  BRIDGES: createLocalKv(BRIDGE_FILE),
};

function matchFunction(pathname) {
  const segments = pathname.split("/").filter(Boolean);
  if (!segments.length) return null;

  // 1. Exact file match: /api/check -> functions/api/check.js
  const exact = path.join(FUNCTIONS, ...segments) + ".js";
  if (exact.startsWith(FUNCTIONS + path.sep) && existsSync(exact)) {
    return { file: exact, params: {} };
  }

  // 2. Folder index match: /guides -> functions/guides/index.js
  const indexFile = path.join(FUNCTIONS, ...segments, "index.js");
  if (indexFile.startsWith(FUNCTIONS + path.sep) && existsSync(indexFile)) {
    return { file: indexFile, params: {} };
  }

  // 3. Dynamic single-segment match: /guides/my-slug -> functions/guides/[slug].js
  if (segments.length >= 2) {
    const parentDir = path.join(FUNCTIONS, ...segments.slice(0, -1));
    if (parentDir.startsWith(FUNCTIONS + path.sep) && existsSync(parentDir)) {
      const match = readdirSync(parentDir).find((name) => /^\[[^\]]+\]\.js$/.test(name));
      if (match) {
        const paramName = match.slice(1, -4);
        return {
          file: path.join(parentDir, match),
          params: { [paramName]: decodeURIComponent(segments[segments.length - 1]) },
        };
      }
    }
  }

  return null;
}

async function runFunction(pathname, request) {
  const matched = matchFunction(pathname);
  if (!matched) return null;
  const mod = await import(pathToFileURL(matched.file).href);
  const method = request.method.charAt(0) + request.method.slice(1).toLowerCase();
  const handler = mod[`onRequest${method}`] || mod.onRequest;
  if (!handler) return new Response("Method not allowed", { status: 405 });
  return handler({ request, env, params: matched.params });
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
});
server.listen(port);
