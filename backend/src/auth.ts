// Panel sign-in: email + password, kept in a signed cookie.
//
// Passwords are PBKDF2-SHA256 with a per-user salt and a pepper derived from the SECRET, so a leaked
// database alone isn't enough to guess them. The iteration count is stored with each hash and kept
// modest because Workers on the free plan get 10 ms of CPU per request; raise ITERATIONS on a paid
// plan and old hashes still work.
import type { Role } from "./types.ts";

const ITERATIONS = 10_000;
const COOKIE = "su_session";
const DAYS_SIGNED_IN = 30;
const MAX_FAILURES = 10; // per IP
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

const encoder = new TextEncoder();

/**
 * `workspace_id`: the person's workspace; they only ever see its apps and people (SPEC.md section 13).
 * `via` and `aiKeyId` are set when an AI tool acts for the person through their AI key (ai.ts).
 */
export type User = { id: string; email: string; name: string; role: Role; session_epoch: number; workspace_id: string; via?: string; aiKeyId?: string };

function base64url(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function hmac(secret: string, purpose: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(`${purpose}:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(data)));
}

async function derive(password: string, salt: Uint8Array, iterations: number, secret: string): Promise<Uint8Array> {
  const peppered = await hmac(secret, "pepper", password);
  const key = await crypto.subtle.importKey("raw", peppered, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

export function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string" || password.length < 10) return "Use at least 10 characters.";
  if (password.length > 200) return "Use at most 200 characters.";
  return null;
}

export async function hashPassword(password: string, secret: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, ITERATIONS, secret);
  return `pbkdf2$${ITERATIONS}$${base64url(salt)}$${base64url(hash)}`;
}

export async function verifyPassword(password: string, stored: string, secret: string): Promise<boolean> {
  const [scheme, iterations, salt, hash] = stored.split("$");
  if (scheme !== "pbkdf2" || !iterations || !salt || !hash) return false;
  return sameBytes(await derive(password, fromBase64url(salt), Number(iterations), secret), fromBase64url(hash));
}

/** cookie value: <user id>.<epoch>.<expires>.<signature> */
export async function makeCookie(user: User, secret: string, secure: boolean): Promise<string> {
  const expires = Date.now() + DAYS_SIGNED_IN * 86_400_000;
  const body = `${user.id}.${user.session_epoch}.${expires}`;
  const value = `${body}.${base64url(await hmac(secret, "session", body))}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DAYS_SIGNED_IN * 86_400}${secure ? "; Secure" : ""}`;
}

export function clearCookie(secure: boolean): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;
}

/** The signed-in user, or null. Bumping a user's session_epoch signs them out everywhere; a demo that ended signs out too. */
export async function currentUser(request: Request, db: D1Database, secret: string): Promise<User | null> {
  const cookie = request.headers.get("Cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]+)\\.(\\d+)\\.(\\d+)\\.([A-Za-z0-9_-]+)`));
  if (!match) return null;
  const [, id, epoch, expires, signature] = match;
  if (!(Number(expires) > Date.now())) return null;
  const expected = await hmac(secret, "session", `${id}.${epoch}.${expires}`);
  if (!sameBytes(encoder.encode(signature), encoder.encode(base64url(expected)))) return null;
  const user = await db.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.session_epoch, u.workspace_id, w.expires_at
       FROM users u JOIN workspaces w ON w.id = u.workspace_id WHERE u.id = ?`,
  ).bind(id).first<User & { expires_at: number | null }>();
  if (!user || user.session_epoch !== Number(epoch)) return null;
  if (user.expires_at != null && user.expires_at <= Date.now()) return null;
  const { expires_at: _, ...rest } = user;
  return rest;
}

export async function tooManyFailures(db: D1Database, ip: string): Promise<boolean> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM login_failures WHERE ip = ? AND at > ?").bind(ip, Date.now() - FAILURE_WINDOW_MS).first<{ n: number }>();
  return (row?.n ?? 0) >= MAX_FAILURES;
}

export async function recordFailure(db: D1Database, ip: string): Promise<void> {
  await db.batch([
    db.prepare("INSERT INTO login_failures (ip, at) VALUES (?, ?)").bind(ip, Date.now()),
    db.prepare("DELETE FROM login_failures WHERE at < ?").bind(Date.now() - FAILURE_WINDOW_MS),
  ]);
}

/** What each role may do. Everyone can see everything, edit values and publish. */
export const can = {
  manageUsers: (role: Role) => role === "admin",
  manageApps: (role: Role) => role === "admin",
  editSettings: (role: Role) => role === "admin" || role === "developer",
  manageKeys: (role: Role) => role === "admin" || role === "developer",
  manageTokens: (role: Role) => role === "admin" || role === "developer",
};
