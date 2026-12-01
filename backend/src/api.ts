// The panel's API. Every route needs a signed-in user, except session, setup and login.
import { can, clearCookie, currentUser, hashPassword, makeCookie, passwordProblem, recordFailure, tooManyFailures, verifyPassword, type User } from "./auth.ts";
import type { Env } from "./client.ts";
import { imageBytes, putImage } from "./files.ts";
import { HttpError, json, newToken, randomId, readJson, sha256Hex } from "./http.ts";
import { buildPayload, compareVersions, overrideMatches } from "./resolve.ts";
import { diff, keyFromRows, loadDraft, overrideFromRow, snapshotHash, type KeyRow, type OverrideRow } from "./snapshot.ts";
import { ImportError, exportTexts, importTexts, detectFormat, languageFromFilename, FORMATS, PER_LANGUAGE_FORMATS, type ExportedFile, type Format, type TextEntry, type TextKey } from "./strings.ts";
import { ENVIRONMENTS, PLATFORMS, ROLES, type Environment, type KeyType, type Platform, type Role, type Snapshot } from "./types.ts";
import * as check from "./validate.ts";
import { ApiError, extraRoutes, handleServerRequest, hasText, keyHint, load, newSecretKey } from "./server.ts";
import {
  DEMO_LIMITS, checkAppLimit, checkImageUpload, checkKeyLimit, checkLanguageLimit, checkReleaseLimit, checkRuleLimit, checkStorage, countLimit,
  demoInfo, isDemo, signUp, workspaceInfo,
} from "./demo.ts";

type Context = { request: Request; env: Env; url: URL; secret: string; secure: boolean };
type Handler = (context: Context, user: User, params: string[]) => Promise<Response>;

type AppRow = { id: string; name: string; languages: string; default_language: string; tag_colors: string; created_at: number; updated_at: number };

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

// ---------- helpers ----------

function deny(message: string): never {
  throw new HttpError(403, message);
}

function bad(message: string): never {
  throw new HttpError(400, message);
}

/** An app in the person's workspace. Any other app (another workspace's) answers "doesn't exist", like a wrong id. */
async function getApp(env: Env, appId: string, user: User): Promise<AppRow> {
  const app = await env.DB.prepare("SELECT * FROM apps WHERE id = ? AND workspace_id = ?").bind(appId, user.workspace_id).first<AppRow>();
  if (!app) throw new HttpError(404, "That app doesn't exist anymore.");
  return app;
}

async function logActivity(env: Env, appId: string, user: User, action: string, subject = ""): Promise<void> {
  await env.DB.prepare("INSERT INTO activity (app_id, user_name, action, subject, at, via, ai_key_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(appId, user.name, action, subject, Date.now(), user.via ?? null, user.aiKeyId ?? null).run();
}

/** A change by an AI tool marks the key "by AI"; a person's change clears the mark (they looked at it). */
const aiMark = (user: User) => (user.via ? Date.now() : null);

function clientKey(url: URL, token: string): string {
  return `${url.protocol}//${token}@${url.host}`;
}

async function assetIds(env: Env, appId: string): Promise<Set<string>> {
  const rows = await env.DB.prepare("SELECT id FROM assets WHERE app_id = ?").bind(appId).all<{ id: string }>();
  return new Set(rows.results.map((r) => r.id));
}

async function valueContext(env: Env, app: AppRow, key: { type: KeyType; plural: boolean; options: string[] | null }, partial: boolean): Promise<check.ValueContext> {
  const assets = key.type === "image" ? await assetIds(env, app.id) : new Set<string>();
  return {
    languages: JSON.parse(app.languages),
    defaultLanguage: app.default_language,
    plural: key.plural,
    options: key.options,
    partial,
    assetExists: (id) => assets.has(id),
  };
}

function keyJson(row: KeyRow, overrides: OverrideRow[]) {
  const key = keyFromRows(row, overrides);
  return {
    id: row.id,
    ...key,
    released: row.released === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    aiChangedAt: row.ai_changed_at ?? null,
  };
}

async function releaseSnapshot(env: Env, releaseId: string | null): Promise<Snapshot | null> {
  if (!releaseId) return null;
  const row = await env.DB.prepare("SELECT snapshot FROM releases WHERE id = ?").bind(releaseId).first<{ snapshot: string }>();
  return row ? (JSON.parse(row.snapshot) as Snapshot) : null;
}

type EnvironmentRow = { name: Environment; token: string; release_id: string | null; published_at: number | null; published_by: string | null; number: number | null };

async function environments(env: Env, appId: string): Promise<EnvironmentRow[]> {
  const rows = await env.DB.prepare(
    `SELECT e.name, e.token, e.release_id, e.published_at, e.published_by, r.number
       FROM environments e LEFT JOIN releases r ON r.id = e.release_id WHERE e.app_id = ?`,
  ).bind(appId).all<EnvironmentRow>();
  return rows.results;
}

// ---------- session ----------

async function sessionOrSetup(context: Context): Promise<Response> {
  const { env } = context;
  const user = await currentUser(context.request, env.DB, context.secret);
  if (user) return json({ user: { id: user.id, name: user.name, email: user.email, role: user.role }, workspace: await workspaceInfo(env, user) });
  // The demo server has no setup: people sign up (demo.ts).
  if (isDemo(env)) return json({ user: null, setupNeeded: false, demo: demoInfo(env) });
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE workspace_id = 'main'").first<{ n: number }>();
  return json({ user: null, setupNeeded: (count?.n ?? 0) === 0 });
}

function emailOf(raw: unknown): string {
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) bad("Enter a valid email address.");
  return email;
}

function nameOf(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name || name.length > 80) bad("Enter a name (up to 80 characters).");
  return name;
}

async function setup(context: Context): Promise<Response> {
  const { env } = context;
  if (isDemo(env)) throw new HttpError(404, "This is the demo server: sign up instead.");
  const body = await readJson(context.request);
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE workspace_id = 'main'").first<{ n: number }>();
  if ((count?.n ?? 0) > 0) throw new HttpError(409, "Setup is already done. Sign in instead.");
  const problem = passwordProblem(body.password);
  if (problem) bad(problem);
  const user: User = { id: randomId(), email: emailOf(body.email), name: nameOf(body.name), role: "admin", session_epoch: 1, workspace_id: "main" };
  await env.DB.prepare("INSERT INTO users (id, email, name, role, password, created_at, last_login_at) VALUES (?, ?, ?, 'admin', ?, ?, ?)")
    .bind(user.id, user.email, user.name, await hashPassword(String(body.password), context.secret), Date.now(), Date.now()).run();
  return json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } }, 200, {
    "Set-Cookie": await makeCookie(user, context.secret, context.secure),
  });
}

