// The demo server (SPEC.md section 13). With DEMO = "1", anyone can sign up with a username and a password and gets
// a private workspace that starts with the Shop sample, has small limits, and is deleted with everything in it a week
// later. Without DEMO (every normal install) none of this is reachable: the first visitor becomes the admin and
// nobody can sign up.
import { hashPassword, makeCookie, passwordProblem, type User } from "./auth.ts";
import type { Env } from "./client.ts";
import { SAMPLE_IMAGES, deleteImages, putImage } from "./files.ts";
import { HttpError, json, newToken, randomId, readJson, sha256Hex } from "./http.ts";
import { roomPlan } from "./room.ts";
import { loadDraft, snapshotHash } from "./snapshot.ts";
import fixture from "../../spec/fixtures/payload-v1-meta.json";

export const isDemo = (env: Env) => env.DEMO === "1";

export const DEMO_DAYS = 7;

/** Small on purpose: enough to try everything, too little to run a real app on. */
export const DEMO_LIMITS = {
  apps: 2,
  keysPerApp: 100,
  languages: 3,
  rulesPerKey: 10,
  imageUploads: false, // the Shop sample's three images can be used; links go in URL keys
  releasesPerApp: 50,
  bytesPerApp: 2_000_000, // keys, rules and releases together, so a few demos can't fill the database
  importBytes: 500_000,
  aiKeys: 2,
  apiKeys: 2,
  requestsPerMinute: 60, // per app key; set in wrangler.toml ([[env.demo.ratelimits]])
};
const SIGNUPS_PER_IP_PER_HOUR = 5;
const SIGNUPS_PER_IP_PER_DAY = 10;
const DEFAULT_MAX_DEMOS = 500;
const DEFAULT_DB_MB = 500; // D1's largest database on the free plan (10 GB on Workers Paid: set DEMO_DB_MB)
const DAY = 86_400_000;

const MORE = "Host SkipUpdate yourself for more.";

function limited(message: string): never {
  throw new HttpError(403, `${message} ${MORE}`);
}

// ---------- limits ----------

export async function checkAppLimit(env: Env, user: User): Promise<void> {
  if (!isDemo(env)) return;
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM apps WHERE workspace_id = ?").bind(user.workspace_id).first<{ n: number }>();
  if ((row?.n ?? 0) >= DEMO_LIMITS.apps) limited(`The demo has room for ${DEMO_LIMITS.apps} apps.`);
}

export function checkLanguageLimit(env: Env, languages: string[]): void {
  if (isDemo(env) && languages.length > DEMO_LIMITS.languages) limited(`The demo has room for ${DEMO_LIMITS.languages} languages per app.`);
}

export async function checkKeyLimit(env: Env, appId: string, adding = 1): Promise<void> {
  if (!isDemo(env)) return;
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM keys WHERE app_id = ?").bind(appId).first<{ n: number }>();
  if ((row?.n ?? 0) + adding > DEMO_LIMITS.keysPerApp) limited(`The demo has room for ${DEMO_LIMITS.keysPerApp} keys per app.`);
}

export async function checkRuleLimit(env: Env, keyId: string): Promise<void> {
  if (!isDemo(env)) return;
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM overrides WHERE key_id = ?").bind(keyId).first<{ n: number }>();
  if ((row?.n ?? 0) >= DEMO_LIMITS.rulesPerKey) limited(`The demo has room for ${DEMO_LIMITS.rulesPerKey} rules per key.`);
}

/**
 * Before an upload or an imported image (`id` is its content hash). The demo takes no new images: it only has the
 * Shop sample's three, built into the Worker, so it needs no files bucket and nothing on it can be billed.
 */
export function checkImageUpload(env: Env, id: string): void {
  if (!isDemo(env) || SAMPLE_IMAGES.has(id)) return;
  limited("The demo doesn't take images: use the Shop sample's images, or put a link to your picture in a URL key.");
}

export async function checkReleaseLimit(env: Env, appId: string): Promise<void> {
  if (!isDemo(env)) return;
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM releases WHERE app_id = ?").bind(appId).first<{ n: number }>();
  if ((row?.n ?? 0) >= DEMO_LIMITS.releasesPerApp) limited(`The demo has room for ${DEMO_LIMITS.releasesPerApp} releases per app.`);
}

