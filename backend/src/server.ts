// The server API: read-only access for your own backends, with a secret key (su_sk_…). Documented in the panel
// (API docs). Apps don't use this: they use /v1/config with their public client key.
import type { Env } from "./client.ts";
import { overRequestLimit } from "./demo.ts";
import { sha256Hex } from "./http.ts";
import { buildPayload } from "./resolve.ts";
import { loadDraft } from "./snapshot.ts";
import { KEY_TYPES, PLATFORMS, type KeyType, type Platform, type Snapshot, type SnapshotKey } from "./types.ts";

export type Source = "live" | "test" | "draft";
const SOURCES: Source[] = ["live", "test", "draft"];

export class ApiError extends Error {
  status: number;
  type: string;
  constructor(status: number, type: string, message: string) {
    super(message);
    this.status = status;
    this.type = type;
  }
}
const invalid = (message: string): never => { throw new ApiError(400, "invalid_request", message); };
const notFound = (message: string): never => { throw new ApiError(404, "not_found", message); };

/** What a route returns: JSON, or a file (exports). */
export type Result = { status?: number; json: unknown } | { file: { body: Uint8Array | string; contentType: string; filename: string } };

/** Extra routes plugged in from elsewhere (the translations export lives next to the file formats). */
export const extraRoutes: { pattern: RegExp; handler: (context: RouteContext, match: RegExpMatchArray) => Promise<Result> }[] = [];

export type RouteContext = { env: Env; appId: string; url: URL; source: Source };

// ---------- auth ----------

export function newSecretKey(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  return `su_sk_${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => alphabet[b % alphabet.length]).join("")}`;
}

export const keyHint = (key: string) => `${key.slice(6, 10)}…${key.slice(-4)}`;

async function authenticate(request: Request, env: Env): Promise<string> {
  const header = request.headers.get("Authorization") ?? "";
  const key = header.replace(/^Bearer\s+/i, "").trim();
  if (!header) throw new ApiError(401, "authentication_error", "Add your secret key: Authorization: Bearer su_sk_…");
  if (key.startsWith("su_test_") || key.startsWith("su_live_")) {
    throw new ApiError(401, "authentication_error", "That's a client key, made for apps. The server API needs a secret key (su_sk_…) from Settings → Server API keys.");
  }
  if (!/^su_sk_[a-z0-9]{32}$/.test(key)) throw new ApiError(401, "authentication_error", "That isn't a secret key. They look like su_sk_ and 32 letters and digits.");
  const row = await env.DB.prepare("SELECT id, app_id, last_used_at FROM api_keys WHERE hash = ?").bind(await sha256Hex(key)).first<{ id: string; app_id: string; last_used_at: number | null }>();
  if (!row) throw new ApiError(401, "authentication_error", "Unknown or revoked secret key.");
  if (await overRequestLimit(env, `secret:${row.id}`)) throw new ApiError(429, "rate_limited", "Too many requests with this key. The demo allows 60 a minute.");
  // "Last used" in the panel; written at most once a minute.
  if (!row.last_used_at || Date.now() - row.last_used_at > 60_000) {
    await env.DB.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").bind(Date.now(), row.id).run();
  }
  return row.app_id;
}

// ---------- entry ----------

