// The endpoints apps call (SPEC.md section 3). Public: a token only reads.
import { buildPayload } from "./resolve.ts";
import { overRequestLimit } from "./demo.ts";
import { getImage } from "./files.ts";
import { sha256Hex } from "./http.ts";
import { ASSET_ID } from "./validate.ts";
import { PLATFORMS, type Environment, type Platform, type Snapshot } from "./types.ts";

export type Env = {
  DB: D1Database;
  /** Image files (R2). The demo server has none: it only has the Shop sample's images, built in (files.ts). */
  FILES?: R2Bucket;
  ASSETS: Fetcher;
  SECRET?: string;
  /** "1" on the demo server only (SPEC.md section 13): sign-up, small limits, everything deleted after a week. */
  DEMO?: string;
  /** Demo server: Cloudflare Turnstile, the bot check on sign-up. Without them sign-up skips the check (local runs). */
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;
  /** Demo server: how many demos can be open at once (default 500). */
  MAX_DEMOS?: string;
  /** The database's largest size in MB, for the demo's room rule: 500 on the free plan (the default), 10000 on Workers Paid. */
  DEMO_DB_MB?: string;
  /** Demo server: a Cloudflare Web Analytics token. Then the landing page and the panel count visits (no cookies). */
  WEB_ANALYTICS_TOKEN?: string;
  /** Demo server: a request limit per app key (wrangler.toml, [[env.demo.ratelimits]]). */
  KEY_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, If-None-Match, X-SU-SDK",
  "Access-Control-Expose-Headers": "ETag",
  "Access-Control-Max-Age": "86400",
};

function reply(status: number, body: string | null, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { ...CORS, ...headers } });
}

function problem(status: number, message: string): Response {
  return reply(status, JSON.stringify({ error: message }), { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
}

// Releases never change, so a parsed snapshot can be reused for as long as this isolate lives.
const snapshots = new Map<string, Snapshot>();

export async function clientEndpoint(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method === "OPTIONS") return reply(204, null);
  if (request.method !== "GET") return problem(405, "Use GET.");
  if (url.pathname === "/v1/config") return config(request, env, url);
  const asset = url.pathname.match(/^\/v1\/assets\/([^/]+)$/);
  if (asset) {
    // Images have no key: on the demo server, the limit counts per IP address instead.
    if (await overRequestLimit(env, `image:${request.headers.get("CF-Connecting-IP") ?? "local"}`)) return problem(429, "Too many requests. Wait a minute.");
    return assetFile(env, asset[1]);
  }
  return problem(404, "Not found.");
}

async function config(request: Request, env: Env, url: URL): Promise<Response> {
  const token = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!/^su_(test|live)_[a-z0-9]{10,64}$/.test(token)) return problem(401, "Missing or malformed token.");
  // The demo server allows a few requests a minute per key: plenty to test with, too few for a real app's users.
  if (await overRequestLimit(env, token)) return problem(429, "Too many requests for this key. The demo allows 60 a minute.");
  const platform = url.searchParams.get("platform") as Platform;
  if (!PLATFORMS.includes(platform)) return problem(400, "platform must be ios, android or web.");
  const version = url.searchParams.get("version") || "0.0.0";
  const build = url.searchParams.get("build") || "0";
  if (!/^[0-9A-Za-z.+-]{1,40}$/.test(version) || !/^[0-9A-Za-z.+-]{1,40}$/.test(build)) return problem(400, "Bad version or build.");
  const forCli = url.searchParams.get("meta") === "1";
  // The CLI builds the defaults every user gets, so country and rollout rules never apply to it.
  // A malformed id or country is ignored rather than refused, so an app never stops getting updates over it.
  const rawId = (url.searchParams.get("id") ?? "").trim();
  const id = !forCli && /^[0-9A-Za-z-]{8,64}$/.test(rawId) ? rawId : null;
  const country = forCli ? null : requestCountry(request, url);

  const environment = await env.DB.prepare(
    `SELECT e.app_id, e.name, e.release_id, e.published_at, r.number
       FROM environments e LEFT JOIN releases r ON r.id = e.release_id WHERE e.token = ?`,
  ).bind(token).first<{ app_id: string; name: Environment; release_id: string | null; published_at: number | null; number: number | null }>();
  if (!environment) return problem(401, "Unknown token.");
  if (!environment.release_id || environment.number == null) return problem(404, "Nothing is published to this environment yet.");

  let snapshot = snapshots.get(environment.release_id);
  if (!snapshot) {
    const row = await env.DB.prepare("SELECT snapshot FROM releases WHERE id = ?").bind(environment.release_id).first<{ snapshot: string }>();
    if (!row) return problem(404, "Nothing is published to this environment yet.");
    snapshot = JSON.parse(row.snapshot) as Snapshot;
    if (snapshots.size > 200) snapshots.clear();
    snapshots.set(environment.release_id, snapshot);
  }

  let meta: Map<string, { description: string; tags: string[] }> | undefined;
  if (forCli) {
    const rows = await env.DB.prepare("SELECT name, description, tags FROM keys WHERE app_id = ?").bind(environment.app_id).all<{ name: string; description: string; tags: string }>();
    meta = new Map(rows.results.map((r) => [r.name, { description: r.description, tags: JSON.parse(r.tags) }]));
  }

  const payload = buildPayload(snapshot, { platform, version, build, country, id }, {
    environment: environment.name,
    release: environment.number,
    publishedAt: environment.published_at ?? Date.now(),
    meta,
  });
  const body = JSON.stringify(payload);
  const etag = `"${(await sha256Hex(body)).slice(0, 32)}"`;
  const headers = { ETag: etag, "Cache-Control": "no-cache" };
  if (request.headers.get("If-None-Match") === etag) return reply(304, null, headers);
  return reply(200, body, { ...headers, "Content-Type": "application/json; charset=utf-8" });
}

/** The `country` parameter when the app sends one (empty or malformed = unknown), else Cloudflare's guess from the IP. */
function requestCountry(request: Request, url: URL): string | null {
  const param = url.searchParams.get("country");
  if (param !== null) {
    const code = param.trim().toUpperCase();
    return /^[A-Z]{2}$/.test(code) ? code : null;
  }
  const fromIp = (request as Request & { cf?: { country?: unknown } }).cf?.country;
  // XX: unknown, T1: Tor.
  return typeof fromIp === "string" && /^[A-Z]{2}$/.test(fromIp) && fromIp !== "XX" && fromIp !== "T1" ? fromIp : null;
}

async function assetFile(env: Env, id: string): Promise<Response> {
  if (!ASSET_ID.test(id)) return problem(404, "No such image.");
  const file = await getImage(env, id);
  if (!file) return problem(404, "No such image.");
  return new Response(file.body, {
    headers: {
      ...CORS,
      "Content-Type": file.contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