/**
 * Before a change that stores more (a key, a rule, an import, a new release; `adding` is a new release's size): what
 * the app keeps, in bytes, must stay under the demo's room. Releases count too, since each one keeps every value.
 */
export async function checkStorage(env: Env, appId: string, adding = 0): Promise<void> {
  if (!isDemo(env)) return;
  const row = await env.DB.prepare(`SELECT
      (SELECT COALESCE(SUM(LENGTH(CAST(value AS BLOB)) + LENGTH(CAST(description AS BLOB)) + LENGTH(CAST(tags AS BLOB))
        + COALESCE(LENGTH(CAST(options AS BLOB)), 0)), 0) FROM keys WHERE app_id = ?1)
    + (SELECT COALESCE(SUM(LENGTH(CAST(value AS BLOB))), 0) FROM overrides WHERE app_id = ?1)
    + (SELECT COALESCE(SUM(LENGTH(CAST(snapshot AS BLOB))), 0) FROM releases WHERE app_id = ?1) AS bytes`)
    .bind(appId).first<{ bytes: number }>();
  if ((row?.bytes ?? 0) + adding > DEMO_LIMITS.bytesPerApp) {
    limited(`The demo has room for ${DEMO_LIMITS.bytesPerApp / 1_000_000} MB per app (keys, rules and releases together).`);
  }
}

/** The most an app or a person may have of a thing (AI keys, server keys): the demo's, or the normal one. */
export function countLimit(env: Env, demo: number, normal: number): number {
  return isDemo(env) ? demo : normal;
}

/** The demo server's request limit per app key. Anywhere else (or without the binding) there is none. */
export async function overRequestLimit(env: Env, key: string): Promise<boolean> {
  if (!isDemo(env) || !env.KEY_LIMIT) return false;
  const { success } = await env.KEY_LIMIT.limit({ key });
  return !success;
}

// ---------- what the panel shows ----------

/** For /api/session: the demo's end date, limits and usage, so the panel can show its banner. */
export async function workspaceInfo(env: Env, user: User): Promise<Record<string, unknown>> {
  const row = await env.DB.prepare("SELECT kind, created_at, expires_at, sample_app_id FROM workspaces WHERE id = ?").bind(user.workspace_id)
    .first<{ kind: "main" | "demo"; created_at: number; expires_at: number | null; sample_app_id: string | null }>();
  if (!row || row.kind !== "demo") return { kind: "main" };
  const usage = await env.DB.prepare("SELECT COUNT(*) AS apps FROM apps WHERE workspace_id = ?").bind(user.workspace_id).first<{ apps: number }>();
  return {
    kind: "demo",
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    sampleAppId: row.sample_app_id,
    limits: DEMO_LIMITS,
    usage: { apps: usage?.apps ?? 0 },
  };
}

/** For /api/session when nobody is signed in: what the sign-up page needs. */
export function demoInfo(env: Env): Record<string, unknown> | undefined {
  if (!isDemo(env)) return undefined;
  return { signUp: true, days: DEMO_DAYS, turnstileSiteKey: env.TURNSTILE_SITE_KEY || null, limits: DEMO_LIMITS };
}

// ---------- sign-up ----------

export function usernameOf(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!/^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$/.test(name)) {
    throw new HttpError(400, "Pick a username of 3 to 32 letters or digits. You can use . _ and - in the middle.");
  }
  return name;
}

/** Cloudflare Turnstile. The check runs only when the server has a Turnstile secret (the real demo server does). */
async function humanCheck(env: Env, token: unknown, ip: string): Promise<void> {
  if (!env.TURNSTILE_SECRET) return;
  if (typeof token !== "string" || !token) throw new HttpError(400, "Please wait for the check that you're a person, then try again.");
  const body = new FormData();
  body.append("secret", env.TURNSTILE_SECRET);
  body.append("response", token);
  if (ip !== "local") body.append("remoteip", ip);
  const result = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body })
    .then((r) => r.json() as Promise<{ success?: boolean }>)
    .catch(() => ({ success: false }));
  if (!result.success) throw new HttpError(400, "The check that you're a person didn't pass. Reload the page and try again.");
}

