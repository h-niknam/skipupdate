// Checks the demo server end to end (SPEC.md section 13). Needs the demo server running locally:
//   npm run dev:demo            (http://localhost:8789, with --test-scheduled)
//   node test/demo.ts [demo URL] [normal server URL]
// It signs people up, tries every /api/apps/<id> route of one person's workspace as another person (all must answer
// 404), checks each limit, the request limit per key, export → import, and that a demo whose week is over can't sign
// in and is deleted by the hourly job. It works only on the demo server's local database, and at the end deletes the
// demos it made. The normal server (default http://localhost:8788) is only asked whether sign-up exists there.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [BASE = "http://localhost:8789", NORMAL = "http://localhost:8788"] = process.argv.slice(2);
const backend = join(dirname(fileURLToPath(import.meta.url)), "..");
const PASSWORD = "correct-horse-battery";
const run = Date.now().toString(36);
const step = (text: string) => console.log(`✓ ${text}`);

/** SQL on the demo server's local database (wrangler d1 execute --local --env demo; its own folder, .wrangler/demo). */
function sql(command: string): any[] {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--env", "demo", "--persist-to", ".wrangler/demo", "--json", "--command", command], { cwd: backend, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return JSON.parse(out)[0]?.results ?? [];
}

class Client {
  cookie = "";
  base: string;
  constructor(base = BASE) { this.base = base; }
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: any; headers: Headers }> {
    const init: RequestInit = { method, headers: { "X-SU-Panel": "1", ...headers, ...(this.cookie ? { Cookie: this.cookie } : {}) } };
    if (body instanceof Uint8Array) init.body = body;
    else if (body !== undefined) {
      init.body = typeof body === "string" ? body : JSON.stringify(body);
      (init.headers as Record<string, string>)["Content-Type"] ??= "application/json";
    }
    const response = await fetch(this.base + path, init);
    const setCookie = response.headers.get("Set-Cookie");
    if (setCookie) this.cookie = setCookie.split(";")[0];
    const text = await response.text();
    let data: any = text;
    try { data = JSON.parse(text); } catch {}
    return { status: response.status, data, headers: response.headers };
  }
  async ok(method: string, path: string, body?: unknown, headers?: Record<string, string>) {
    const result = await this.call(method, path, body, headers);
    assert.ok(result.status >= 200 && result.status < 300, `${method} ${path} → ${result.status} ${JSON.stringify(result.data)}`);
    return result.data;
  }
}

async function config(token: string) {
  const response = await fetch(`${BASE}/v1/config?platform=ios&version=1.0&build=1`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: response.status, payload: response.status === 200 ? await response.json() : null };
}

async function signUp(name: string): Promise<{ client: Client; appId: string; testToken: string; username: string }> {
  const client = new Client();
  const username = `${name}-${run}`;
  await client.ok("POST", "/api/signup", { username, password: PASSWORD });
  const { apps } = await client.ok("GET", "/api/apps");
  const detail = await client.ok("GET", `/api/apps/${apps[0].id}`);
  return { client, appId: apps[0].id, testToken: new URL(detail.environments.test.key).username, username };
}

// Earlier runs from this machine count against the sign-up limit per network; start from zero.
sql("DELETE FROM demo_signups");

// ---------- sign-up ----------

const visitor = new Client();
const session = await visitor.ok("GET", "/api/session");
assert.equal(session.setupNeeded, false);
assert.equal(session.demo.signUp, true);
assert.equal(session.demo.days, 7);
assert.equal((await visitor.call("POST", "/api/setup", { name: "Eve", email: "eve@example.com", password: PASSWORD })).status, 404);
assert.equal((await visitor.call("POST", "/api/signup", { username: "x", password: PASSWORD })).status, 400);
assert.equal((await visitor.call("POST", "/api/signup", { username: "eve@example.com", password: PASSWORD })).status, 400);
assert.equal((await visitor.call("POST", "/api/signup", { username: `short-${run}`, password: "short" })).status, 400);
step("the demo server has sign-up instead of setup; usernames and passwords are checked");

