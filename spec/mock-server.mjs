#!/usr/bin/env node
// A stand-in for the SkipUpdate backend, for building and testing SDKs (no dependencies).
//
//   node spec/mock-server.mjs [--port 8790] [--fixture payload-v1]
//
// App endpoints (as in SPEC.md section 3):
//   GET  /v1/config?platform=&version=&build=   serves spec/fixtures/<fixture>.json with an ETag (304 when unchanged)
//   GET  /v1/assets/<id>                         serves spec/fixtures/assets/<id>
//
// Test controls:
//   POST /__fixture?name=payload-v2   serve another fixture from now on
//   POST /__fail?status=500&count=2   answer the next <count> config requests with <status>
//   GET  /__requests                  every request so far (method, path, query, headers, status)
//   POST /__reset                     back to the start fixture, clear the log and failures
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const port = Number(option("port", "8790"));
const startFixture = option("fixture", "payload-v1");

let fixture = startFixture;
let failures = { status: 0, count: 0 };
let requests = [];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, If-None-Match, X-SU-SDK",
  "Access-Control-Expose-Headers": "ETag",
};

function send(res, status, body = "", headers = {}) {
  res.writeHead(status, { ...cors, ...headers });
  res.end(body);
}

function fixtureBody(name, meta) {
  const metaFile = join(here, "fixtures", `${name}-meta.json`);
  const file = meta && existsSync(metaFile) ? metaFile : join(here, "fixtures", `${name}.json`);
  // Compact JSON, like the real backend.
  return JSON.stringify(JSON.parse(readFileSync(file, "utf8")));
}

createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host ?? "localhost"}`);
  const entry = {
    at: new Date().toISOString(),
    method: req.method,
    path: url.pathname,
    query: Object.fromEntries(url.searchParams),
    headers: {
      authorization: req.headers.authorization ?? null,
      "if-none-match": req.headers["if-none-match"] ?? null,
      "x-su-sdk": req.headers["x-su-sdk"] ?? null,
    },
  };
  const finish = (status, body, headers) => {
    entry.status = status;
    if (!url.pathname.startsWith("/__")) requests.push(entry);
    send(res, status, body, headers);
  };

  if (req.method === "OPTIONS") return finish(204, "", { "Access-Control-Max-Age": "86400" });

  if (url.pathname === "/__fixture" && req.method === "POST") {
    const name = url.searchParams.get("name") ?? "";
    if (!existsSync(join(here, "fixtures", `${name}.json`))) return finish(404, `No fixture ${name}`);
    fixture = name;
    return finish(200, `Serving ${name}`);
  }
  if (url.pathname === "/__fail" && req.method === "POST") {
    failures = { status: Number(url.searchParams.get("status") ?? 500), count: Number(url.searchParams.get("count") ?? 1) };
    return finish(200, `Next ${failures.count} config request(s) get ${failures.status}`);
  }
  if (url.pathname === "/__requests") return finish(200, JSON.stringify(requests, null, 2), { "Content-Type": "application/json" });
  if (url.pathname === "/__reset" && req.method === "POST") {
    fixture = startFixture;
    failures = { status: 0, count: 0 };
    requests = [];
    return finish(200, "Reset");
  }

  if (url.pathname === "/v1/config" && req.method === "GET") {
    const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    if (!/^su_(test|live)_[a-z0-9]{8,}$/.test(token)) return finish(401, JSON.stringify({ error: "Bad token" }), { "Content-Type": "application/json" });
    const platform = url.searchParams.get("platform");
    if (!["ios", "android", "web"].includes(platform ?? "")) return finish(400, JSON.stringify({ error: "Bad platform" }), { "Content-Type": "application/json" });
    if (failures.count > 0) {
      failures.count -= 1;
      return finish(failures.status, JSON.stringify({ error: "Simulated failure" }), { "Content-Type": "application/json" });
    }
    const body = fixtureBody(fixture, url.searchParams.get("meta") === "1");
    const etag = `"${createHash("sha256").update(body).digest("hex").slice(0, 32)}"`;
    if (req.headers["if-none-match"] === etag) return finish(304, "", { ETag: etag });
    return finish(200, body, { "Content-Type": "application/json; charset=utf-8", ETag: etag, "Cache-Control": "no-cache" });
  }

  const asset = url.pathname.match(/^\/v1\/assets\/([a-f0-9]{64}\.(png|jpg|webp))$/);
  if (asset && req.method === "GET") {
    const file = join(here, "fixtures", "assets", asset[1]);
    if (!existsSync(file)) return finish(404, "No such asset");
    const type = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" }[asset[2]];
    return finish(200, readFileSync(file), { "Content-Type": type, "Cache-Control": "public, max-age=31536000, immutable" });
  }

  finish(404, "Not found");
}).listen(port, () => console.log(`SkipUpdate mock server on http://localhost:${port} (fixture ${fixture})`));