/** POST /api/signup { username, password, turnstile }: a new private demo workspace with the Shop sample in it. */
export async function signUp(request: Request, env: Env, secret: string, secure: boolean): Promise<Response> {
  if (!isDemo(env)) throw new HttpError(404, "Not found.");
  const body = await readJson(request, 10_000);
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  const username = usernameOf(body.username);
  const problem = passwordProblem(body.password);
  if (problem) throw new HttpError(400, problem);
  await humanCheck(env, body.turnstile, ip);

  const now = Date.now();
  const ipHash = await sha256Hex(`demo-ip:${secret}:${ip}`);
  const [recent, open, taken] = await env.DB.batch([
    env.DB.prepare("SELECT COUNT(CASE WHEN at > ?2 THEN 1 END) AS n, COUNT(*) AS day FROM demo_signups WHERE ip_hash = ?1 AND at > ?3")
      .bind(ipHash, now - 3_600_000, now - DAY),
    env.DB.prepare("SELECT COUNT(*) AS n FROM workspaces WHERE kind = 'demo' AND expires_at > ?").bind(now),
    env.DB.prepare("SELECT 1 AS n FROM users WHERE email = ?").bind(username),
  ]);
  const signups = recent.results[0] as { n: number; day: number } | undefined;
  if ((signups?.day ?? 0) >= SIGNUPS_PER_IP_PER_DAY) throw new HttpError(429, "Too many new demos from this network today. Try again tomorrow.");
  if ((signups?.n ?? 0) >= SIGNUPS_PER_IP_PER_HOUR) throw new HttpError(429, "Too many new demos from this network. Try again in an hour.");
  const maxDemos = Number(env.MAX_DEMOS) || DEFAULT_MAX_DEMOS;
  if (((open.results[0] as { n: number })?.n ?? 0) >= maxDemos) throw new HttpError(503, "The demo is full right now. Try again later, or host SkipUpdate yourself.");
  if (taken.results.length) throw new HttpError(409, "That username is taken. Pick another one.");

  const workspaceId = randomId(8);
  const user: User = { id: randomId(), email: username, name: username, role: "admin", session_epoch: 1, workspace_id: workspaceId };
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspaces (id, kind, created_at, expires_at) VALUES (?, 'demo', ?, ?)").bind(workspaceId, now, now + DEMO_DAYS * 86_400_000),
    env.DB.prepare("INSERT INTO users (id, email, name, role, password, created_at, last_login_at, workspace_id) VALUES (?, ?, ?, 'admin', ?, ?, ?, ?)")
      .bind(user.id, username, username, await hashPassword(String(body.password), secret), now, now, workspaceId),
    env.DB.prepare("INSERT INTO demo_signups (ip_hash, at) VALUES (?, ?)").bind(ipHash, now),
    // How many demos were made each day, kept after the demos are deleted: signups:2026-12-07 = 12.
    env.DB.prepare("INSERT INTO demo_state (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1")
      .bind(`signups:${new Date(now).toISOString().slice(0, 10)}`),
  ]);
  await seedShop(env, workspaceId, username);
  return json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } }, 201, {
    "Set-Cookie": await makeCookie(user, secret, secure),
  });
}

// ---------- the Shop sample ----------

type FixtureKey = {
  type: string; value: unknown; description?: string; tags?: string[]; plural?: boolean; options?: string[];
  apply?: string; deprecated?: boolean;
};

/** A few rules, so the demo shows targeting from the first second. */
const SAMPLE_RULES: Record<string, { platforms?: string[]; minVersion?: string; countries?: string[]; rollout?: number; value: unknown }[]> = {
  HOME_TITLE: [{ minVersion: "2.0", value: { en: "Welcome to version 2", de: "Willkommen bei Version 2", ru: "Добро пожаловать в версию 2" } }],
  MAX_ITEMS: [{ countries: ["DE"], value: 3 }],
  CHECKOUT_STYLE: [{ rollout: 50, value: "compact" }],
};

/**
 * Makes the Shop app (the same keys and images as the sample apps), publishes it to Test and marks it as the
 * workspace's sample. Returns its id.
 *
 * Few queries on purpose: the free plan allows 50 per request, and sign-up runs about 19 in all. The 18 keys and
 * their rules go in one INSERT each, as JSON (json_each), which also stays under D1's 100 parameters per query.
 */