function errorResponse(error: ApiError): Response {
  return new Response(JSON.stringify({ error: { type: error.type, message: error.message } }), {
    status: error.status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function serverApi(request: Request, env: Env, url: URL): Promise<Response> {
  try {
    if (request.method !== "GET" && request.method !== "HEAD") throw new ApiError(405, "method_not_allowed", "The server API only reads. Use GET.");
    const appId = await authenticate(request, env);
    const result = await handleServerRequest(env, appId, url);
    if ("file" in result) {
      return new Response(result.file.body, {
        headers: { "Content-Type": result.file.contentType, "Content-Disposition": `attachment; filename="${result.file.filename}"`, "Cache-Control": "no-store" },
      });
    }
    const body = JSON.stringify(result.json, null, 2);
    const etag = `"${(await sha256Hex(body)).slice(0, 32)}"`;
    const headers: Record<string, string> = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache", ETag: etag };
    if (request.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers });
    return new Response(request.method === "HEAD" ? null : body, { status: result.status ?? 200, headers });
  } catch (error) {
    if (error instanceof ApiError) return errorResponse(error);
    console.error(error);
    return errorResponse(new ApiError(500, "api_error", "Something went wrong on the server. Try again."));
  }
}

/** Runs one server API request for an app whose access is already checked (the panel's "Try it" uses this too). */
export async function handleServerRequest(env: Env, appId: string, url: URL): Promise<Result> {
  const path = url.pathname.replace(/\/+$/, "");
  const sourceParam = url.searchParams.get("environment") ?? "live";
  if (!SOURCES.includes(sourceParam as Source)) invalid("environment must be live, test or draft.");
  const context: RouteContext = { env, appId, url, source: sourceParam as Source };
  let match: RegExpMatchArray | null;
  if (path === "/v1/app") return { json: await appInfo(context) };
  if (path === "/v1/keys") return { json: await listKeys(context) };
  if ((match = path.match(/^\/v1\/keys\/([^/]+)$/))) return { json: await getKey(context, decodeURIComponent(match[1])) };
  if (path === "/v1/values") return { json: await values(context) };
  if (path === "/v1/texts") return { json: await texts(context) };
  if ((match = path.match(/^\/v1\/texts\/([^/]+)$/))) return { json: await oneText(context, decodeURIComponent(match[1])) };
  if (path === "/v1/releases") return { json: await releases(context) };
  if (path === "/v1/translations") return { json: await translations(context) };
  for (const route of extraRoutes) {
    if ((match = path.match(route.pattern))) return route.handler(context, match);
  }
  return notFound(`No such endpoint: GET ${path}. See the API docs in the panel.`);
}

// ---------- data ----------

type Loaded = { snapshot: Snapshot; release: number | null; publishedAt: string | null };

export async function load(context: RouteContext): Promise<Loaded> {
  const { env, appId, source } = context;
  if (source === "draft") return { snapshot: (await loadDraft(env.DB, appId)).snapshot, release: null, publishedAt: null };
  const row = await env.DB.prepare(
    `SELECT r.snapshot, r.number, e.published_at FROM environments e JOIN releases r ON r.id = e.release_id WHERE e.app_id = ? AND e.name = ?`,
  ).bind(appId, source).first<{ snapshot: string; number: number; published_at: number | null }>();
  if (!row) notFound(`Nothing is published to ${source === "live" ? "Live" : "Test"} yet. Use environment=draft to read unpublished values.`);
  return { snapshot: JSON.parse(row!.snapshot) as Snapshot, release: row!.number, publishedAt: row!.published_at ? iso(row!.published_at) : null };
}

const iso = (time: number) => new Date(time).toISOString().replace(/\.\d{3}Z$/, "Z");

function envelope(context: RouteContext, loaded: Loaded) {
  return { environment: context.source, release: loaded.release, publishedAt: loaded.publishedAt };
}

export function keyObject(key: SnapshotKey) {
  return {
    name: key.name,
    type: key.type,
    description: key.description,
    tags: key.tags,
    value: key.value,
    ...(key.type === "text" ? { plural: key.plural } : {}),
    ...(key.type === "enum" ? { options: key.options ?? [] } : {}),
    apply: key.apply,
    deprecated: key.deprecated,
    rules: key.overrides.map((o) => ({
      platforms: o.platforms, minVersion: o.minVersion, maxVersion: o.maxVersion, minBuild: o.minBuild, maxBuild: o.maxBuild,
      countries: o.countries ?? [], rollout: o.rollout ?? null, value: o.value,
    })),
  };
}

function findKey(snapshot: Snapshot, name: string): SnapshotKey {
  const key = snapshot.keys.find((k) => k.name === name.toUpperCase());
  if (!key) notFound(`No key named ${name}.`);
  return key!;
}

/** A language the app has (exact, or its base language), else an error. */
function languageParam(snapshot: Snapshot, raw: string | null): string {
  if (!raw) return snapshot.defaultLanguage;
  if (snapshot.languages.includes(raw)) return raw;
  const base = raw.split("-")[0];
  if (snapshot.languages.includes(base)) return base;
  return invalid(`${raw} isn't one of this app's languages (${snapshot.languages.join(", ")}).`);
}

/** The text in `language`, falling back to its base language and then the main language. */
export function textFor(key: SnapshotKey, language: string, defaultLanguage: string): { value: string | Record<string, string> | undefined; language: string; fallback: boolean } {
  const values = (key.value ?? {}) as Record<string, string | Record<string, string>>;
  for (const candidate of [language, language.split("-")[0], defaultLanguage]) {
    const value = values[candidate];
    if (value !== undefined && value !== "") return { value, language: candidate, fallback: candidate !== language };
  }
  return { value: undefined, language, fallback: true };
}

// ---------- routes ----------

async function appInfo(context: RouteContext) {
  const { env, appId } = context;
  const app = await env.DB.prepare("SELECT id, name, languages, default_language FROM apps WHERE id = ?").bind(appId).first<{ id: string; name: string; languages: string; default_language: string }>();
  if (!app) notFound("This app doesn't exist anymore.");
  const rows = await env.DB.prepare(
    `SELECT e.name, r.number, e.published_at FROM environments e LEFT JOIN releases r ON r.id = e.release_id WHERE e.app_id = ?`,
  ).bind(appId).all<{ name: string; number: number | null; published_at: number | null }>();
  const environments: Record<string, unknown> = {};
  for (const row of rows.results) environments[row.name] = { release: row.number, publishedAt: row.published_at ? iso(row.published_at) : null };
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM keys WHERE app_id = ?").bind(appId).first<{ n: number }>();
  return { data: { id: app!.id, name: app!.name, languages: JSON.parse(app!.languages), defaultLanguage: app!.default_language, keyCount: count?.n ?? 0, environments } };
}

async function listKeys(context: RouteContext) {
  const loaded = await load(context);
  const { searchParams } = context.url;
  const type = searchParams.get("type");
  if (type && !KEY_TYPES.includes(type as KeyType)) invalid(`type must be one of: ${KEY_TYPES.join(", ")}.`);
  const tag = searchParams.get("tag");
  const words = (searchParams.get("q") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const keys = loaded.snapshot.keys.filter((key) => {
    if (type && key.type !== type) return false;
    if (tag && !key.tags.includes(tag)) return false;
    const haystack = `${key.name} ${key.description} ${key.tags.join(" ")} ${JSON.stringify(key.value)}`.toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
  return { ...envelope(context, loaded), count: keys.length, data: keys.map(keyObject) };
}

async function getKey(context: RouteContext, name: string) {
  const loaded = await load(context);
  return { ...envelope(context, loaded), data: keyObject(findKey(loaded.snapshot, name)) };
}

async function values(context: RouteContext) {
  const loaded = await load(context);
  const { searchParams } = context.url;
  const platform = (searchParams.get("platform") ?? "web") as Platform;
  if (!PLATFORMS.includes(platform)) invalid("platform must be ios, android or web.");
  const version = searchParams.get("version") || "0.0.0";
  const build = searchParams.get("build") || "0";
  if (!/^[0-9A-Za-z.+-]{1,40}$/.test(version) || !/^[0-9A-Za-z.+-]{1,40}$/.test(build)) invalid("version and build use digits, letters, dots, + and -.");
  const countryParam = (searchParams.get("country") ?? "").trim().toUpperCase();
  if (countryParam && !/^[A-Z]{2}$/.test(countryParam)) invalid("country is a two-letter code, like DE.");
  const id = searchParams.get("id");
  if (id !== null && !/^[\x21-\x7e]{1,128}$/.test(id)) invalid("id is 1 to 128 printable characters, like an install id or your user id.");
  const language = searchParams.has("language") ? languageParam(loaded.snapshot, searchParams.get("language")) : null;
  const payload = buildPayload(loaded.snapshot, { platform, version, build, country: countryParam || null, id: id || null }, {
    environment: context.source === "test" ? "test" : "live", release: loaded.release ?? 0, publishedAt: Date.now(),
  });
  const data: Record<string, unknown> = {};
  for (const [name, entry] of Object.entries(payload.keys)) {
    if (language && entry.type === "text") {
      const key = loaded.snapshot.keys.find((k) => k.name === name)!;
      data[name] = textFor({ ...key, value: entry.value }, language, loaded.snapshot.defaultLanguage).value ?? "";
    } else data[name] = entry.value;
  }
  return {
    ...envelope(context, loaded),
    for: { platform, version, build, country: countryParam || null, id: id || null, ...(language ? { language } : {}) },
    data,
  };
}

async function texts(context: RouteContext) {
  const loaded = await load(context);
  const language = languageParam(loaded.snapshot, context.url.searchParams.get("language"));
  const tag = context.url.searchParams.get("tag");
  const data: Record<string, unknown> = {};
  const fallbacks: string[] = [];
  for (const key of loaded.snapshot.keys) {
    if (key.type !== "text" || (tag && !key.tags.includes(tag))) continue;
    const text = textFor(key, language, loaded.snapshot.defaultLanguage);
    data[key.name] = text.value ?? "";
    if (text.fallback) fallbacks.push(key.name);
  }
  return { ...envelope(context, loaded), language, fallbacks, data };
}

const RESERVED = new Set(["language", "count", "environment"]);

function pluralCategory(language: string, count: number): string {
  try {
    return new Intl.PluralRules(language).select(count);
  } catch {
    return count === 1 ? "one" : "other";
  }
}

/** {name} → the value; {{ and }} are literal braces; unknown placeholders stay as they are. */
export function fillPlaceholders(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{|\}\}|\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, name) => {
    if (match === "{{") return "{";
    if (match === "}}") return "}";
    return Object.hasOwn(values, name) ? values[name] : match;
  });
}

async function oneText(context: RouteContext, name: string) {
  const loaded = await load(context);
  const key = findKey(loaded.snapshot, name);
  if (key.type !== "text") invalid(`${key.name} is a ${key.type} key, not a text.`);
  const { searchParams } = context.url;
  const language = languageParam(loaded.snapshot, searchParams.get("language"));
  const text = textFor(key, language, loaded.snapshot.defaultLanguage);
  const values: Record<string, string> = {};
  for (const [param, value] of searchParams) if (!RESERVED.has(param)) values[param] = value;
  let raw: string;
  let form: string | null = null;
  if (key.plural) {
    const countText = searchParams.get("count");
    if (countText === null) invalid(`${key.name} has plural forms. Add count, like count=3.`);
    const count = Number(countText);
    if (!Number.isFinite(count)) invalid("count must be a number.");
    form = pluralCategory(text.language, count);
    const forms = (text.value ?? {}) as Record<string, string>;
    raw = forms[form] ?? forms.other ?? "";
    values.count = String(count);
  } else raw = typeof text.value === "string" ? text.value : "";
  return {
    ...envelope(context, loaded),
    key: key.name,
    language: text.language,
    fallback: text.fallback,
    ...(form ? { form } : {}),
    text: fillPlaceholders(raw, values),
  };
}

async function releases(context: RouteContext) {
  const { env, appId, url } = context;
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 20) || 20));
  const [rows, envs] = await Promise.all([
    env.DB.prepare("SELECT id, number, note, created_by, created_at, json_array_length(snapshot, '$.keys') AS key_count FROM releases WHERE app_id = ? ORDER BY number DESC LIMIT ?")
      .bind(appId, limit).all<{ id: string; number: number; note: string; created_by: string; created_at: number; key_count: number }>(),
    env.DB.prepare("SELECT name, release_id FROM environments WHERE app_id = ?").bind(appId).all<{ name: string; release_id: string | null }>(),
  ]);
  return {
    data: rows.results.map((r) => ({
      number: r.number, note: r.note, createdBy: r.created_by, createdAt: iso(r.created_at), keyCount: r.key_count,
      environments: envs.results.filter((e) => e.release_id === r.id).map((e) => e.name),
    })),
  };
}

