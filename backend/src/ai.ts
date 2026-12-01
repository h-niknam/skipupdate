// The API behind `skipupdate mcp` (SPEC.md section 12). AI coding tools call it with a person's AI key: they read keys and
// make unpublished changes as that person, with that person's role, through the same code the panel uses. Nothing
// here publishes, deletes, renames or changes a key's type. Changes are logged "by AI" (with the tool's name) and
// mark the key until a person saves it or publishes.
import { forAi, type PanelContext, type PanelHandler } from "./api.ts";
import { can, type User } from "./auth.ts";
import type { Env } from "./client.ts";
import { overRequestLimit } from "./demo.ts";
import { HttpError, json, readJson, sha256Hex } from "./http.ts";
import { buildPayload } from "./resolve.ts";
import { diff, keyFromRows, loadDraft, sameValues, type KeyRow } from "./snapshot.ts";
import { PLATFORMS, type Platform, type Role, type SnapshotKey } from "./types.ts";
import { ValidationError } from "./validate.ts";

/** A runaway AI shouldn't flood an app: changes per AI key per hour. */
export const AI_CHANGES_PER_HOUR = 200;

class AiError extends Error {
  status: number;
  type: string;
  constructor(status: number, type: string, message: string) {
    super(message);
    this.status = status;
    this.type = type;
  }
}

const TYPES: Record<number, string> = { 400: "invalid_request", 401: "unauthorized", 403: "forbidden", 404: "not_found", 409: "conflict", 413: "too_large", 429: "rate_limited" };

type AiKey = { id: string; name: string; access: "read" | "draft" };
type AiContext = { request: Request; env: Env; url: URL; user: User; key: AiKey };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// ---------- who is asking ----------

async function authenticate(request: Request, env: Env): Promise<{ user: User; key: AiKey }> {
  const token = (request.headers.get("Authorization") ?? "").match(/^Bearer\s+(su_ai_[a-z0-9]{32})$/)?.[1];
  if (!token) throw new AiError(401, "unauthorized", "Send an AI key: Authorization: Bearer su_ai_…. Make one in the panel: your name (top right) → AI access.");
  const row = await env.DB.prepare(
    `SELECT k.id, k.name, k.access, k.last_used_at, u.id AS user_id, u.email, u.name AS user_name, u.role, u.session_epoch, u.workspace_id, w.expires_at
       FROM ai_keys k JOIN users u ON u.id = k.user_id JOIN workspaces w ON w.id = u.workspace_id WHERE k.hash = ?`,
  ).bind(await sha256Hex(token)).first<{
    id: string; name: string; access: "read" | "draft"; last_used_at: number | null;
    user_id: string; email: string; user_name: string; role: Role; session_epoch: number; workspace_id: string; expires_at: number | null;
  }>();
  if (!row) throw new AiError(401, "unauthorized", "This AI key doesn't work anymore: it was revoked, or its person was removed. Make a new one in the panel: your name → AI access.");
  if (row.expires_at != null && row.expires_at <= Date.now()) throw new AiError(401, "unauthorized", "This demo has ended, and everything in it was deleted.");
  if (await overRequestLimit(env, `ai:${row.id}`)) throw new AiError(429, "rate_limited", "Too many requests with this AI key. Wait a minute.");
  if (!row.last_used_at || Date.now() - row.last_used_at > 60_000) {
    await env.DB.prepare("UPDATE ai_keys SET last_used_at = ? WHERE id = ?").bind(Date.now(), row.id).run();
  }
  // The tool's name ("Claude Code"), shown in the activity log. `skipupdate mcp` sends what the AI tool calls itself.
  const tool = (request.headers.get("X-SU-Client") ?? "").replace(/[^\p{L}\p{N} ._()+-]/gu, "").trim().slice(0, 40) || "AI tool";
  return {
    user: { id: row.user_id, email: row.email, name: row.user_name, role: row.role, session_epoch: row.session_epoch, workspace_id: row.workspace_id, via: tool, aiKeyId: row.id },
    key: { id: row.id, name: row.name, access: row.access },
  };
}

async function mayChange(env: Env, key: AiKey): Promise<void> {
  if (key.access !== "draft") {
    throw new AiError(403, "read_only", "This AI key can only look. To let the AI add and change keys, make a key with “Look and make changes” in the panel (your name → AI access).");
  }
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM activity WHERE ai_key_id = ? AND at > ?").bind(key.id, Date.now() - 3_600_000).first<{ n: number }>();
  if ((row?.n ?? 0) >= AI_CHANGES_PER_HOUR) {
    throw new AiError(429, "rate_limited", `This AI key made ${AI_CHANGES_PER_HOUR} changes in the last hour, the most it may. Wait a while, and check what it did in the panel (Releases → Activity).`);
  }
}