export async function seedShop(env: Env, workspaceId: string, by: string): Promise<string> {
  const appId = randomId(8);
  const now = Date.now();
  // Every demo shares the same three files: built in on the demo server (no bucket), stored once anywhere else.
  for (const [id, bytes] of SAMPLE_IMAGES) await putImage(env, id, bytes, "image/png");
  const keys: Record<string, unknown>[] = [];
  const rules: Record<string, unknown>[] = [];
  for (const [name, key] of Object.entries(fixture.keys as unknown as Record<string, FixtureKey>)) {
    const id = randomId();
    keys.push({
      id, name, type: key.type, description: key.description ?? "", tags: JSON.stringify(key.tags ?? []),
      options: key.options ? JSON.stringify(key.options) : null, plural: key.plural ? 1 : 0,
      apply: key.apply === "next_launch" ? "next_launch" : "instant", value: JSON.stringify(key.value), deprecated: key.deprecated ? 1 : 0,
    });
    for (const rule of SAMPLE_RULES[name] ?? []) {
      rules.push({
        id: randomId(), keyId: id, platforms: JSON.stringify(rule.platforms ?? []), minVersion: rule.minVersion ?? null,
        countries: JSON.stringify(rule.countries ?? []), rollout: rule.rollout ?? null, value: JSON.stringify(rule.value),
      });
    }
  }
  const field = (name: string) => `json_extract(j.value, '$.${name}')`;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO apps (id, name, languages, default_language, tag_colors, created_at, updated_at, workspace_id) VALUES (?, 'Shop', ?, ?, ?, ?, ?, ?)")
      .bind(appId, JSON.stringify(fixture.languages), fixture.defaultLanguage, JSON.stringify({ home: "teal", cart: "blue", theme: "orange" }), now, now, workspaceId),
    env.DB.prepare("INSERT INTO environments (app_id, name, token) VALUES (?1, 'test', ?2), (?1, 'live', ?3)").bind(appId, newToken("test"), newToken("live")),
    env.DB.prepare(`INSERT INTO assets (app_id, id, name, content_type, size, created_at)
                    VALUES (?1, ?2, 'banner-1.png', 'image/png', ?3, ?8), (?1, ?4, 'banner-2.png', 'image/png', ?5, ?8), (?1, ?6, 'banner-3.png', 'image/png', ?7, ?8)`)
      .bind(appId, ...[...SAMPLE_IMAGES].flatMap(([id, bytes]) => [id, bytes.byteLength]), now),
    env.DB.prepare(
      `INSERT INTO keys (id, app_id, name, type, description, tags, options, plural, apply, value, deprecated, created_at, updated_at)
       SELECT ${field("id")}, ?1, ${["name", "type", "description", "tags", "options", "plural", "apply", "value", "deprecated"].map(field).join(", ")}, ?2, ?2
       FROM json_each(?3) AS j`,
    ).bind(appId, now, JSON.stringify(keys)),
    env.DB.prepare(
      `INSERT INTO overrides (id, key_id, app_id, platforms, min_version, max_version, min_build, max_build, countries, rollout, value, created_at, updated_at)
       SELECT ${field("id")}, ${field("keyId")}, ?1, ${field("platforms")}, ${field("minVersion")}, NULL, NULL, NULL,
              ${field("countries")}, ${field("rollout")}, ${field("value")}, ?2, ?2
       FROM json_each(?3) AS j`,
    ).bind(appId, now, JSON.stringify(rules)),
    env.DB.prepare("INSERT INTO activity (app_id, user_name, action, subject, at) VALUES (?, ?, 'made the Shop sample', '', ?)").bind(appId, by, now),
  ]);

  // Publish it to Test, so the live preview (and a connected test app) has values right away.
  const { snapshot } = await loadDraft(env.DB, appId);
  const releaseId = randomId();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO releases (id, app_id, number, snapshot, hash, note, created_by, created_at) VALUES (?, ?, 1, ?, ?, 'The Shop sample', ?, ?)")
      .bind(releaseId, appId, JSON.stringify(snapshot), await snapshotHash(snapshot), by, now),
    env.DB.prepare("UPDATE environments SET release_id = ?, published_at = ?, published_by = ? WHERE app_id = ? AND name = 'test'").bind(releaseId, now, by, appId),
    env.DB.prepare("INSERT INTO activity (app_id, user_name, action, subject, at) VALUES (?, ?, 'published release 1 to Test', '', ?)").bind(appId, by, now + 1),
    env.DB.prepare("UPDATE workspaces SET sample_app_id = ? WHERE id = ?").bind(appId, workspaceId),
  ]);
  return appId;
}