async function login(context: Context): Promise<Response> {
  const { env, request } = context;
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  if (await tooManyFailures(env.DB, ip)) throw new HttpError(429, "Too many wrong passwords. Try again in 15 minutes.");
  const body = await readJson(request);
  // The email, or on the demo server the username (stored in the same column).
  const email = typeof (body.email ?? body.username) === "string" ? String(body.email ?? body.username).trim().toLowerCase() : "";
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.session_epoch, u.workspace_id, u.password, w.expires_at
       FROM users u JOIN workspaces w ON w.id = u.workspace_id WHERE u.email = ?`,
  ).bind(email).first<User & { password: string; expires_at: number | null }>();
  const ok = row ? await verifyPassword(String(body.password ?? ""), row.password, context.secret) : false;
  if (!row || !ok) {
    await recordFailure(env.DB, ip);
    throw new HttpError(401, isDemo(env) ? "Wrong username or password." : "Wrong email or password.");
  }
  if (row.expires_at != null && row.expires_at <= Date.now()) {
    throw new HttpError(401, "This demo has ended, and everything in it was deleted. Sign up again for a new one.");
  }
  await env.DB.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").bind(Date.now(), row.id).run();
  return json({ user: { id: row.id, name: row.name, email: row.email, role: row.role } }, 200, {
    "Set-Cookie": await makeCookie(row, context.secret, context.secure),
  });
}

const changeOwnPassword: Handler = async (context, user) => {
  const body = await readJson(context.request);
  const row = await context.env.DB.prepare("SELECT password FROM users WHERE id = ?").bind(user.id).first<{ password: string }>();
  if (!row || !(await verifyPassword(String(body.current ?? ""), row.password, context.secret))) bad("Your current password is wrong.");
  const problem = passwordProblem(body.password);
  if (problem) bad(problem);
  const epoch = user.session_epoch + 1;
  await context.env.DB.prepare("UPDATE users SET password = ?, session_epoch = ? WHERE id = ?")
    .bind(await hashPassword(String(body.password), context.secret), epoch, user.id).run();
  // Other devices are signed out; this one gets a fresh cookie.
  return json({ ok: true }, 200, { "Set-Cookie": await makeCookie({ ...user, session_epoch: epoch }, context.secret, context.secure) });
};

// ---------- people ----------

const listUsers: Handler = async ({ env }, user) => {
  if (!can.manageUsers(user.role)) deny("Only admins can manage people.");
  const rows = await env.DB.prepare("SELECT id, email, name, role, created_at, last_login_at FROM users WHERE workspace_id = ? ORDER BY name COLLATE NOCASE")
    .bind(user.workspace_id).all();
  return json({ users: rows.results });
};

function roleOf(raw: unknown): Role {
  if (!ROLES.includes(raw as Role)) bad("Pick a role: admin, developer or editor.");
  return raw as Role;
}

const createUser: Handler = async (context, user) => {
  if (!can.manageUsers(user.role)) deny("Only admins can add people.");
  if (isDemo(context.env)) deny("The demo is for one person. Host SkipUpdate yourself to add your team.");
  const body = await readJson(context.request);
  const problem = passwordProblem(body.password);
  if (problem) bad(problem);
  const email = emailOf(body.email);
  const exists = await context.env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(email).first();
  if (exists) bad("Someone with that email is already here.");
  const id = randomId();
  await context.env.DB.prepare("INSERT INTO users (id, email, name, role, password, created_at, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, email, nameOf(body.name), roleOf(body.role), await hashPassword(String(body.password), context.secret), Date.now(), user.workspace_id).run();
  return json({ id }, 201);
};

async function adminCount(env: Env, workspaceId: string): Promise<number> {
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND workspace_id = ?").bind(workspaceId).first<{ n: number }>())?.n ?? 0;
}

const updateUser: Handler = async (context, user, [id]) => {
  if (!can.manageUsers(user.role)) deny("Only admins can change people.");
  const body = await readJson(context.request);
  const target = await context.env.DB.prepare("SELECT id, role, session_epoch FROM users WHERE id = ? AND workspace_id = ?")
    .bind(id, user.workspace_id).first<{ id: string; role: Role; session_epoch: number }>();
  if (!target) throw new HttpError(404, "That person isn't here anymore.");
  const updates: string[] = [];
  const values: unknown[] = [];
  if (body.name !== undefined) { updates.push("name = ?"); values.push(nameOf(body.name)); }
  if (body.role !== undefined) {
    const role = roleOf(body.role);
    if (target.role === "admin" && role !== "admin" && (await adminCount(context.env, user.workspace_id)) <= 1) bad("Keep at least one admin.");
    updates.push("role = ?"); values.push(role);
  }
  if (body.password !== undefined) {
    const problem = passwordProblem(body.password);
    if (problem) bad(problem);
    updates.push("password = ?", "session_epoch = ?");
    values.push(await hashPassword(String(body.password), context.secret), target.session_epoch + 1);
  }
  if (!updates.length) bad("Nothing to change.");
  await context.env.DB.prepare(`UPDATE users SET ${updates.join(", ")} WHERE id = ? AND workspace_id = ?`).bind(...values, id, user.workspace_id).run();
  return json({ ok: true });
};

const deleteUser: Handler = async ({ env }, user, [id]) => {
  if (!can.manageUsers(user.role)) deny("Only admins can remove people.");
  if (id === user.id) bad("You can't remove yourself.");
  const result = await env.DB.prepare("DELETE FROM users WHERE id = ? AND workspace_id = ?").bind(id, user.workspace_id).run();
  if (!result.meta.changes) throw new HttpError(404, "That person isn't here anymore.");
  return json({ ok: true });
};

// ---------- apps ----------

const listApps: Handler = async ({ env }, user) => {
  const rows = await env.DB.prepare(
    `SELECT a.id, a.name, a.languages, a.default_language,
            (SELECT COUNT(*) FROM keys k WHERE k.app_id = a.id) AS key_count,
            (SELECT r.number FROM environments e JOIN releases r ON r.id = e.release_id WHERE e.app_id = a.id AND e.name = 'live') AS live_release,
            (SELECT r.number FROM environments e JOIN releases r ON r.id = e.release_id WHERE e.app_id = a.id AND e.name = 'test') AS test_release
       FROM apps a WHERE a.workspace_id = ? ORDER BY a.name COLLATE NOCASE`,
  ).bind(user.workspace_id).all<{ id: string; name: string; languages: string; default_language: string; key_count: number; live_release: number | null; test_release: number | null }>();
  return json({
    apps: rows.results.map((r) => ({
      id: r.id, name: r.name, languages: JSON.parse(r.languages), defaultLanguage: r.default_language,
      keyCount: r.key_count, liveRelease: r.live_release, testRelease: r.test_release,
    })),
  });
};

function appName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name || name.length > 60) bad("Give the app a name (up to 60 characters).");
  return name;
}

const createApp: Handler = async (context, user) => {
  if (!can.manageApps(user.role)) deny("Only admins can add apps.");
  const body = await readJson(context.request);
  const languages = check.languages(body.languages ?? ["en"]);
  const defaultLanguage = check.language(body.defaultLanguage ?? languages[0]);
  if (!languages.includes(defaultLanguage)) bad("The main language must be one of the app's languages.");
  await checkAppLimit(context.env, user);
  checkLanguageLimit(context.env, languages);
  const id = randomId(8);
  const now = Date.now();
  await context.env.DB.batch([
    context.env.DB.prepare("INSERT INTO apps (id, name, languages, default_language, created_at, updated_at, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(id, appName(body.name), JSON.stringify(languages), defaultLanguage, now, now, user.workspace_id),
    context.env.DB.prepare("INSERT INTO environments (app_id, name, token) VALUES (?, 'test', ?)").bind(id, newToken("test")),
    context.env.DB.prepare("INSERT INTO environments (app_id, name, token) VALUES (?, 'live', ?)").bind(id, newToken("live")),
  ]);
  await logActivity(context.env, id, user, "created the app");
  return json({ id }, 201);
};

const getAppDetail: Handler = async (context, user, [appId]) => {
  const { env, url } = context;
  const app = await getApp(env, appId, user);
  const [{ snapshot }, envs] = await Promise.all([loadDraft(env.DB, appId), environments(env, appId)]);
  const result: Record<string, unknown> = {};
  for (const environment of envs) {
    const released = await releaseSnapshot(env, environment.release_id);
    const { changes, settingsChanged } = diff(snapshot, released);
    result[environment.name] = {
      key: clientKey(url, environment.token),
      release: environment.number == null ? null : { number: environment.number, publishedAt: environment.published_at, publishedBy: environment.published_by },
      changes: changes.length + (settingsChanged ? 1 : 0),
    };
  }
  return json({
    app: { id: app.id, name: app.name, languages: JSON.parse(app.languages), defaultLanguage: app.default_language, tagColors: JSON.parse(app.tag_colors || "{}") },
    tagPalette: check.TAG_COLORS,
    environments: result,
    can: {
      manageKeys: can.manageKeys(user.role),
      editSettings: can.editSettings(user.role),
      manageApps: can.manageApps(user.role),
      manageTokens: can.manageTokens(user.role),
      manageUsers: can.manageUsers(user.role),
    },
  });
};

const updateApp: Handler = async (context, user, [appId]) => {
  if (!can.editSettings(user.role)) deny("Only developers and admins can change app settings.");
  const { env } = context;
  const app = await getApp(env, appId, user);
  const body = await readJson(context.request);
  const name = body.name !== undefined ? appName(body.name) : app.name;
  const languages = body.languages !== undefined ? check.languages(body.languages) : (JSON.parse(app.languages) as string[]);
  const defaultLanguage = body.defaultLanguage !== undefined ? check.language(body.defaultLanguage) : app.default_language;
  if (!languages.includes(defaultLanguage)) bad("The main language must be one of the app's languages.");
  checkLanguageLimit(env, languages);
  const removed = (JSON.parse(app.languages) as string[]).filter((l) => !languages.includes(l));
  const statements = [
    env.DB.prepare("UPDATE apps SET name = ?, languages = ?, default_language = ?, updated_at = ? WHERE id = ?")
      .bind(name, JSON.stringify(languages), defaultLanguage, Date.now(), appId),
  ];
  if (removed.length) {
    // Drop texts in removed languages, so apps never get a language the app no longer has.
    const keys = await env.DB.prepare("SELECT id, value FROM keys WHERE app_id = ? AND type = 'text'").bind(appId).all<{ id: string; value: string }>();
    for (const key of keys.results) {
      const value = JSON.parse(key.value) as Record<string, unknown>;
      for (const lang of removed) delete value[lang];
      statements.push(env.DB.prepare("UPDATE keys SET value = ? WHERE id = ?").bind(JSON.stringify(value), key.id));
    }
    const overrides = await env.DB.prepare(
      "SELECT o.id, o.value FROM overrides o JOIN keys k ON k.id = o.key_id WHERE o.app_id = ? AND k.type = 'text'",
    ).bind(appId).all<{ id: string; value: string }>();
    for (const override of overrides.results) {
      const value = JSON.parse(override.value) as Record<string, unknown>;
      for (const lang of removed) delete value[lang];
      statements.push(Object.keys(value).length
        ? env.DB.prepare("UPDATE overrides SET value = ? WHERE id = ?").bind(JSON.stringify(value), override.id)
        : env.DB.prepare("DELETE FROM overrides WHERE id = ?").bind(override.id));
    }
  }
  await env.DB.batch(statements);
  await logActivity(env, appId, user, "changed the app settings");
  return json({ ok: true });
};

/** Sets the color of one tag. Anyone who can tag keys can color tags. */
const setTagColor: Handler = async (context, user, [appId]) => {
  const { env } = context;
  const app = await getApp(env, appId, user);
  const body = await readJson(context.request);
  const [tag] = check.tags([body.tag]);
  if (!tag) bad("Name the tag.");
  const colors = JSON.parse(app.tag_colors || "{}") as Record<string, string>;
  colors[tag] = check.tagColor(body.color);
  await env.DB.prepare("UPDATE apps SET tag_colors = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(colors), Date.now(), appId).run();
  await logActivity(env, appId, user, `colored the tag #${tag}`, colors[tag]);
  return json({ tagColors: colors });
};