const alice = await signUp("alice");
const bob = await signUp("bob");
assert.equal((await new Client().call("POST", "/api/signup", { username: alice.username, password: PASSWORD })).status, 409);
const aliceSession = await alice.client.ok("GET", "/api/session");
assert.equal(aliceSession.workspace.kind, "demo");
assert.ok(Math.abs(aliceSession.workspace.expiresAt - Date.now() - 7 * 86_400_000) < 120_000, "a demo lasts 7 days");
assert.equal(aliceSession.workspace.sampleAppId, alice.appId);
const shop = await alice.client.ok("GET", `/api/apps/${alice.appId}/keys`);
assert.equal(shop.keys.length, 18);
assert.equal(shop.keys.reduce((n: number, k: any) => n + k.overrides.length, 0), 3, "the sample has three rules");
assert.equal((await alice.client.ok("GET", `/api/apps/${alice.appId}/assets`)).assets.length, 3);
const published = await config(alice.testToken);
assert.equal(published.status, 200);
assert.equal(published.payload.keys.HOME_TITLE.value.en, "Welcome");
step("sign-up makes a private demo for 7 days with the Shop sample, published to Test; usernames are unique");

const again = new Client();
assert.equal((await again.call("POST", "/api/login", { username: alice.username, password: "wrong-password-123" })).data.error, "Wrong username or password.");
await again.ok("POST", "/api/login", { username: alice.username, password: PASSWORD });
assert.equal((await again.ok("GET", "/api/session")).user.name, alice.username);
step("people sign in with their username");

// ---------- nobody sees another workspace ----------

assert.deepEqual((await bob.client.ok("GET", "/api/apps")).apps.map((a: any) => a.id), [bob.appId]);
const aliceKey = shop.keys.find((k: any) => k.name === "HOME_TITLE");
const aliceRule = aliceKey.overrides[0];
const { releases } = await alice.client.ok("GET", `/api/apps/${alice.appId}/releases`);
const ids: Record<string, string> = { key: aliceKey.id, override: aliceRule.id, "api-key": "", release: releases[0].id };
assert.equal((await alice.client.call("POST", `/api/apps/${alice.appId}/api-keys`, { name: "Alice's backend" })).status, 201);
ids["api-key"] = (await alice.client.ok("GET", `/api/apps/${alice.appId}/api-keys`)).apiKeys[0].id;