// ---------- secrets never go in ----------

const SECRETS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  [/\b[sr]k_(?:live|test)_[0-9A-Za-z]{10,}/, "a Stripe secret key"],
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/, "an AI service API key"],
  [/\bAKIA[0-9A-Z]{16}\b/, "an AWS access key"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "a GitHub token"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/, "a GitHub token"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, "a Slack token"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, "a Google API key"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "a sign-in token (JWT)"],
  [/\brl_(?:sk|ai)_[a-z0-9]{20,}/, "a SkipUpdate secret key or AI key"],
  [/\b(?:password|passwd|secret)\s*[:=]\s*\S{4,}/i, "a password"],
];

/** What kind of secret a value looks like, or null. Values go to every app and anyone can read them. */
export function secretIn(value: unknown): string | null {
  if (typeof value === "string") return SECRETS.find(([pattern]) => pattern.test(value))?.[1] ?? null;
  if (Array.isArray(value)) {
    for (const item of value) { const found = secretIn(item); if (found) return found; }
  } else if (isObject(value)) {
    for (const item of Object.values(value)) { const found = secretIn(item); if (found) return found; }
  }
  return null;
}

function refuseSecrets(...values: unknown[]): void {
  const found = secretIn(values);
  if (found) {
    throw new AiError(400, "looks_like_secret",
      `This looks like ${found}. Every app gets SkipUpdate values and anyone can read them, so secrets must never go in. Keep it on your server. If it's really meant to be public, a person can add it in the panel.`);
  }
}

// ---------- calling the panel's own code ----------