/** Is there a text in `language`? Plural texts need their "other" form. */
export function hasText(value: unknown, language: string): boolean {
  const entry = (value as Record<string, unknown> | null)?.[language];
  if (typeof entry === "string") return entry !== "";
  return !!entry && typeof entry === "object" && typeof (entry as Record<string, unknown>).other === "string" && (entry as Record<string, string>).other !== "";
}

/** Words a translator has to translate: placeholders and punctuation don't count. */
export const countWords = (text: string) => text.replace(/\{[^}]*\}/g, " ").split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

async function translations(context: RouteContext) {
  const loaded = await load(context);
  const tag = context.url.searchParams.get("tag");
  const { snapshot } = loaded;
  const textKeys = snapshot.keys.filter((k) => k.type === "text" && (!tag || k.tags.includes(tag)));
  const sourceText = (key: SnapshotKey) => {
    const entry = (key.value as Record<string, unknown>)[snapshot.defaultLanguage];
    return typeof entry === "string" ? entry : Object.values((entry ?? {}) as Record<string, string>).join(" ");
  };
  const data = snapshot.languages.map((language) => {
    const missing = textKeys.filter((key) => !hasText(key.value, language));
    const translated = textKeys.length - missing.length;
    return {
      language,
      main: language === snapshot.defaultLanguage,
      total: textKeys.length,
      translated,
      missing: missing.length,
      percent: textKeys.length ? Math.floor((translated / textKeys.length) * 1000) / 10 : 100,
      missingWords: missing.reduce((sum, key) => sum + countWords(sourceText(key)), 0),
      missingKeys: missing.map((k) => k.name),
    };
  });
  return { ...envelope(context, loaded), defaultLanguage: snapshot.defaultLanguage, ...(tag ? { tag } : {}), data };
}