const deleteApp: Handler = async (context, user, [appId]) => {
  if (!can.manageApps(user.role)) deny("Only admins can delete apps.");
  const app = await getApp(context.env, appId, user);
  const body = await readJson(context.request);
  if (body.confirm !== app.name) bad(`Type the app's name, ${app.name}, to delete it.`);
  // Children first: environments point at releases.
  await context.env.DB.batch([
    context.env.DB.prepare("DELETE FROM environments WHERE app_id = ?").bind(appId),
    context.env.DB.prepare("DELETE FROM apps WHERE id = ?").bind(appId),
  ]);
  return json({ ok: true });
};

// ---------- keys ----------

async function keyRows(env: Env, appId: string): Promise<{ keys: KeyRow[]; overrides: OverrideRow[] }> {
  const [keys, overrides] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM keys WHERE app_id = ? ORDER BY name").bind(appId),
    env.DB.prepare("SELECT * FROM overrides WHERE app_id = ?").bind(appId),
  ]);
  return { keys: keys.results as KeyRow[], overrides: overrides.results as OverrideRow[] };
}

const listKeys: Handler = async ({ env }, user, [appId]) => {
  await getApp(env, appId, user);
  const [{ keys, overrides }, { snapshot }, envs] = await Promise.all([keyRows(env, appId), loadDraft(env.DB, appId), environments(env, appId)]);
  const changed: Record<string, string[]> = {};
  for (const environment of envs) {
    changed[environment.name] = diff(snapshot, await releaseSnapshot(env, environment.release_id)).changes.map((c) => c.name);
  }
  return json({ keys: keys.map((row) => keyJson(row, overrides)), changed });
};

async function getKey(env: Env, appId: string, keyId: string): Promise<KeyRow> {
  const row = await env.DB.prepare("SELECT * FROM keys WHERE id = ? AND app_id = ?").bind(keyId, appId).first<KeyRow>();
  if (!row) throw new HttpError(404, "That key doesn't exist anymore.");
  return row;
}

const createKey: Handler = async (context, user, [appId]) => {
  if (!can.manageKeys(user.role)) deny("Only developers and admins can add keys. Ask one to add it, then you can fill in the values.");
  const { env } = context;
  const app = await getApp(env, appId, user);
  const body = await readJson(context.request);
  const name = check.keyName(body.name);
  const type = check.keyType(body.type);
  const plural = type === "text" && body.plural === true;
  const options = type === "enum" ? check.options(body.options) : null;
  const apply = body.apply === "next_launch" ? "next_launch" : "instant";
  const value = check.value(type, body.value, await valueContext(env, app, { type, plural, options }, false));
  const exists = await env.DB.prepare("SELECT 1 FROM keys WHERE app_id = ? AND name = ?").bind(appId, name).first();
  if (exists) bad(`${name} already exists in this app.`);
  await checkKeyLimit(env, appId);
  await checkStorage(env, appId);
  const id = randomId();
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO keys (id, app_id, name, type, description, tags, options, plural, apply, value, created_at, updated_at, ai_changed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, appId, name, type, check.description(body.description), JSON.stringify(check.tags(body.tags)),
    options ? JSON.stringify(options) : null, plural ? 1 : 0, apply, JSON.stringify(value), now, now, aiMark(user)).run();
  await logActivity(env, appId, user, "added", name);
  return json({ id }, 201);
};

const updateKey: Handler = async (context, user, [appId, keyId]) => {
  const { env } = context;
  const app = await getApp(env, appId, user);
  const row = await getKey(env, appId, keyId);
  await checkStorage(env, appId);
  const body = await readJson(context.request);
  const developer = can.manageKeys(user.role);
  const needsDeveloper = ["name", "type", "options", "plural", "apply", "deprecated"].filter((f) => body[f] !== undefined);
  if (needsDeveloper.length && !developer) deny("Only developers and admins can change the name, type or behavior of a key. You can change its values, description and tags.");

  let name = row.name;
  let type = row.type;
  let plural = row.plural === 1;
  let options: string[] | null = row.options ? JSON.parse(row.options) : null;
  const typeChanging = body.type !== undefined && body.type !== row.type;
  const pluralChanging = body.plural !== undefined && (body.plural === true) !== plural;

  if (body.name !== undefined && check.keyName(body.name) !== row.name) {
    if (row.released) bad("This key is in a Live release, so apps already use its name. Deprecate it and add a new key instead.");
    name = check.keyName(body.name);
    const exists = await env.DB.prepare("SELECT 1 FROM keys WHERE app_id = ? AND name = ?").bind(appId, name).first();
    if (exists) bad(`${name} already exists in this app.`);
  }
  if (typeChanging || pluralChanging) {
    if (row.released) bad("This key is in a Live release, so its type is locked. Deprecate it and add a new key instead.");
    if (body.value === undefined) bad("Changing the type needs a new value.");
  }
  if (body.type !== undefined) type = check.keyType(body.type);
  plural = type === "text" && (body.plural !== undefined ? body.plural === true : plural);
  if (type === "enum") {
    if (body.options !== undefined) options = check.options(body.options);
    if (!options) bad("A choice needs options.");
  } else options = null;

  const context2 = await valueContext(env, app, { type, plural, options }, false);
  const value = body.value !== undefined ? check.value(type, body.value, context2) : JSON.parse(row.value);
  if (body.value === undefined && type === "enum" && !options!.includes(value as string)) bad("The current value isn't one of the options anymore. Pick a new value.");

  const statements = [
    env.DB.prepare(
      `UPDATE keys SET name = ?, type = ?, plural = ?, options = ?, apply = ?, deprecated = ?, description = ?, tags = ?, value = ?, updated_at = ?,
              ai_changed_at = ? WHERE id = ?`,
    ).bind(
      name, type, plural ? 1 : 0, options ? JSON.stringify(options) : null,
      body.apply !== undefined ? (body.apply === "next_launch" ? "next_launch" : "instant") : row.apply,
      body.deprecated !== undefined ? (body.deprecated ? 1 : 0) : row.deprecated,
      body.description !== undefined ? check.description(body.description) : row.description,
      body.tags !== undefined ? JSON.stringify(check.tags(body.tags)) : row.tags,
      JSON.stringify(value), Date.now(), aiMark(user), keyId,
    ),
  ];
  if (typeChanging || pluralChanging) {
    // Old overrides hold values of the old type.
    statements.push(env.DB.prepare("DELETE FROM overrides WHERE key_id = ?").bind(keyId));
  } else if (type === "enum" && body.options !== undefined) {
    // Overrides with an option that no longer exists would never be valid again.
    const rows = await env.DB.prepare("SELECT id, value FROM overrides WHERE key_id = ?").bind(keyId).all<{ id: string; value: string }>();
    for (const o of rows.results) if (!options!.includes(JSON.parse(o.value))) statements.push(env.DB.prepare("DELETE FROM overrides WHERE id = ?").bind(o.id));
  }
  await env.DB.batch(statements);
  await logActivity(env, appId, user, body.deprecated === true ? "deprecated" : "changed", name);
  return json({ ok: true });
};