// Every app route in the panel API, read from its route table, tried with Alice's ids as Bob.
const apiSource = readFileSync(join(backend, "src", "api.ts"), "utf8");
const routes = [...apiSource.matchAll(/\["(GET|POST|PATCH|DELETE)", \/\^(\\\/api\\\/apps\\\/\(\\w\+\)[^$]*)\$\//g)]
  .map(([, method, source]) => {
    let path = source.replace(/\\\//g, "/").replace("(\\w+)", alice.appId).replace("(test|live)", "test");
    path = path.replace(/\/keys\/\(\\w\+\)/, `/keys/${ids.key}`).replace(/\/overrides\/\(\\w\+\)/, `/overrides/${ids.override}`)
      .replace(/\/api-keys\/\(\\w\+\)/, `/api-keys/${ids["api-key"]}`);
    assert.doesNotMatch(path, /[()\\]/, `every placeholder of ${source} is filled in`);
    return { method, path };
  });
assert.equal(routes.length, apiSource.split("/^\\/api\\/apps\\/(\\w+)").length - 1, "the test reads every app route");
assert.ok(routes.length >= 27, `found ${routes.length} app routes`);
for (const { method, path } of routes) {
  const body = method === "GET" ? undefined : { name: "Stolen", releaseId: ids.release, value: { en: "Hacked" }, environment: "test", confirm: "Shop" };
  const result = await bob.client.call(method, path.replace(/\?.*$/, ""), body);
  assert.equal(result.status, 404, `${method} ${path} as someone else → ${result.status} ${JSON.stringify(result.data).slice(0, 120)}`);
}
assert.equal((await alice.client.ok("GET", `/api/apps/${alice.appId}/keys`)).keys.find((k: any) => k.name === "HOME_TITLE").value.en, "Welcome", "nothing changed");
assert.equal((await alice.client.ok("GET", `/api/apps/${alice.appId}/releases`)).releases.length, 1);
step(`all ${routes.length} app routes answer 404 to someone from another workspace, and change nothing`);

const aliceId = (await alice.client.ok("GET", "/api/session")).user.id;
assert.equal((await bob.client.call("PATCH", `/api/users/${aliceId}`, { name: "Mallory", role: "editor" })).status, 404);
assert.equal((await bob.client.call("DELETE", `/api/users/${aliceId}`)).status, 404);
assert.deepEqual((await bob.client.ok("GET", "/api/users")).users.map((u: any) => u.email), [bob.username]);
assert.equal((await bob.client.call("POST", "/api/users", { name: "Pal", email: "pal@example.com", role: "editor", password: PASSWORD })).status, 403);
step("people routes only see your own workspace; the demo has no way to add people");

const { key: bobAiKey } = await bob.client.ok("POST", "/api/me/ai-keys", { name: "Bob's AI", access: "draft" });
const aiToken = new URL(bobAiKey).username;
const ai = (path: string, init: RequestInit = {}) => fetch(`${BASE}${path}`, { ...init, headers: { Authorization: `Bearer ${aiToken}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
assert.deepEqual((await (await ai("/ai/v1/me")).json()).apps.map((a: any) => a.id), [bob.appId]);
assert.equal((await ai(`/ai/v1/apps/${alice.appId}/keys`)).status, 404);
assert.equal((await ai(`/ai/v1/apps/${alice.appId}/keys`, { method: "POST", body: JSON.stringify({ name: "STOLEN", type: "bool", value: true }) })).status, 404);
assert.equal((await ai(`/ai/v1/apps/${alice.appId}/payload?platform=ios`)).status, 404);
assert.equal((await ai(`/ai/v1/apps/${bob.appId}/keys`)).status, 200);
step("AI keys only reach their own workspace too");

// ---------- limits ----------

const second = await bob.client.ok("POST", "/api/apps", { name: "Second", languages: ["en"] });
assert.match((await bob.client.call("POST", "/api/apps", { name: "Third", languages: ["en"] })).data.error, /room for 2 apps/);
assert.match((await bob.client.call("PATCH", `/api/apps/${second.id}`, { languages: ["en", "de", "fr", "es"] })).data.error, /room for 3 languages/);
step("2 apps and 3 languages per app");

for (let i = 0; i < 100; i++) await bob.client.ok("POST", `/api/apps/${second.id}/keys`, { name: `FLAG_${i}`, type: "bool", value: false });
assert.match((await bob.client.call("POST", `/api/apps/${second.id}/keys`, { name: "FLAG_100", type: "bool", value: false })).data.error, /room for 100 keys/);
const strings = new TextEncoder().encode(JSON.stringify({ NEW_TEXT: { en: "One more" } }));
assert.match((await bob.client.call("POST", `/api/apps/${second.id}/import?filename=en.json&format=json`, strings, { "Content-Type": "application/json" })).data.error ?? "", /room for 100 keys/);
step("100 keys per app, also through import");

const flag = (await bob.client.ok("GET", `/api/apps/${second.id}/keys`)).keys[0];
for (let i = 0; i < 10; i++) await bob.client.ok("POST", `/api/apps/${second.id}/keys/${flag.id}/overrides`, { countries: [["DE", "FR", "IT", "ES", "AT", "CH", "NL", "BE", "PL", "SE"][i]], value: true });
assert.match((await bob.client.call("POST", `/api/apps/${second.id}/keys/${flag.id}/overrides`, { countries: ["US"], value: true })).data.error, /room for 10 rules/);
step("10 rules per key");

const png = { "Content-Type": "image/png" };
const ownImage = new Uint8Array(1000);
ownImage[0] = 7;
assert.match((await bob.client.call("POST", `/api/apps/${second.id}/assets`, ownImage, png)).data.error, /doesn't take images.*URL key/);
const sampleFile = new Uint8Array(readFileSync(join(backend, "..", "spec", "fixtures", "assets", "3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png")));
assert.equal((await bob.client.ok("POST", `/api/apps/${second.id}/assets`, sampleFile, png)).id, "3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png");
assert.equal((await bob.client.ok("GET", "/api/session")).workspace.limits.imageUploads, false);
const served = await fetch(`${BASE}/v1/assets/3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png`);
assert.equal(served.status, 200);
assert.equal(served.headers.get("Content-Type"), "image/png");
assert.match(served.headers.get("Cache-Control") ?? "", /immutable/);
assert.equal(Buffer.compare(Buffer.from(await served.arrayBuffer()), Buffer.from(sampleFile)), 0, "the built-in file, byte for byte");
assert.equal((await fetch(`${BASE}/v1/assets/${"0".repeat(64)}.png`)).status, 404);
step("the demo takes no new images and has no files bucket: the Shop sample's images are built in and work in any app; your own are refused");

await bob.client.ok("POST", "/api/me/ai-keys", { name: "Second AI", access: "read" });
assert.match((await bob.client.call("POST", "/api/me/ai-keys", { name: "Third AI", access: "read" })).data.error, /up to 2 AI keys in the demo/);
await bob.client.ok("POST", `/api/apps/${bob.appId}/api-keys`, { name: "One" });
await bob.client.ok("POST", `/api/apps/${bob.appId}/api-keys`, { name: "Two" });
assert.match((await bob.client.call("POST", `/api/apps/${bob.appId}/api-keys`, { name: "Three" })).data.error, /up to 2 secret keys in the demo/);
const big = new TextEncoder().encode(JSON.stringify({ BIG: { en: "x".repeat(600_000) } }));
assert.match((await bob.client.call("POST", `/api/apps/${bob.appId}/import?filename=en.json&format=json`, big, { "Content-Type": "application/json" })).data.error, /up to 500 KB in the demo/);
step("2 AI keys, 2 secret keys per app, import files up to 500 KB");

// A release of 2 MB (made here, since the 100 keys can't hold that much in one go): the app is full, so it takes no
// new key, rule or edit until something goes. Deleting still works, so people can make room.
sql(`INSERT INTO releases (id, app_id, number, snapshot, hash, note, created_by, created_at)
     VALUES ('big-${run}', '${bob.appId}', 999, hex(zeroblob(1000000)), 'big-${run}', '', 'test', 0)`);
assert.match((await bob.client.call("POST", `/api/apps/${bob.appId}/keys`, { name: "ONE_MORE", type: "bool", value: false })).data.error, /room for 2 MB per app/);
const bobKey = (await bob.client.ok("GET", `/api/apps/${bob.appId}/keys`)).keys[0];
assert.match((await bob.client.call("POST", `/api/apps/${bob.appId}/keys/${bobKey.id}/overrides`, { countries: ["US"], value: bobKey.value })).data.error, /room for 2 MB per app/);
assert.match((await bob.client.call("POST", `/api/apps/${bob.appId}/import?filename=en.json&format=json`, strings, { "Content-Type": "application/json" })).data.error ?? "", /room for 2 MB per app/);
sql(`DELETE FROM releases WHERE id = 'big-${run}'`);
await bob.client.ok("POST", `/api/apps/${bob.appId}/keys`, { name: "ONE_MORE", type: "bool", value: false });
step("2 MB per app (keys, rules and releases together), so a few demos can't fill the database");

let limited = 0;
for (let i = 0; i < 70; i++) if ((await config(bob.testToken)).status === 429) limited++;
assert.ok(limited > 0, "the 61st request in a minute is refused");
assert.equal((await config(alice.testToken)).status, 200, "the limit is per key");
step(`at most 60 requests a minute per app key (${limited} of 70 refused), counted per key`);

// ---------- export, then import ----------

const exportResponse = await fetch(`${BASE}/api/workspace/export`, { headers: { Cookie: alice.client.cookie } });
assert.equal(exportResponse.status, 200);
assert.match(exportResponse.headers.get("Content-Disposition") ?? "", /skipupdate-export-\d{4}-\d{2}-\d{2}\.json/);
const exported = await exportResponse.json();
assert.equal(exported.format, "skipupdate-export");
assert.equal(exported.apps.length, 1);
assert.equal(exported.apps[0].keys.length, 18);
assert.equal(exported.apps[0].images.length, 3);
assert.equal(exported.apps[0].keys.find((k: any) => k.name === "MAX_ITEMS").rules[0].countries[0], "DE");
assert.equal((await bob.client.call("GET", "/api/workspace/export")).status, 200, "Bob exports his own");

const carol = await signUp("carol");
const imported = await carol.client.ok("POST", "/api/workspace/import", exported);
assert.equal(imported.apps[0].keys, 18);
const copy = await carol.client.ok("GET", `/api/apps/${imported.apps[0].id}/keys`);
assert.deepEqual(copy.keys.map((k: any) => k.name), shop.keys.map((k: any) => k.name));
assert.equal(copy.keys.reduce((n: number, k: any) => n + k.overrides.length, 0), 3);
assert.equal(copy.changed.test.length, 18, "imported keys are unpublished changes");
assert.match((await carol.client.call("POST", "/api/workspace/import", exported)).data.error, /room for 2 apps/);
const tampered = structuredClone(exported);
tampered.apps[0].images[0].data = btoa("not the same file");
assert.equal((await bob.client.call("DELETE", `/api/apps/${second.id}`, { confirm: "Second" })).status, 200);
assert.match((await bob.client.call("POST", "/api/workspace/import", tampered)).data.error, /doesn't match its id/);
const foreign = structuredClone(exported);
foreign.apps[0].images[0] = { ...foreign.apps[0].images[0], id: `${createHash("sha256").update(ownImage).digest("hex")}.png`, data: Buffer.from(ownImage).toString("base64") };
assert.match((await bob.client.call("POST", "/api/workspace/import", foreign)).data.error, /doesn't take images/);
assert.equal((await bob.client.ok("GET", "/api/apps")).apps.length, 1, "a failed import leaves nothing behind");
step("Export everything makes one file; Import adds those apps (keys, rules, images) as unpublished changes, within the limits, and no new images");

// ---------- the week is over ----------

sql(`UPDATE workspaces SET expires_at = 1 WHERE id = (SELECT workspace_id FROM users WHERE email = '${alice.username}')`);
assert.equal((await alice.client.call("GET", "/api/apps")).status, 401);
assert.match((await new Client().call("POST", "/api/login", { username: alice.username, password: PASSWORD })).data.error, /demo has ended/);
assert.equal((await ai("/ai/v1/me")).status, 200, "other demos keep working");
const scheduled = await fetch(`${BASE}/__scheduled?cron=17+*+*+*+*`);
assert.equal(scheduled.status, 200);
await new Promise((r) => setTimeout(r, 500));
assert.deepEqual(sql(`SELECT id FROM users WHERE email = '${alice.username}'`), []);
assert.deepEqual(sql(`SELECT id FROM apps WHERE id = '${alice.appId}'`), []);
assert.equal((await config(alice.testToken)).status, 401, "its app keys stop working");
const sampleImage = exported.apps[0].images[0].id;
assert.equal((await fetch(`${BASE}/v1/assets/${sampleImage}`)).status, 200, "images other demos still use stay");
step("a demo whose week is over can't sign in, and the hourly job deletes it with its people, apps and keys");

// ---------- sign-ups per network ----------

for (let i = 0; i < 2; i++) await signUp(`extra${i}`); // 3 so far (alice, bob, carol) + 2 = 5
assert.match((await new Client().call("POST", "/api/signup", { username: `sixth-${run}`, password: PASSWORD })).data.error, /Too many new demos/);
step("at most 5 new demos per network per hour");

// The same 5 an hour earlier, twice: 10 today, the most per network per day.
sql(`UPDATE demo_signups SET at = at - 7200000`);
sql(`INSERT INTO demo_signups (ip_hash, at) SELECT ip_hash, at - 60000 FROM demo_signups`);
assert.match((await new Client().call("POST", "/api/signup", { username: `eleventh-${run}`, password: PASSWORD })).data.error, /Too many new demos from this network today/);
step("at most 10 new demos per network per day");

// ---------- making room ----------

// Past 80% of the 500 demos the server allows, the hourly job deletes the oldest, back to 70%, and never one less
// than a day old. The fake demos are 300 days old, older than any real one, so the oldest-first rule takes only them.
const DAY = 86_400_000;
const countDemos = () => sql("SELECT COUNT(*) AS n FROM workspaces WHERE kind = 'demo'")[0].n as number;
const fakes = (prefix: string, count: number, createdAt: string) => sql(
  `WITH RECURSIVE i(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM i WHERE n < ${count})
   INSERT INTO workspaces (id, kind, created_at, expires_at) SELECT '${prefix}-${run}-' || n, 'demo', ${createdAt}, ${Date.now() + 5 * DAY} FROM i`,
);
const realDemos = countDemos();
fakes("old", 380, `${Date.now() - 300 * DAY} - n * 60000`);
fakes("new", 30, `${Date.now() - 3_600_000}`);
assert.ok(countDemos() > 400);
await fetch(`${BASE}/__scheduled?cron=17+*+*+*+*`);
await new Promise((r) => setTimeout(r, 500));
assert.equal(countDemos(), 350, "back to 70% of 500");
assert.equal(sql(`SELECT COUNT(*) AS n FROM workspaces WHERE id LIKE 'new-${run}-%'`)[0].n, 30, "demos less than a day old stay");
const oldLeft = sql(`SELECT COUNT(*) AS n FROM workspaces WHERE id LIKE 'old-${run}-%'`)[0].n;
assert.equal(oldLeft, 350 - 30 - realDemos, "only the fake old demos went");
assert.deepEqual(sql(`SELECT id FROM workspaces WHERE id = 'old-${run}-380'`), [], "the oldest went first");
assert.equal(sql(`SELECT COUNT(*) AS n FROM workspaces WHERE id = 'old-${run}-1'`)[0].n, 1, "the newest of the old ones stayed");
sql(`DELETE FROM workspaces WHERE id LIKE 'old-${run}-%' OR id LIKE 'new-${run}-%'`);
assert.equal(countDemos(), realDemos);
step("when the server gets full (past 80% of its demos), the hourly job deletes the oldest demos back to 70%, never one less than a day old");

// ---------- normal installs ----------

assert.equal((await new Client(NORMAL).call("POST", "/api/signup", { username: `nobody-${run}`, password: PASSWORD })).status, 404);
assert.equal((await new Client(NORMAL).call("GET", "/api/session")).data.demo, undefined);
step("a normal install has no sign-up");

// Clean up: everything this run made.
sql(`UPDATE workspaces SET expires_at = 1 WHERE id IN (SELECT workspace_id FROM users WHERE email LIKE '%-${run}')`);
await fetch(`${BASE}/__scheduled?cron=17+*+*+*+*`);
sql("DELETE FROM demo_signups");
console.log("Demo server: all checks passed.");