// ---------- deleting ----------

/**
 * Deletes the demo workspaces that `which` selects (SQL selecting workspace ids, with ?1, ?2… for `binds`): their
 * people (with their AI keys), their apps (with keys, rules, releases, images, activity and secret keys) and every
 * image file no other app uses. Seven queries however many demos go, so the hourly job fits the free plan (50 a
 * request). Returns how many workspaces were deleted.
 */
async function deleteDemos(env: Env, which: string, binds: unknown[]): Promise<number> {
  const doomed = `SELECT id FROM workspaces WHERE kind = 'demo' AND id IN (${which})`;
  const used = await env.DB.prepare(`SELECT DISTINCT s.id FROM assets s JOIN apps a ON a.id = s.app_id WHERE a.workspace_id IN (${doomed})`)
    .bind(...binds).all<{ id: string }>();
  const results = await env.DB.batch([
    // Children first: environments point at releases. The rest goes with its app or person (ON DELETE CASCADE).
    env.DB.prepare(`DELETE FROM environments WHERE app_id IN (SELECT id FROM apps WHERE workspace_id IN (${doomed}))`).bind(...binds),
    env.DB.prepare(`DELETE FROM apps WHERE workspace_id IN (${doomed})`).bind(...binds),
    env.DB.prepare(`DELETE FROM users WHERE workspace_id IN (${doomed})`).bind(...binds),
    env.DB.prepare(`DELETE FROM workspaces WHERE id IN (${doomed})`).bind(...binds),
    // Asked after the deletes, in the same transaction: images that no app uses anymore.
    env.DB.prepare("SELECT value AS id FROM json_each(?) WHERE value NOT IN (SELECT id FROM assets)").bind(JSON.stringify(used.results.map((r) => r.id))),
  ]);
  await deleteImages(env, (results[4].results as { id: string }[]).map((r) => r.id));
  return results[3].meta.changes ?? 0;
}

/** Deletes one workspace (a demo) with everything in it. */
export async function deleteWorkspace(env: Env, workspaceId: string): Promise<void> {
  await deleteDemos(env, "SELECT ?1", [workspaceId]);
}

/** The hourly job's first part: deletes every demo whose week is over, and old sign-up records. */
export async function deleteExpiredDemos(env: Env, now = Date.now()): Promise<number> {
  if (!isDemo(env)) return 0;
  const deleted = await deleteDemos(env, "SELECT id FROM workspaces WHERE kind = 'demo' AND expires_at <= ?1", [now]);
  await env.DB.prepare("DELETE FROM demo_signups WHERE at < ?").bind(now - DAY).run();
  return deleted;
}

/**
 * The hourly job's second part: makes room when the demo server gets full (roomPlan). The oldest demos go first,
 * and never one less than a day old: someone who just signed up keeps their demo. Returns how many were deleted.
 */
export async function makeRoom(env: Env, now = Date.now()): Promise<number> {
  if (!isDemo(env)) return 0;
  const counted = await env.DB.prepare(
    "SELECT COUNT(*) AS demos, (SELECT value FROM demo_state WHERE key = 'room_mark') AS mark FROM workspaces WHERE kind = 'demo'",
  ).all<{ demos: number; mark: string | null }>();
  const row = counted.results[0];
  const plan = roomPlan({
    demos: row?.demos ?? 0,
    maxDemos: Number(env.MAX_DEMOS) || DEFAULT_MAX_DEMOS,
    size: Number(counted.meta.size_after) || 0,
    maxSize: (Number(env.DEMO_DB_MB) || DEFAULT_DB_MB) * 1_000_000,
    mark: Number(row?.mark) || 0,
  });
  const deleted = plan.remove > 0
    ? await deleteDemos(env, "SELECT id FROM workspaces WHERE kind = 'demo' AND created_at < ?1 ORDER BY created_at LIMIT ?2", [now - DAY, plan.remove])
    : 0;
  if (plan.mark !== (Number(row?.mark) || 0)) {
    await env.DB.prepare("INSERT INTO demo_state (key, value) VALUES ('room_mark', ?1) ON CONFLICT(key) DO UPDATE SET value = ?1").bind(String(plan.mark)).run();
  }
  return deleted;
}
