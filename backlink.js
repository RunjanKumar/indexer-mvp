// Command-line version of the Index Checker.
// Usage: node backlink.js <URL>   (or: npm run check -- <URL>)

import { checkUrl } from "./lib/preflight.js";

const targetUrl = process.argv[2];

if (!targetUrl) {
  console.error("Usage: node backlink.js <URL>");
  process.exit(1);
}

const result = await checkUrl(targetUrl);
console.log(JSON.stringify(result, null, 2));
if (result.error) process.exitCode = 1;