const deleteKey: Handler = async ({ env }, user, [appId, keyId]) => {
  if (!can.manageKeys(user.role)) deny("Only developers and admins can delete keys.");
  const row = await getKey(env, appId, keyId);
  if (row.released) bad("This key is in a Live release, and older app versions may use it. Deprecate it instead.");
  await env.DB.prepare("DELETE FROM keys WHERE id = ?").bind(keyId).run();
  await logActivity(env, appId, user, "deleted", row.name);
  return json({ ok: true });
};

// ---------- overrides ----------

async function overrideInput(context: Context, app: AppRow, key: KeyRow, body: Record<string, unknown>) {
  const conditions = check.conditions(body, compareVersions);
  const value = check.value(key.type, body.value, await valueContext(context.env, app, {
    type: key.type, plural: key.plural === 1, options: key.options ? JSON.parse(key.options) : null,
  }, true));
  return { conditions, value };
}

const createOverride: Handler = async (context, user, [appId, keyId]) => {
  const { env } = context;
  const app = await getApp(env, appId, user);
  const key = await getKey(env, appId, keyId);
  await checkRuleLimit(env, keyId);
  await checkStorage(env, appId);
  const { conditions, value } = await overrideInput(context, app, key, await readJson(context.request));
  const id = randomId();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO overrides (id, key_id, app_id, platforms, min_version, max_version, min_build, max_build, countries, rollout, value, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, keyId, appId, JSON.stringify(conditions.platforms), conditions.minVersion, conditions.maxVersion,
      conditions.minBuild, conditions.maxBuild, JSON.stringify(conditions.countries), conditions.rollout, JSON.stringify(value), now, now),
    env.DB.prepare("UPDATE keys SET updated_at = ?, ai_changed_at = ? WHERE id = ?").bind(now, aiMark(user), keyId),
  ]);
  await logActivity(env, appId, user, "added an override to", key.name);
  return json({ id }, 201);
};

async function getOverride(env: Env, appId: string, overrideId: string): Promise<{ row: OverrideRow; key: KeyRow }> {
  const row = await env.DB.prepare("SELECT * FROM overrides WHERE id = ? AND app_id = ?").bind(overrideId, appId).first<OverrideRow>();
  if (!row) throw new HttpError(404, "That override doesn't exist anymore.");
  return { row, key: await getKey(env, appId, row.key_id) };
}

const updateOverride: Handler = async (context, user, [appId, overrideId]) => {
  const { env } = context;
  const app = await getApp(env, appId, user);
  const { row, key } = await getOverride(env, appId, overrideId);
  await checkStorage(env, appId);
  const current = overrideFromRow(row);
  const body = await readJson(context.request);
  const { conditions, value } = await overrideInput(context, app, key, { ...current, ...body });
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE overrides SET platforms = ?, min_version = ?, max_version = ?, min_build = ?, max_build = ?, countries = ?, rollout = ?, value = ?, updated_at = ? WHERE id = ?",
    ).bind(JSON.stringify(conditions.platforms), conditions.minVersion, conditions.maxVersion, conditions.minBuild,
      conditions.maxBuild, JSON.stringify(conditions.countries), conditions.rollout, JSON.stringify(value), Date.now(), overrideId),
    env.DB.prepare("UPDATE keys SET updated_at = ?, ai_changed_at = ? WHERE id = ?").bind(Date.now(), aiMark(user), key.id),
  ]);
  await logActivity(env, appId, user, "changed an override of", key.name);
  return json({ ok: true });
};

const deleteOverride: Handler = async ({ env }, user, [appId, overrideId]) => {
  const { key } = await getOverride(env, appId, overrideId);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM overrides WHERE id = ?").bind(overrideId),
    env.DB.prepare("UPDATE keys SET updated_at = ?, ai_changed_at = ? WHERE id = ?").bind(Date.now(), aiMark(user), key.id),
  ]);
  await logActivity(env, appId, user, "removed an override from", key.name);
  return json({ ok: true });
};

// ---------- preview, changes, publishing ----------

const preview: Handler = async ({ env, url }, user, [appId]) => {
  await getApp(env, appId, user);
  const platform = (url.searchParams.get("platform") ?? "ios") as Platform;
  if (!PLATFORMS.includes(platform)) bad("Pick iOS, Android or Web.");
  const version = url.searchParams.get("version") || "0.0.0";
  const build = url.searchParams.get("build") || "0";
  const country = (url.searchParams.get("country") ?? "").trim().toUpperCase();
  // Rollouts in preview: "in" = this person is inside every rollout, anything else = outside all of them.
  const inRollout = url.searchParams.get("rollout") === "in";
  const source = url.searchParams.get("source") ?? "draft";
  let snapshot: Snapshot | null;
  let release = 0;
  if (source === "draft") snapshot = (await loadDraft(env.DB, appId)).snapshot;
  else {
    const environment = (await environments(env, appId)).find((e) => e.name === source);
    snapshot = await releaseSnapshot(env, environment?.release_id ?? null);
    release = environment?.number ?? 0;
  }
  if (!snapshot) return json({ payload: null, winners: {} });
  const request = { platform, version, build, country: /^[A-Z]{2}$/.test(country) ? country : null, inRollout };
  const payload = buildPayload(snapshot, request, { environment: source === "live" ? "live" : "test", release, publishedAt: Date.now() });
  // Which override won for each key (null = the default value).
  const winners: Record<string, string | null> = {};
  for (const key of snapshot.keys) {
    winners[key.name] = key.overrides.find((o) => overrideMatches(o, request, key.name))?.id ?? null;
  }
  return json({ payload, winners });
};

function environmentOf(raw: unknown): Environment {
  if (!ENVIRONMENTS.includes(raw as Environment)) bad("Pick Test or Live.");
  return raw as Environment;
}

/**
 * Everything the publish dialog shows: each changed key before and after, what the environment has now, and which
 * release number publishing makes (an existing one is reused when its content is the same).
 */
const changes: Handler = async ({ env, url }, user, [appId]) => {
  await getApp(env, appId, user);
  const environment = environmentOf(url.searchParams.get("environment") ?? "live");
  const { snapshot } = await loadDraft(env.DB, appId);
  const envs = await environments(env, appId);
  const current = envs.find((e) => e.name === environment);
  const released = await releaseSnapshot(env, current?.release_id ?? null);
  const { changes: list, settingsChanged } = diff(snapshot, released);
  const hash = await snapshotHash(snapshot);
  const hashOf = async (releaseId: string | null | undefined) =>
    releaseId ? (await env.DB.prepare("SELECT hash FROM releases WHERE id = ?").bind(releaseId).first<{ hash: string }>())?.hash ?? null : null;
  let next: { number: number; reused: boolean } | null = null;
  if ((await hashOf(current?.release_id)) !== hash) {
    const same = await env.DB.prepare("SELECT number FROM releases WHERE app_id = ? AND hash = ? ORDER BY number DESC LIMIT 1").bind(appId, hash).first<{ number: number }>();
    const max = (await env.DB.prepare("SELECT MAX(number) AS n FROM releases WHERE app_id = ?").bind(appId).first<{ n: number | null }>())?.n ?? 0;
    next = same ? { number: same.number, reused: true } : { number: max + 1, reused: false };
  }
  const test = envs.find((e) => e.name === "test");
  return json({
    environment,
    current: current?.number == null ? null : { number: current.number, publishedAt: current.published_at, publishedBy: current.published_by },
    next,
    changes: list,
    settingsChanged,
    settings: {
      before: released ? { app: released.app, languages: released.languages, defaultLanguage: released.defaultLanguage } : null,
      after: { app: snapshot.app, languages: snapshot.languages, defaultLanguage: snapshot.defaultLanguage },
    },
    // For Live: whether Test already has exactly these values, so QA could check them.
    testHasDraft: (await hashOf(test?.release_id)) === hash,
    testRelease: test?.number ?? null,
    // Keys an AI tool added or changed that no person has looked at yet.
    aiChanged: (await env.DB.prepare("SELECT name FROM keys WHERE app_id = ? AND ai_changed_at IS NOT NULL").bind(appId).all<{ name: string }>()).results.map((r) => r.name),
  });
};

/** One key as Test and Live have it now, for comparing with the draft. */
const keyEnvironments: Handler = async ({ env }, user, [appId, keyId]) => {
  const row = await getKey(env, appId, keyId);
  const result: Record<string, unknown> = {};
  for (const environment of await environments(env, appId)) {
    const released = await releaseSnapshot(env, environment.release_id);
    result[environment.name] = {
      release: environment.number,
      publishedAt: environment.published_at,
      key: released?.keys.find((k) => k.name === row.name) ?? null,
    };
  }
  return json(result);
};

async function markReleased(env: Env, appId: string, snapshot: Snapshot): Promise<void> {
  await env.DB.prepare("UPDATE keys SET released = 1 WHERE app_id = ?1 AND name IN (SELECT value FROM json_each(?2))")
    .bind(appId, JSON.stringify(snapshot.keys.map((k) => k.name))).run();
}

