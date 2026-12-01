// SkipUpdate on any Linux server (or a Mac or Windows): the same server code as on Cloudflare (src/index.ts), run by
// Node.js 22.18 or newer, with no packages to install. Everything it keeps goes in one folder (DATA_DIR):
//   skipupdate.db   the database (SQLite, through Node's built-in node:sqlite)
//   files/          the images
//   secret          the sign-in secret, made on the first start (unless SECRET is set)
// Settings, all optional: PORT (8788), HOST (0.0.0.0), DATA_DIR (./data next to this folder; /data in Docker),
// SECRET, and TRUST_PROXY=1 behind a reverse proxy (Caddy, nginx, Cloudflare): then the visitor's address, https and
// country come from the proxy's X-Forwarded-For, X-Forwarded-Proto, X-Forwarded-Host and CF-IPCountry headers.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { Assets } from "./assets.mjs";
import { Database } from "./d1.mjs";
import { Folder } from "./files.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const backend = resolve(here, "..");
const MAX_BODY = 50 * 1024 * 1024;

// The server code imports the Shop sample's pictures and a JSON file the way Cloudflare's bundler does (no import
// attributes): this teaches Node the same.
registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".png")) {
      const base64 = readFileSync(fileURLToPath(url)).toString("base64");
      const source = `const b = Buffer.from(${JSON.stringify(base64)}, "base64"); export default b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);`;
      return { format: "module", source, shortCircuit: true };
    }
    if (url.startsWith("file:") && url.endsWith(".json") && !context.importAttributes?.type) {
      return { format: "module", source: `export default ${readFileSync(fileURLToPath(url), "utf8")};`, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const settings = process.env;
const port = Number(settings.PORT) || 8788;
const host = settings.HOST || "0.0.0.0";
const trustProxy = settings.TRUST_PROXY === "1" || settings.TRUST_PROXY === "true";
const dataDir = resolve(settings.DATA_DIR || join(backend, "data"));
mkdirSync(dataDir, { recursive: true });

function secret() {
  if (settings.SECRET) return settings.SECRET;
  const file = join(dataDir, "secret");
  if (!existsSync(file)) writeFileSync(file, randomBytes(48).toString("base64"), { mode: 0o600 });
  return readFileSync(file, "utf8").trim();
}

const db = new Database(join(dataDir, "skipupdate.db"));
const applied = db.migrate(join(backend, "migrations"));
if (applied.length) console.log(`Database: applied ${applied.join(", ")}`);

const env = {
  DB: db,
  FILES: new Folder(join(dataDir, "files")),
  ASSETS: new Assets(join(backend, "..", "panel")),
  SECRET: secret(),
  ...(settings.DEMO ? { DEMO: settings.DEMO, MAX_DEMOS: settings.MAX_DEMOS, DEMO_DB_MB: settings.DEMO_DB_MB } : {}),
  ...(settings.TURNSTILE_SECRET ? { TURNSTILE_SITE_KEY: settings.TURNSTILE_SITE_KEY, TURNSTILE_SECRET: settings.TURNSTILE_SECRET } : {}),
};
const worker = (await import("../src/index.ts")).default;
const context = { waitUntil: (promise) => promise.catch((error) => console.error(error)), passThroughOnException() {} };

/** The first address in X-Forwarded-For (the visitor, as the nearest proxy saw it). */
const forwarded = (value) => (Array.isArray(value) ? value[0] : value)?.split(",")[0]?.trim() || undefined;

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function handle(req, res) {
  const proto = trustProxy && forwarded(req.headers["x-forwarded-proto"]) === "https" ? "https" : "http";
  const hostHeader = (trustProxy && forwarded(req.headers["x-forwarded-host"])) || req.headers.host || `localhost:${port}`;
  const url = new URL(req.url ?? "/", `${proto}://${hostHeader}`);

  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  // Only this server says who's asking: a visitor can't send these themselves.
  const country = trustProxy ? forwarded(req.headers["cf-ipcountry"]) : undefined;
  headers.delete("cf-connecting-ip");
  headers.delete("cf-ipcountry");
  headers.set("CF-Connecting-IP", (trustProxy && forwarded(req.headers["x-forwarded-for"])) || req.socket.remoteAddress || "local");

  let body;
  if (req.method !== "GET" && req.method !== "HEAD") {
    if (Number(req.headers["content-length"]) > MAX_BODY || (body = await readBody(req)) === null) {
      res.writeHead(413, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "That's too big for this server (50 MB at most)." }));
      return;
    }
  }
  const request = new Request(url, { method: req.method, headers, body });
  if (country) Object.defineProperty(request, "cf", { value: { country } });

  let response;
  try {
    response = await worker.fetch(request, env, context);
  } catch (error) {
    console.error(error);
    response = Response.json({ error: "Something went wrong on the server. Try again." }, { status: 500 });
  }
  const out = {};
  for (const [name, value] of response.headers) if (name !== "set-cookie") out[name] = value;
  const cookies = response.headers.getSetCookie();
  if (cookies.length) out["set-cookie"] = cookies;
  res.writeHead(response.status, out);
  if (!response.body || req.method === "HEAD") res.end();
  else Readable.fromWeb(response.body).on("error", () => res.destroy()).pipe(res);
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    console.error(error);
    if (!res.headersSent) res.writeHead(500).end();
    else res.destroy();
  });
});
server.listen(port, host, () => {
  console.log(`SkipUpdate is running at http://${host === "0.0.0.0" ? "localhost" : host}:${port} (data in ${dataDir})`);
});

// The demo server's hourly job (src/index.ts scheduled): only when this runs as a demo.
if (settings.DEMO) setInterval(() => worker.scheduled({ cron: "17 * * * *", scheduledTime: Date.now() }, env, context), 3_600_000);

function stop() {
  server.close(() => {
    db.db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