async function run(handler: PanelHandler, ctx: AiContext, params: string[], method: string, body?: unknown): Promise<Record<string, unknown>> {
  const request = new Request(ctx.url, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const context: PanelContext = { request, env: ctx.env, url: ctx.url, secret: ctx.env.SECRET ?? "", secure: ctx.url.protocol === "https:" };
  return (await handler(context, ctx.user, params)).json();
}

async function keyByName(env: Env, appId: string, name: string): Promise<KeyRow> {
  const row = await env.DB.prepare("SELECT * FROM keys WHERE app_id = ? AND name = ?").bind(appId, name.toUpperCase()).first<KeyRow>();
  if (!row) throw new AiError(404, "not_found", `${name.toUpperCase()} doesn't exist in this app.`);
  return row;
}

async function keyStatus(env: Env, appId: string) {
  const [{ keys, overrides }, { snapshot }, envs] = await Promise.all([forAi.keyRows(env, appId), loadDraft(env.DB, appId), forAi.environments(env, appId)]);
  const changes: Record<string, Map<string, string>> = {};
  const released: Record<string, Map<string, SnapshotKey>> = {};
  const releases: Record<string, number | null> = { test: null, live: null };
  for (const environment of envs) {
    releases[environment.name] = environment.number;
    const release = await forAi.releaseSnapshot(env, environment.release_id);
    released[environment.name] = new Map((release?.keys ?? []).map((k) => [k.name, k]));
    changes[environment.name] = new Map(diff(snapshot, release).changes.map((c) => [c.name, c.change]));
  }
  // "published": the environment has exactly this. "changed": it has an older value. "not_published": it doesn't have the key.
  const state = (environment: string, name: string) => {
    const change = changes[environment]?.get(name);
    return change === "added" ? "not_published" : change === "changed" ? "changed" : "published";
  };
  // What an environment has, when it differs from the current value.
  const there = (environment: string, name: string) => {
    const key = released[environment]?.get(name);
    return key && changes[environment]?.get(name) === "changed" ? { value: key.value, rules: key.overrides.length, deprecated: key.deprecated } : undefined;
  };
  return {
    releases,
    keys: keys.map((row) => ({
      ...keyFromRows(row, overrides),
      released: row.released === 1,
      updatedAt: row.updated_at,
      aiChangedAt: row.ai_changed_at ?? null,
      test: state("test", row.name),
      live: state("live", row.name),
      ...(there("test", row.name) ? { onTest: there("test", row.name) } : {}),
      ...(there("live", row.name) ? { onLive: there("live", row.name) } : {}),
    })),
  };
}

// ---------- endpoints ----------

async function me(ctx: AiContext): Promise<Response> {
  const { apps } = await run(forAi.listApps, ctx, [], "GET");
  return json({
    user: { name: ctx.user.name, email: ctx.user.email, role: ctx.user.role },
    aiKey: { name: ctx.key.name, access: ctx.key.access },
    can: { addKeys: ctx.key.access === "draft" && can.manageKeys(ctx.user.role), changeValues: ctx.key.access === "draft", publish: false },
    apps,
  });
}

async function listKeys(ctx: AiContext, appId: string): Promise<Response> {
  const app = await forAi.getApp(ctx.env, appId, ctx.user);
  const { releases, keys } = await keyStatus(ctx.env, appId);
  return json({
    app: { id: app.id, name: app.name, languages: JSON.parse(app.languages), defaultLanguage: app.default_language, testRelease: releases.test, liveRelease: releases.live },
    keys,
  });
}

async function oneKey(env: Env, appId: string, name: string) {
  return (await keyStatus(env, appId)).keys.find((k) => k.name === name.toUpperCase()) ?? null;
}

async function createKey(ctx: AiContext, appId: string): Promise<Response> {
  await mayChange(ctx.env, ctx.key);
  const body = await readJson(ctx.request);
  refuseSecrets(body.value, body.description, body.options);
  const { name, type, value, description, tags, plural, options, apply } = body;
  await run(forAi.createKey, ctx, [appId], "POST", { name, type, value, description, tags, plural, options, apply });
  return json({ key: await oneKey(ctx.env, appId, String(name).trim()) }, 201);
}

async function updateKey(ctx: AiContext, appId: string, name: string): Promise<Response> {
  await mayChange(ctx.env, ctx.key);
  const row = await keyByName(ctx.env, appId, name);
  const body = await readJson(ctx.request);
  const locked = ["name", "type", "plural", "apply", "deprecated", "options"].filter((field) => body[field] !== undefined);
  if (locked.length) {
    throw new AiError(400, "not_for_ai", `AI tools can't change a key's ${locked.join(", ")}. A person can, in the panel. (To add choices to a Choice key, send addOptions.)`);
  }
  if (body.expectedUpdatedAt !== undefined && Number(body.expectedUpdatedAt) !== row.updated_at) {
    throw new AiError(409, "conflict", `${row.name} changed since you read it, maybe someone is editing it in the panel. Read it again, then decide.`);
  }
  const patch: Record<string, unknown> = {};
  if (body.description !== undefined) patch.description = body.description;
  if (body.tags !== undefined) patch.tags = body.tags;
  if (body.value !== undefined) {
    if (row.type === "text") {
      // Texts change per language: languages left out stay as they are, null removes one.
      if (!isObject(body.value)) throw new AiError(400, "invalid_request", "For a text, send value as { language: text }, like { \"de\": \"Hallo\" }. Languages you leave out stay as they are.");
      const merged: Record<string, unknown> = { ...JSON.parse(row.value) };
      for (const [language, text] of Object.entries(body.value)) {
        if (text === null) delete merged[language];
        else merged[language] = text;
      }
      patch.value = merged;
    } else {
      patch.value = body.value;
    }
  }
  if (body.addOptions !== undefined) {
    if (row.type !== "enum") throw new AiError(400, "invalid_request", "Only Choice keys have options.");
    const current: string[] = JSON.parse(row.options ?? "[]");
    const extra = (Array.isArray(body.addOptions) ? body.addOptions : [body.addOptions]).map(String);
    patch.options = [...current, ...extra.filter((option) => !current.includes(option))];
  }
  if (!Object.keys(patch).length) throw new AiError(400, "invalid_request", "Nothing to change: send value, description, tags or addOptions.");
  refuseSecrets(patch.value, patch.description, patch.options);
  await run(forAi.updateKey, ctx, [appId, row.id], "PATCH", patch);
  return json({ key: await oneKey(ctx.env, appId, row.name) });
}

async function addRule(ctx: AiContext, appId: string, name: string): Promise<Response> {
  await mayChange(ctx.env, ctx.key);
  const row = await keyByName(ctx.env, appId, name);
  const body = await readJson(ctx.request);
  refuseSecrets(body.value);
  const { platforms, minVersion, maxVersion, minBuild, maxBuild, countries, rollout, value } = body;
  await run(forAi.createOverride, ctx, [appId, row.id], "POST", { platforms, minVersion, maxVersion, minBuild, maxBuild, countries, rollout, value });
  return json({ key: await oneKey(ctx.env, appId, row.name) }, 201);
}

/**
 * The payload `skipupdate mcp` generates code and built-in values from. Every current key is in it, so code can use keys made
 * just now. Values (and rules) are what's published: Live's, else Test's, so a build never ships unpublished changes.
 * Keys never published use their current values. With values=current, every key has its current value.
 */
async function builtInPayload(ctx: AiContext, appId: string): Promise<Response> {
  await forAi.getApp(ctx.env, appId, ctx.user);
  const platform = ctx.url.searchParams.get("platform") as Platform;
  if (!PLATFORMS.includes(platform)) throw new AiError(400, "invalid_request", "Pick platform=ios, android or web.");
  const { snapshot, rows } = await loadDraft(ctx.env.DB, appId);
  const newKeys: string[] = [];
  const unpublishedChanges: string[] = [];
  if (ctx.url.searchParams.get("values") !== "current") {
    const envs = await forAi.environments(ctx.env, appId);
    const keysOf = async (name: string) =>
      new Map(((await forAi.releaseSnapshot(ctx.env, envs.find((e) => e.name === name)?.release_id ?? null))?.keys ?? []).map((k) => [k.name, k]));
    const [live, test] = await Promise.all([keysOf("live"), keysOf("test")]);
    snapshot.keys = snapshot.keys.map((key) => {
      const published = live.get(key.name) ?? test.get(key.name);
      // A key that was never published, or changed its type since (only possible before it was on Live), is new.
      if (!published || published.type !== key.type || published.plural !== key.plural) {
        newKeys.push(key.name);
        return key;
      }
      // The code follows the current key (names, options, deprecation); the values follow what's published.
      const fits = (value: unknown) => key.type !== "enum" || (key.options ?? []).includes(value as string);
      const builtIn: SnapshotKey = { ...key, value: fits(published.value) ? published.value : key.value, overrides: published.overrides.filter((o) => fits(o.value)) };
      if (!sameValues(builtIn, key)) unpublishedChanges.push(key.name);
      return builtIn;
    });
  }
  const meta = new Map(rows.map((r) => [r.name, { description: r.description, tags: JSON.parse(r.tags) as string[] }]));
  const payload = buildPayload(snapshot, {
    platform,
    version: ctx.url.searchParams.get("version") || "0.0.0",
    build: ctx.url.searchParams.get("build") || "0",
    country: null,
    id: null,
  }, { environment: "draft", release: 0, publishedAt: Date.now(), meta });
  return json({ payload, newKeys, unpublishedChanges });
}

export async function aiApi(request: Request, env: Env, url: URL): Promise<Response> {
  try {
    const { user, key } = await authenticate(request, env);
    const ctx: AiContext = { request, env, url, user, key };
    const path = url.pathname;
    const method = request.method;
    let match: RegExpMatchArray | null;
    // Every app route: the app must be in the AI key's person's workspace, before anything else happens.
    if ((match = path.match(/^\/ai\/v1\/apps\/(\w+)\//))) await forAi.getApp(env, match[1], user);
    if (path === "/ai/v1/me" && method === "GET") return await me(ctx);
    if ((match = path.match(/^\/ai\/v1\/apps\/(\w+)\/keys$/))) {
      if (method === "GET") return await listKeys(ctx, match[1]);
      if (method === "POST") return await createKey(ctx, match[1]);
    }
    if ((match = path.match(/^\/ai\/v1\/apps\/(\w+)\/keys\/([A-Za-z][A-Za-z0-9_]*)$/)) && method === "PATCH") return await updateKey(ctx, match[1], match[2]);
    if ((match = path.match(/^\/ai\/v1\/apps\/(\w+)\/keys\/([A-Za-z][A-Za-z0-9_]*)\/rules$/)) && method === "POST") return await addRule(ctx, match[1], match[2]);
    if ((match = path.match(/^\/ai\/v1\/apps\/(\w+)\/payload$/)) && method === "GET") return await builtInPayload(ctx, match[1]);
    throw new AiError(404, "not_found", "No such AI endpoint. AI tools can read keys and make unpublished changes; they can't publish.");
  } catch (error) {
    if (error instanceof AiError) return json({ error: { type: error.type, message: error.message } }, error.status);
    if (error instanceof HttpError) return json({ error: { type: TYPES[error.status] ?? "error", message: error.message } }, error.status);
    if (error instanceof ValidationError) return json({ error: { type: "invalid_request", message: error.message } }, 400);
    console.error(error);
    return json({ error: { type: "server_error", message: "Something went wrong on the server. Try again." } }, 500);
  }
}