const publish: Handler = async (context, user, [appId]) => {
  const { env } = context;
  await getApp(env, appId, user);
  const body = await readJson(context.request);
  const environment = environmentOf(body.environment);
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 200) : "";
  const { snapshot } = await loadDraft(env.DB, appId);
  const hash = await snapshotHash(snapshot);
  const current = (await environments(env, appId)).find((e) => e.name === environment);
  if (current?.release_id) {
    const currentHash = await env.DB.prepare("SELECT hash FROM releases WHERE id = ?").bind(current.release_id).first<{ hash: string }>();
    if (currentHash?.hash === hash) bad(`${environment === "live" ? "Live" : "Test"} already has these values. Nothing to publish.`);
  }
  // Reuse a release with exactly the same content (for example Test → Live), so its number stays the same.
  let release = await env.DB.prepare("SELECT id, number FROM releases WHERE app_id = ? AND hash = ? ORDER BY number DESC LIMIT 1")
    .bind(appId, hash).first<{ id: string; number: number }>();
  if (!release) {
    await checkReleaseLimit(env, appId);
    const stored = JSON.stringify(snapshot);
    await checkStorage(env, appId, new TextEncoder().encode(stored).length);
    const next = ((await env.DB.prepare("SELECT MAX(number) AS n FROM releases WHERE app_id = ?").bind(appId).first<{ n: number | null }>())?.n ?? 0) + 1;
    release = { id: randomId(), number: next };
    await env.DB.prepare("INSERT INTO releases (id, app_id, number, snapshot, hash, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(release.id, appId, release.number, stored, hash, note, user.name, Date.now()).run();
  }
  await env.DB.prepare("UPDATE environments SET release_id = ?, published_at = ?, published_by = ? WHERE app_id = ? AND name = ?")
    .bind(release.id, Date.now(), user.name, appId, environment).run();
  if (environment === "live") await markReleased(env, appId, snapshot);
  await env.DB.prepare("UPDATE keys SET ai_changed_at = NULL WHERE app_id = ? AND ai_changed_at IS NOT NULL").bind(appId).run();
  await logActivity(env, appId, user, `published release ${release.number} to ${environment === "live" ? "Live" : "Test"}`);
  return json({ release: release.number });
};

const listReleases: Handler = async ({ env }, user, [appId]) => {
  await getApp(env, appId, user);
  const [rows, envs] = await Promise.all([
    env.DB.prepare("SELECT id, number, note, created_by, created_at, json_array_length(snapshot, '$.keys') AS key_count FROM releases WHERE app_id = ? ORDER BY number DESC LIMIT 100")
      .bind(appId).all<{ id: string; number: number; note: string; created_by: string; created_at: number; key_count: number }>(),
    environments(env, appId),
  ]);
  return json({
    releases: rows.results.map((r) => ({
      id: r.id, number: r.number, note: r.note, createdBy: r.created_by, createdAt: r.created_at, keyCount: r.key_count,
      environments: envs.filter((e) => e.release_id === r.id).map((e) => e.name),
    })),
  });
};

/** Points Test or Live at an existing release: rollback, or promoting what was tested on Test. */
const setRelease: Handler = async (context, user, [appId, environmentName]) => {
  const { env } = context;
  await getApp(env, appId, user);
  const environment = environmentOf(environmentName);
  const body = await readJson(context.request);
  const release = await env.DB.prepare("SELECT id, number, snapshot FROM releases WHERE id = ? AND app_id = ?").bind(String(body.releaseId ?? ""), appId)
    .first<{ id: string; number: number; snapshot: string }>();
  if (!release) throw new HttpError(404, "That release doesn't exist.");
  await env.DB.prepare("UPDATE environments SET release_id = ?, published_at = ?, published_by = ? WHERE app_id = ? AND name = ?")
    .bind(release.id, Date.now(), user.name, appId, environment).run();
  if (environment === "live") await markReleased(env, appId, JSON.parse(release.snapshot));
  await logActivity(env, appId, user, `switched ${environment === "live" ? "Live" : "Test"} to release ${release.number}`);
  return json({ release: release.number });
};

const rotateToken: Handler = async (context, user, [appId, environmentName]) => {
  if (!can.manageTokens(user.role)) deny("Only developers and admins can replace keys.");
  const environment = environmentOf(environmentName);
  await getApp(context.env, appId, user);
  const token = newToken(environment);
  await context.env.DB.prepare("UPDATE environments SET token = ? WHERE app_id = ? AND name = ?").bind(token, appId, environment).run();
  await logActivity(context.env, appId, user, `replaced the ${environment === "live" ? "Live" : "Test"} key`);
  return json({ key: clientKey(context.url, token) });
};

// ---------- images ----------

const listAssets: Handler = async ({ env }, user, [appId]) => {
  await getApp(env, appId, user);
  const rows = await env.DB.prepare("SELECT id, name, content_type, size, created_at FROM assets WHERE app_id = ? ORDER BY created_at DESC").bind(appId).all();
  return json({ assets: rows.results });
};

const uploadAsset: Handler = async (context, user, [appId]) => {
  const { env, request } = context;
  await getApp(env, appId, user);
  const contentType = (request.headers.get("Content-Type") ?? "").split(";")[0].trim();
  const extension = IMAGE_TYPES[contentType];
  if (!extension) bad("Use a PNG, JPEG or WebP image.");
  const declared = Number(request.headers.get("Content-Length") ?? 0);
  if (declared > MAX_IMAGE_BYTES) bad("Images can be up to 5 MB.");
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length === 0) bad("The file is empty.");
  if (bytes.length > MAX_IMAGE_BYTES) bad("Images can be up to 5 MB.");
  const id = `${await sha256Hex(bytes)}.${extension}`;
  checkImageUpload(env, id);
  const name = (decodeURIComponent(request.headers.get("X-File-Name") ?? "") || id).slice(0, 120);
  await putImage(env, id, bytes, contentType);
  await env.DB.prepare("INSERT OR IGNORE INTO assets (app_id, id, name, content_type, size, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(appId, id, name, contentType, bytes.length, Date.now()).run();
  await logActivity(env, appId, user, "uploaded an image", name);
  return json({ id, name, size: bytes.length }, 201);
};

// ---------- import and export ----------

const FORMAT_NAMES = "Excel, CSV, JSON, iOS (.xcstrings, .strings, .stringsdict), Android strings.xml, XLIFF or Flutter ARB";

function formatOf(raw: string | null): Format {
  if (!FORMATS.includes(raw as Format)) bad(`Pick a format: ${FORMAT_NAMES}.`);
  return raw as Format;
}

/**
 * The texts of a snapshot as a file. Query: format, language (one), languages (a list), missing (only texts not
 * translated into that language yet, with the main language as the source), tags. Used by the panel and the server API.
 */
