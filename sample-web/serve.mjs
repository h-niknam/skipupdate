#!/usr/bin/env node
// A tiny static server for the web sample (no dependencies). It serves the whole skip_update folder,
// so /sample-web/ and /sdk-web/dist/ load from the same origin.
//
//   node sample-web/serve.mjs [--port 5175]
//
// Build the SDK first (cd sdk-web && npm run build). Listens on 127.0.0.1 only.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const portIndex = process.argv.indexOf("--port");
const port = Number(portIndex >= 0 ? process.argv[portIndex + 1] : process.env.PORT) || 5175;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".ts": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const statOrNull = (path) => stat(path).then((info) => info, () => null);

createServer(async (req, res) => {
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", ...headers });
    res.end(body);
  };
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/") return send(302, "", { Location: `/sample-web/${url.search}` });
    const path = resolve(root, `.${decodeURIComponent(url.pathname)}`);
    if (path !== root && !path.startsWith(root + sep)) return send(403, "Forbidden");
    let file = path;
    let info = await statOrNull(file);
    if (info?.isDirectory()) {
      // Relative URLs in index.html need the trailing slash.
      if (!url.pathname.endsWith("/")) return send(301, "", { Location: `${url.pathname}/${url.search}` });
      file = join(file, "index.html");
      info = await statOrNull(file);
    }
    if (!info?.isFile()) return send(404, "Not found");
    // no-cache: a rebuilt SDK shows up on the next reload.
    send(200, await readFile(file), { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache" });
  } catch {
    send(400, "Bad request");
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`SkipUpdate web sample: http://localhost:${port}/sample-web/`);
  console.log(`With the mock server (node spec/mock-server.mjs --port 8793):`);
  console.log(`  http://localhost:${port}/sample-web/?key=http://su_test_abcdefgh12345678@localhost:8793`);
});