async function exportFromSnapshot(snapshot: Snapshot, params: URLSearchParams): Promise<ExportedFile> {
  const format = formatOf(params.get("format"));
  const ordered = [snapshot.defaultLanguage, ...snapshot.languages.filter((l) => l !== snapshot.defaultLanguage)];
  const known = (code: string | null) => {
    if (code && !snapshot.languages.includes(code)) bad(`${code} isn't one of this app's languages (${snapshot.languages.join(", ")}).`);
    return code || null;
  };
  const missing = known(params.get("missing"));
  let language = known(params.get("language"));
  const picked = (params.get("languages") ?? "").split(",").map((l) => l.trim()).filter(Boolean);
  for (const code of picked) known(code);
  let languages = picked.length ? ordered.filter((l) => picked.includes(l)) : ordered;
  if (missing) {
    languages = ordered.filter((l) => l === snapshot.defaultLanguage || l === missing || languages.includes(l));
    if (!language && PER_LANGUAGE_FORMATS.includes(format)) language = missing;
  }
  const tags = (params.get("tags") ?? params.get("tag") ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  const texts: TextKey[] = snapshot.keys
    .filter((k) => k.type === "text")
    .filter((k) => !tags.length || tags.some((t) => k.tags.includes(t)))
    .filter((k) => !missing || !hasText(k.value, missing))
    .map((k) => ({ name: k.name, description: k.description, tags: k.tags, plural: k.plural, values: k.value as TextKey["values"] }));
  return exportTexts(texts, format, { language, languages, defaultLanguage: snapshot.defaultLanguage });
}

function download(file: ExportedFile): Response {
  return new Response(file.body, {
    headers: { "Content-Type": file.contentType, "Content-Disposition": `attachment; filename="${file.filename}"`, "Cache-Control": "no-store" },
  });
}

const exportStrings: Handler = async ({ env, url }, user, [appId]) => {
  await getApp(env, appId, user);
  const { snapshot } = await loadDraft(env.DB, appId);
  return download(await exportFromSnapshot(snapshot, url.searchParams));
};

// The server API's export: the same file, from the environment the request asks for (live by default).
extraRoutes.push({
  pattern: /^\/v1\/translations\/export$/,
  handler: async (context) => {
    const { snapshot } = await load(context);
    try {
      return { file: await exportFromSnapshot(snapshot, context.url.searchParams) };
    } catch (error) {
      if (error instanceof HttpError) throw new ApiError(error.status, "invalid_request", error.message);
      throw error;
    }
  },
});

/** A text on one line, for the import preview. */
function oneLine(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") return Object.entries(value as Record<string, string>).map(([form, text]) => `${form}: ${text}`).join(" · ");
  return "";
}

/**
 * Imports a file of texts. Query: filename (for guessing the format and the language), format, language, dryRun=1
 * (only report what would change). The body is the file's bytes.
 */
const importStrings: Handler = async (context, user, [appId]) => {
  const { env, url, request } = context;
  const app = await getApp(env, appId, user);
  await checkStorage(env, appId);
  const languages = JSON.parse(app.languages) as string[];
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.length) bad("The file is empty.");
  if (bytes.length > 5_000_000) bad("The file is too big (5 MB at most).");
  if (isDemo(env) && bytes.length > DEMO_LIMITS.importBytes) bad(`Files can be up to ${DEMO_LIMITS.importBytes / 1000} KB in the demo. Host SkipUpdate yourself for more.`);
  const filename = (url.searchParams.get("filename") ?? "").slice(0, 300);
  const format = url.searchParams.get("format") ? formatOf(url.searchParams.get("format")) : detectFormat(filename, bytes.subarray(0, 4096));
  if (!format) bad(`We couldn't tell this file's format. Pick it from the list: ${FORMAT_NAMES}.`);
  let language = url.searchParams.get("language") || null;
  if (language && !languages.includes(language)) bad("That language isn't in this app.");
  if (!language && PER_LANGUAGE_FORMATS.includes(format!)) language = languageFromFilename(filename, languages);
  const dryRun = url.searchParams.get("dryRun") === "1";
  let entries: Map<string, TextEntry>;
  try {
    entries = await importTexts(format!, bytes, language);
  } catch (error) {
    if (error instanceof ImportError) bad(error.message);
    throw error;
  }
  const existing = new Map((await env.DB.prepare("SELECT * FROM keys WHERE app_id = ?").bind(appId).all<KeyRow>()).results.map((r) => [r.name, r]));
  const summary = {
    format, language,
    created: 0, updated: 0, unchanged: 0,
    skipped: [] as { key: string; reason: string }[],
    changes: [] as { key: string; kind: "new" | "update"; languages: Record<string, { before: string; after: string }> }[],
  };
  const found = new Set<string>();
  const statements: D1PreparedStatement[] = [];
  const now = Date.now();
  for (const [rawName, entry] of entries) {
    let name: string;
    try {
      name = check.keyName(rawName);
    } catch {
      summary.skipped.push({ key: rawName, reason: "Not a valid key name." });
      continue;
    }
    const values = Object.fromEntries(Object.entries(entry.values).filter(([lang]) => languages.includes(lang)));
    for (const lang of Object.keys(values)) found.add(lang);
    if (!Object.keys(values).length) {
      summary.skipped.push({ key: name, reason: "None of its languages are in this app." });
      continue;
    }
    const row = existing.get(name);
    try {
      if (row) {
        if (row.type !== "text") throw new check.ValidationError(`It's a ${row.type} key, not text.`);
        const plural = row.plural === 1;
        const incoming = Object.fromEntries(Object.entries(values).map(([lang, v]) => [lang, plural && typeof v === "string" ? { other: v } : v]));
        if (!plural && Object.values(incoming).some((v) => typeof v !== "string")) throw new check.ValidationError("The file has plural forms, but this key isn't plural.");
        const before = JSON.parse(row.value) as Record<string, unknown>;
        const merged = { ...before, ...incoming };
        const value = check.value("text", merged, { languages, defaultLanguage: app.default_language, plural, options: null, partial: false, assetExists: () => false }) as Record<string, unknown>;
        if (JSON.stringify(value) === row.value) { summary.unchanged++; continue; }
        const changed: Record<string, { before: string; after: string }> = {};
        for (const lang of Object.keys(incoming)) {
          if (JSON.stringify(before[lang]) !== JSON.stringify(value[lang])) changed[lang] = { before: oneLine(before[lang]), after: oneLine(value[lang]) };
        }
        statements.push(env.DB.prepare("UPDATE keys SET value = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(value), now, row.id));
        summary.updated++;
        summary.changes.push({ key: name, kind: "update", languages: changed });
      } else {
        if (!can.manageKeys(user.role)) throw new check.ValidationError("New keys need a developer or admin.");
        const value = check.value("text", values, { languages, defaultLanguage: app.default_language, plural: entry.plural, options: null, partial: false, assetExists: () => false }) as Record<string, unknown>;
        statements.push(env.DB.prepare(
          "INSERT INTO keys (id, app_id, name, type, plural, value, created_at, updated_at) VALUES (?, ?, ?, 'text', ?, ?, ?, ?)",
        ).bind(randomId(), appId, name, entry.plural ? 1 : 0, JSON.stringify(value), now, now));
        summary.created++;
        summary.changes.push({ key: name, kind: "new", languages: Object.fromEntries(Object.entries(value).map(([lang, v]) => [lang, { before: "", after: oneLine(v) }])) });
      }
    } catch (error) {
      if (!(error instanceof check.ValidationError)) throw error;
      summary.skipped.push({ key: name, reason: error.message });
    }
  }
  if (!summary.language && found.size === 1) summary.language = [...found][0];
  if (summary.created) await checkKeyLimit(env, appId, summary.created);
  if (!dryRun) {
    for (let i = 0; i < statements.length; i += 50) await env.DB.batch(statements.slice(i, i + 50));
    if (summary.created || summary.updated) {
      await logActivity(env, appId, user, `imported texts from ${filename || format} (${summary.created} new, ${summary.updated} changed)`);
    }
  }
  return json(summary);
};

// ---------- server API keys ----------

const listApiKeys: Handler = async ({ env }, user, [appId]) => {
  await getApp(env, appId, user);
  const rows = await env.DB.prepare("SELECT id, name, hint, created_by, created_at, last_used_at FROM api_keys WHERE app_id = ? ORDER BY created_at DESC")
    .bind(appId).all<{ id: string; name: string; hint: string; created_by: string; created_at: number; last_used_at: number | null }>();
  return json({ apiKeys: rows.results.map((r) => ({ id: r.id, name: r.name, hint: r.hint, createdBy: r.created_by, createdAt: r.created_at, lastUsedAt: r.last_used_at })) });
};

const createApiKey: Handler = async (context, user, [appId]) => {
  if (!can.manageTokens(user.role)) deny("Only developers and admins can make secret keys.");
  const { env } = context;
  await getApp(env, appId, user);
  const body = await readJson(context.request);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 60) bad("Give the key a name, like “Email service” (up to 60 characters).");
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM api_keys WHERE app_id = ?").bind(appId).first<{ n: number }>();
  const most = countLimit(env, DEMO_LIMITS.apiKeys, 20);
  if ((count?.n ?? 0) >= most) bad(`An app can have up to ${most} secret keys${isDemo(env) ? " in the demo" : ""}. Revoke one you don't use.`);
  const key = newSecretKey();
  const id = randomId();
  await env.DB.prepare("INSERT INTO api_keys (id, app_id, name, hash, hint, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, appId, name, await sha256Hex(key), keyHint(key), user.name, Date.now()).run();
  await logActivity(env, appId, user, "made the secret key", name);
  // The only time the key is shown: only its hash is kept.
  return json({ key, apiKey: { id, name, hint: keyHint(key), createdBy: user.name, createdAt: Date.now(), lastUsedAt: null } }, 201);
};

const revokeApiKey: Handler = async ({ env }, user, [appId, keyId]) => {
  if (!can.manageTokens(user.role)) deny("Only developers and admins can revoke secret keys.");
  const row = await env.DB.prepare("SELECT name FROM api_keys WHERE id = ? AND app_id = ?").bind(keyId, appId).first<{ name: string }>();
  if (!row) throw new HttpError(404, "That key doesn't exist anymore.");
  await env.DB.prepare("DELETE FROM api_keys WHERE id = ?").bind(keyId).run();
  await logActivity(env, appId, user, "revoked the secret key", row.name);
  return json({ ok: true });
};

/** "Try it" in the API docs: runs a server API request for this app with the signed-in panel user, no key needed. */
const tryServerApi: Handler = async ({ env, url }, user, [appId]) => {
  await getApp(env, appId, user);
  const path = url.searchParams.get("path") ?? "";
  if (!path.startsWith("/v1/") || path.startsWith("/v1/config") || path.startsWith("/v1/assets")) bad("Pick a server API path, like /v1/keys.");
  const target = new URL(path, url.origin);
  const started = Date.now();
  try {
    const result = await handleServerRequest(env, appId, target);
    if ("file" in result) {
      const size = typeof result.file.body === "string" ? new TextEncoder().encode(result.file.body).length : result.file.body.length;
      return json({ status: 200, ms: Date.now() - started, file: { filename: result.file.filename, contentType: result.file.contentType, size } });
    }
    return json({ status: result.status ?? 200, ms: Date.now() - started, body: result.json });
  } catch (error) {
    if (error instanceof ApiError) return json({ status: error.status, ms: Date.now() - started, body: { error: { type: error.type, message: error.message } } });
    throw error;
  }
};

// ---------- AI keys (for AI coding tools through `skipupdate mcp`, SPEC.md section 12) ----------

const MAX_AI_KEYS = 10;

function newAiKey(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  return `su_ai_${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => alphabet[b % alphabet.length]).join("")}`;
}

type AiKeyRow = { id: string; name: string; hint: string; access: "read" | "draft"; created_at: number; last_used_at: number | null };
const aiKeyJson = (r: AiKeyRow) => ({ id: r.id, name: r.name, hint: r.hint, access: r.access, createdAt: r.created_at, lastUsedAt: r.last_used_at });

/** Your own AI keys. Anyone can make them: the AI gets your role, so an editor's AI can't add keys either. */
const listAiKeys: Handler = async ({ env }, user) => {
  const rows = await env.DB.prepare("SELECT id, name, hint, access, created_at, last_used_at FROM ai_keys WHERE user_id = ? ORDER BY created_at DESC")
    .bind(user.id).all<AiKeyRow>();
  return json({ aiKeys: rows.results.map(aiKeyJson), role: user.role, canAddKeys: can.manageKeys(user.role) });
};

const createAiKey: Handler = async (context, user) => {
  const { env, url } = context;
  const body = await readJson(context.request);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 60) bad("Give the key a name, like “Claude Code on my Mac” (up to 60 characters).");
  const access = body.access === "read" ? "read" : "draft";
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM ai_keys WHERE user_id = ?").bind(user.id).first<{ n: number }>();
  const most = countLimit(env, DEMO_LIMITS.aiKeys, MAX_AI_KEYS);
  if ((count?.n ?? 0) >= most) bad(`You can have up to ${most} AI keys${isDemo(env) ? " in the demo" : ""}. Revoke one you don't use.`);
  const key = newAiKey();
  const id = randomId();
  const now = Date.now();
  await env.DB.prepare("INSERT INTO ai_keys (id, user_id, name, hash, hint, access, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, user.id, name, await sha256Hex(key), keyHint(key), access, now).run();
  // The only time the key is shown: only its hash is kept. Like an app's keys, it carries the server's address.
  return json({ key: clientKey(url, key), aiKey: aiKeyJson({ id, name, hint: keyHint(key), access, created_at: now, last_used_at: null }) }, 201);
};

const revokeAiKey: Handler = async ({ env }, user, [id]) => {
  const result = await env.DB.prepare("DELETE FROM ai_keys WHERE id = ? AND user_id = ?").bind(id, user.id).run();
  if (!result.meta.changes) throw new HttpError(404, "That AI key doesn't exist anymore.");
  return json({ ok: true });
};

// ---------- moving everything to another server (SPEC.md section 13) ----------

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/**
 * Everything in your workspace as one file: every app with its keys, rules, tags and images. The demo's "Export
 * everything"; Import on another server adds the apps again. Releases stay behind: publish there when you're ready.
 */
const exportWorkspace: Handler = async ({ env }, user) => {
  if (!can.manageApps(user.role)) deny("Only admins can export everything.");
  const apps = await env.DB.prepare("SELECT * FROM apps WHERE workspace_id = ? ORDER BY name COLLATE NOCASE").bind(user.workspace_id).all<AppRow>();
  const out: unknown[] = [];
  for (const app of apps.results) {
    const { keys, overrides } = await keyRows(env, app.id);
    const assets = await env.DB.prepare("SELECT id, name, content_type FROM assets WHERE app_id = ? ORDER BY created_at").bind(app.id)
      .all<{ id: string; name: string; content_type: string }>();
    const images: unknown[] = [];
    for (const asset of assets.results) {
      const bytes = await imageBytes(env, asset.id);
      if (bytes) images.push({ id: asset.id, name: asset.name, contentType: asset.content_type, data: toBase64(bytes) });
    }
    out.push({
      name: app.name, languages: JSON.parse(app.languages), defaultLanguage: app.default_language, tagColors: JSON.parse(app.tag_colors || "{}"),
      keys: keys.map((row) => {
        const key = keyFromRows(row, overrides);
        return {
          name: key.name, type: key.type, description: key.description, tags: key.tags, plural: key.plural, options: key.options,
          apply: key.apply, deprecated: key.deprecated, value: key.value,
          rules: key.overrides.map(({ id: _id, createdAt: _at, ...rule }) => rule),
        };
      }),
      images,
    });
  }
  const day = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify({ format: "skipupdate-export", version: 1, exportedAt: new Date().toISOString(), apps: out }, null, 2), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="skipupdate-export-${day}.json"`, "Cache-Control": "no-store" },
  });
};

/** Adds the apps of an export file as new apps, with new Test and Live keys. Everything comes in as unpublished changes. */
const importWorkspace: Handler = async (context, user) => {
  if (!can.manageApps(user.role)) deny("Only admins can import apps.");
  const { env } = context;
  const body = await readJson(context.request, 30_000_000);
  if (body.format !== "skipupdate-export" || body.version !== 1 || !Array.isArray(body.apps)) bad("This isn't a SkipUpdate export file (Export everything makes one).");
  const created: { id: string; name: string; keys: number; images: number }[] = [];
  for (const raw of body.apps) {
    if (!isObject(raw)) bad("This export file is damaged: an app is missing.");
    const name = appName(raw.name);
    const languages = check.languages(raw.languages);
    const defaultLanguage = check.language(raw.defaultLanguage ?? languages[0]);
    if (!languages.includes(defaultLanguage)) bad(`${name}: the main language must be one of the app's languages.`);
    await checkAppLimit(env, user);
    checkLanguageLimit(env, languages);
    const keysIn = Array.isArray(raw.keys) ? raw.keys.filter(isObject) : [];
    const imagesIn = Array.isArray(raw.images) ? raw.images.filter(isObject) : [];
    if (isDemo(env) && keysIn.length > DEMO_LIMITS.keysPerApp) bad(`${name} has ${keysIn.length} keys; the demo has room for ${DEMO_LIMITS.keysPerApp}.`);
    const tagColors: Record<string, string> = {};
    for (const [tag, color] of Object.entries(isObject(raw.tagColors) ? raw.tagColors : {})) {
      const [clean] = check.tags([tag]);
      if (clean) tagColors[clean] = check.tagColor(color);
    }

    const appId = randomId(8);
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO apps (id, name, languages, default_language, tag_colors, created_at, updated_at, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(appId, name, JSON.stringify(languages), defaultLanguage, JSON.stringify(tagColors), now, now, user.workspace_id),
      env.DB.prepare("INSERT INTO environments (app_id, name, token) VALUES (?, 'test', ?)").bind(appId, newToken("test")),
      env.DB.prepare("INSERT INTO environments (app_id, name, token) VALUES (?, 'live', ?)").bind(appId, newToken("live")),
    ]);
    try {
      // Images first: image keys point at them. The id must be the file's own hash, as on every server.
      const assets = new Set<string>();
      for (const image of imagesIn) {
        const contentType = String(image.contentType ?? "");
        const extension = IMAGE_TYPES[contentType];
        if (!extension || typeof image.data !== "string") bad(`${name}: an image isn't a PNG, JPEG or WebP.`);
        let bytes: Uint8Array;
        try { bytes = fromBase64(image.data as string); } catch { bad(`${name}: an image is damaged.`); }
        if (!bytes!.length || bytes!.length > MAX_IMAGE_BYTES) bad(`${name}: images can be up to 5 MB.`);
        const id = `${await sha256Hex(bytes!)}.${extension}`;
        if (image.id !== id) bad(`${name}: an image doesn't match its id, so the file was changed.`);
        checkImageUpload(env, id);
        await putImage(env, id, bytes!, contentType);
        await env.DB.prepare("INSERT OR IGNORE INTO assets (app_id, id, name, content_type, size, created_at) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(appId, id, String(image.name ?? id).slice(0, 120), contentType, bytes!.length, now).run();
        assets.add(id);
      }
      const statements: D1PreparedStatement[] = [];
      const seen = new Set<string>();
      for (const key of keysIn) {
        const keyName = check.keyName(key.name);
        if (seen.has(keyName)) bad(`${name}: ${keyName} is in the file twice.`);
        seen.add(keyName);
        const type = check.keyType(key.type);
        const plural = type === "text" && key.plural === true;
        const options = type === "enum" ? check.options(key.options) : null;
        const contextFor = (partial: boolean): check.ValueContext => ({ languages, defaultLanguage, plural, options, partial, assetExists: (id) => assets.has(id) });
        const keyId = randomId();
        statements.push(env.DB.prepare(
          `INSERT INTO keys (id, app_id, name, type, description, tags, options, plural, apply, value, deprecated, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(keyId, appId, keyName, type, check.description(key.description), JSON.stringify(check.tags(key.tags)), options ? JSON.stringify(options) : null,
          plural ? 1 : 0, key.apply === "next_launch" ? "next_launch" : "instant", JSON.stringify(check.value(type, key.value, contextFor(false))),
          key.deprecated === true ? 1 : 0, now, now));
        const rules = Array.isArray(key.rules) ? key.rules.filter(isObject) : [];
        if (isDemo(env) && rules.length > DEMO_LIMITS.rulesPerKey) bad(`${keyName} has ${rules.length} rules; the demo has room for ${DEMO_LIMITS.rulesPerKey} per key.`);
        for (const rule of rules) {
          const conditions = check.conditions(rule, compareVersions);
          statements.push(env.DB.prepare(
            `INSERT INTO overrides (id, key_id, app_id, platforms, min_version, max_version, min_build, max_build, countries, rollout, value, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(randomId(), keyId, appId, JSON.stringify(conditions.platforms), conditions.minVersion, conditions.maxVersion, conditions.minBuild,
            conditions.maxBuild, JSON.stringify(conditions.countries), conditions.rollout, JSON.stringify(check.value(type, rule.value, contextFor(true))), now, now));
        }
      }
      for (let i = 0; i < statements.length; i += 50) await env.DB.batch(statements.slice(i, i + 50));
      await logActivity(env, appId, user, "imported the app", `${keysIn.length} keys`);
      created.push({ id: appId, name, keys: keysIn.length, images: assets.size });
    } catch (error) {
      // Nothing half-done: drop this app again (its images stay only if another app uses them).
      await env.DB.batch([
        env.DB.prepare("DELETE FROM environments WHERE app_id = ?").bind(appId),
        env.DB.prepare("DELETE FROM apps WHERE id = ?").bind(appId),
      ]);
      throw error;
    }
  }
  return json({ apps: created }, 201);
};

// ---------- activity ----------

const activity: Handler = async ({ env }, user, [appId]) => {
  await getApp(env, appId, user);
  const rows = await env.DB.prepare("SELECT user_name, action, subject, at, via FROM activity WHERE app_id = ? ORDER BY at DESC, id DESC LIMIT 100").bind(appId).all();
  return json({ activity: rows.results });
};

// ---------- routing ----------

const ROUTES: [string, RegExp, Handler][] = [
  ["POST", /^\/api\/me\/password$/, changeOwnPassword],
  ["GET", /^\/api\/me\/ai-keys$/, listAiKeys],
  ["POST", /^\/api\/me\/ai-keys$/, createAiKey],
  ["DELETE", /^\/api\/me\/ai-keys\/(\w+)$/, revokeAiKey],
  ["GET", /^\/api\/workspace\/export$/, exportWorkspace],
  ["POST", /^\/api\/workspace\/import$/, importWorkspace],
  ["GET", /^\/api\/users$/, listUsers],
  ["POST", /^\/api\/users$/, createUser],
  ["PATCH", /^\/api\/users\/([\w-]+)$/, updateUser],
  ["DELETE", /^\/api\/users\/([\w-]+)$/, deleteUser],
  ["GET", /^\/api\/apps$/, listApps],
  ["POST", /^\/api\/apps$/, createApp],
  ["GET", /^\/api\/apps\/(\w+)$/, getAppDetail],
  ["PATCH", /^\/api\/apps\/(\w+)$/, updateApp],
  ["DELETE", /^\/api\/apps\/(\w+)$/, deleteApp],
  ["PATCH", /^\/api\/apps\/(\w+)\/tags$/, setTagColor],
  ["GET", /^\/api\/apps\/(\w+)\/keys$/, listKeys],
  ["GET", /^\/api\/apps\/(\w+)\/keys\/(\w+)\/environments$/, keyEnvironments],
  ["POST", /^\/api\/apps\/(\w+)\/keys$/, createKey],
  ["PATCH", /^\/api\/apps\/(\w+)\/keys\/(\w+)$/, updateKey],
  ["DELETE", /^\/api\/apps\/(\w+)\/keys\/(\w+)$/, deleteKey],
  ["POST", /^\/api\/apps\/(\w+)\/keys\/(\w+)\/overrides$/, createOverride],
  ["PATCH", /^\/api\/apps\/(\w+)\/overrides\/(\w+)$/, updateOverride],
  ["DELETE", /^\/api\/apps\/(\w+)\/overrides\/(\w+)$/, deleteOverride],
  ["GET", /^\/api\/apps\/(\w+)\/preview$/, preview],
  ["GET", /^\/api\/apps\/(\w+)\/changes$/, changes],
  ["POST", /^\/api\/apps\/(\w+)\/publish$/, publish],
  ["GET", /^\/api\/apps\/(\w+)\/releases$/, listReleases],
  ["POST", /^\/api\/apps\/(\w+)\/environments\/(test|live)$/, setRelease],
  ["POST", /^\/api\/apps\/(\w+)\/environments\/(test|live)\/token$/, rotateToken],
  ["GET", /^\/api\/apps\/(\w+)\/assets$/, listAssets],
  ["POST", /^\/api\/apps\/(\w+)\/assets$/, uploadAsset],
  ["GET", /^\/api\/apps\/(\w+)\/export$/, exportStrings],
  ["POST", /^\/api\/apps\/(\w+)\/import$/, importStrings],
  ["GET", /^\/api\/apps\/(\w+)\/activity$/, activity],
  ["GET", /^\/api\/apps\/(\w+)\/api-keys$/, listApiKeys],
  ["POST", /^\/api\/apps\/(\w+)\/api-keys$/, createApiKey],
  ["DELETE", /^\/api\/apps\/(\w+)\/api-keys\/(\w+)$/, revokeApiKey],
  ["GET", /^\/api\/apps\/(\w+)\/try$/, tryServerApi],
];

export async function panelApi(request: Request, env: Env, url: URL): Promise<Response> {
  const secret = env.SECRET;
  if (!secret || secret.length < 32) {
    return json({ error: "The server has no SECRET yet. Set one with `npx wrangler secret put SECRET` (32+ characters)." }, 503);
  }
  const context: Context = { request, env, url, secret, secure: url.protocol === "https:" };
  // Mutations need the panel's header: other sites can't send it without a CORS preflight, which we never allow.
  if (request.method !== "GET" && request.headers.get("X-SU-Panel") !== "1") return json({ error: "Missing X-SU-Panel header." }, 403);
  try {
    if (url.pathname === "/api/session" && request.method === "GET") return await sessionOrSetup(context);
    if (url.pathname === "/api/setup" && request.method === "POST") return await setup(context);
    if (url.pathname === "/api/login" && request.method === "POST") return await login(context);
    if (url.pathname === "/api/signup" && request.method === "POST") return await signUp(request, env, secret, context.secure);
    if (url.pathname === "/api/logout" && request.method === "POST") return json({ ok: true }, 200, { "Set-Cookie": clearCookie(context.secure) });

    for (const [method, pattern, handler] of ROUTES) {
      const match = url.pathname.match(pattern);
      if (!match || method !== request.method) continue;
      const user = await currentUser(request, env.DB, secret);
      if (!user) return json({ error: "Please sign in again." }, 401);
      const params = match.slice(1);
      // Every /api/apps/<id>/… route: the app must be in the person's workspace, before the handler runs at all.
      // (Handlers that load the app check again; some only load a key or a rule, and this covers them too.)
      if (url.pathname.startsWith("/api/apps/")) await getApp(env, params[0], user);
      return await handler(context, user, params);
    }
    return json({ error: "Not found." }, 404);
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    if (error instanceof check.ValidationError) return json({ error: error.message }, 400);
    console.error(error);
    return json({ error: "Something went wrong on the server. Try again." }, 500);
  }
}

/** What the AI API (ai.ts) reuses, so AI tools follow exactly the panel's rules and checks. */
export const forAi = { createKey, updateKey, createOverride, listApps, getApp, keyRows, environments, releaseSnapshot };
export type { Context as PanelContext, Handler as PanelHandler };
