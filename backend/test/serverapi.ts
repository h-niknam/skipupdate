// Checks the server API end to end on a running backend (after test/smoke.ts made the admin):
//   node test/serverapi.ts [base URL]
// Works on a temporary app of its own: makes a secret key, calls every endpoint, revokes the key, deletes the app.
import assert from "node:assert/strict";
import { rolloutBucket } from "../src/resolve.ts";

const BASE = process.argv[2] ?? "http://localhost:8788";
const PASSWORD = "correct-horse-battery"; // the admin test/smoke.ts creates
const step = (text: string) => console.log(`✓ ${text}`);

let cookie = "";
async function panel(method: string, path: string, body?: unknown) {
  const response = await fetch(BASE + path, {
    method,
    headers: { "X-SU-Panel": "1", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = response.headers.get("Set-Cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  assert.ok(response.status < 300, `${method} ${path} → ${response.status} ${text}`);
  return data;
}

let secret = "";
async function api(path: string, headers: Record<string, string> = {}) {
  const response = await fetch(BASE + path, { headers: { Authorization: `Bearer ${secret}`, ...headers } });
  const text = await response.text();
  return { status: response.status, etag: response.headers.get("ETag"), cors: response.headers.get("Access-Control-Allow-Origin"), body: text ? JSON.parse(text) : null };
}

await panel("POST", "/api/login", { email: "ada@example.com", password: PASSWORD });
const name = `Server API check ${Date.now()}`;
const { id: appId } = await panel("POST", "/api/apps", { name, languages: ["en", "de", "ru"], defaultLanguage: "en" });
try {
  const add = (body: Record<string, unknown>) => panel("POST", `/api/apps/${appId}/keys`, body);
  await add({ name: "WELCOME", type: "text", value: { en: "Hi {name}!", de: "Hallo {name}!" }, tags: ["home"], description: "Greeting" });
  await add({ name: "CART_COUNT", type: "text", plural: true, value: { en: { one: "{count} item", other: "{count} items" }, ru: { one: "{count} товар", few: "{count} товара", many: "{count} товаров", other: "{count} товара" } }, tags: ["cart"] });
  await add({ name: "TITLE", type: "text", value: { en: "Shop", de: "Laden", ru: "Магазин" }, tags: ["home"] });
  const limit = await add({ name: "MAX_ITEMS", type: "int", value: 9 });
  await panel("POST", `/api/apps/${appId}/keys/${limit.id}/overrides`, { countries: ["DE"], value: 3 });
  await panel("POST", `/api/apps/${appId}/keys/${limit.id}/overrides`, { platforms: ["ios"], minVersion: "2.0", value: 12 });
  const style = await add({ name: "STYLE", type: "enum", options: ["a", "b"], value: "a" });
  await panel("POST", `/api/apps/${appId}/keys/${style.id}/overrides`, { rollout: 50, value: "b" });
  await panel("POST", `/api/apps/${appId}/publish`, { environment: "live", note: "first" });
  step("made a temporary app with texts, a plural, a country rule, a version rule and a 50% rule, published to Live");

  // Keys
  const made = await panel("POST", `/api/apps/${appId}/api-keys`, { name: "CI" });
  secret = made.key;
  assert.match(secret, /^su_sk_[a-z0-9]{32}$/);
  const listed = await panel("GET", `/api/apps/${appId}/api-keys`);
  assert.equal(listed.apiKeys.length, 1);
  assert.equal(listed.apiKeys[0].hint, `${secret.slice(6, 10)}…${secret.slice(-4)}`);
  assert.ok(!JSON.stringify(listed).includes(secret), "the full key is never listed");
  step("a secret key is shown once and listed only by its hint");

  // Auth
  assert.equal((await fetch(`${BASE}/v1/app`)).status, 401);
  const detail = await panel("GET", `/api/apps/${appId}`);
  const clientToken = detail.environments.live.key.match(/\/\/([^@]+)@/)[1];
  const withClientKey = await fetch(`${BASE}/v1/app`, { headers: { Authorization: `Bearer ${clientToken}` } });
  assert.equal(withClientKey.status, 401);
  assert.match((await withClientKey.json()).error.message, /client key/);
  const wrong = await fetch(`${BASE}/v1/app`, { headers: { Authorization: `Bearer su_sk_${"x".repeat(32)}` } });
  assert.equal(wrong.status, 401);
  assert.equal((await fetch(`${BASE}/v1/keys`, { method: "POST", headers: { Authorization: `Bearer ${secret}` } })).status, 405);
  step("no key, a client key, an unknown key and POST are refused with clear errors");

  // App and keys
  const app = await api("/v1/app");
  assert.equal(app.status, 200);
  assert.equal(app.body.data.name, name);
  assert.deepEqual(app.body.data.languages, ["en", "de", "ru"]);
  assert.equal(app.body.data.environments.live.release, 1);
  assert.equal(app.cors, null, "no CORS: secret keys are for servers");
  const keys = await api("/v1/keys");
  assert.equal(keys.body.release, 1);
  assert.equal(keys.body.count, 5);
  const maxItems = keys.body.data.find((k: { name: string }) => k.name === "MAX_ITEMS");
  assert.equal(maxItems.rules.length, 2);
  assert.equal((await api("/v1/keys?tag=home")).body.count, 2);
  assert.equal((await api("/v1/keys?type=enum")).body.data[0].name, "STYLE");
  assert.equal((await api("/v1/keys?q=greeting")).body.data[0].name, "WELCOME");
  assert.equal((await api("/v1/keys/welcome")).body.data.description, "Greeting");
  assert.equal((await api("/v1/keys/NOPE")).status, 404);
  assert.equal((await api("/v1/keys?environment=test")).status, 404, "nothing on Test");
  assert.equal((await api("/v1/keys?environment=draft")).body.release, null);
  assert.equal((await api("/v1/keys?environment=prod")).status, 400);
  step("app info, key lists with type/tag/search filters, one key, and environments");

  // Values
  const plain = await api("/v1/values");
  assert.equal(plain.body.data.MAX_ITEMS, 9);
  assert.equal((await api("/v1/values?country=DE")).body.data.MAX_ITEMS, 3);
  assert.equal((await api("/v1/values?platform=ios&version=2.1")).body.data.MAX_ITEMS, 12);
  const inside = Array.from({ length: 50 }, (_, i) => `user-${i}`).find((id) => rolloutBucket("STYLE", id) < 50)!;
  const outside = Array.from({ length: 50 }, (_, i) => `user-${i}`).find((id) => rolloutBucket("STYLE", id) >= 50)!;
  assert.equal((await api(`/v1/values?id=${inside}`)).body.data.STYLE, "b");
  assert.equal((await api(`/v1/values?id=${outside}`)).body.data.STYLE, "a");
  assert.equal((await api("/v1/values?language=de")).body.data.TITLE, "Laden");
  assert.deepEqual((await api("/v1/values")).body.data.TITLE, { en: "Shop", de: "Laden", ru: "Магазин" });
  assert.equal((await api("/v1/values?platform=tv")).status, 400);
  step("values for one user follow country, version and share-of-users rules, and can be in one language");

  // Texts
  const de = await api("/v1/texts?language=de");
  assert.equal(de.body.data.TITLE, "Laden");
  assert.deepEqual(de.body.data.CART_COUNT, { one: "{count} item", other: "{count} items" }, "falls back to English");
  assert.deepEqual(de.body.fallbacks, ["CART_COUNT"]);
  assert.equal((await api("/v1/texts?language=fr")).status, 400);
  assert.equal((await api("/v1/texts/WELCOME?language=de&name=Sam")).body.text, "Hallo Sam!");
  assert.equal((await api("/v1/texts/WELCOME?language=ru&name=Sam")).body.text, "Hi Sam!", "no Russian text: English");
  const ru5 = (await api("/v1/texts/CART_COUNT?language=ru&count=5")).body;
  assert.equal(ru5.text, "5 товаров");
  assert.equal(ru5.form, "many");
  assert.equal((await api("/v1/texts/CART_COUNT?language=ru&count=3")).body.text, "3 товара");
  assert.equal((await api("/v1/texts/CART_COUNT?count=1")).body.text, "1 item");
  assert.equal((await api("/v1/texts/CART_COUNT")).status, 400, "plural needs count");
  assert.equal((await api("/v1/texts/MAX_ITEMS")).status, 400, "not a text");
  step("texts in a language with fallbacks, and single texts with placeholders and the right plural form");

  // Translations and releases
  const progress = await api("/v1/translations");
  const byLanguage = Object.fromEntries(progress.body.data.map((l: { language: string }) => [l.language, l]));
  assert.equal(byLanguage.en.percent, 100);
  assert.equal(byLanguage.de.translated, 2);
  assert.deepEqual(byLanguage.de.missingKeys, ["CART_COUNT"]);
  assert.equal(byLanguage.ru.missing, 1);
  assert.equal(byLanguage.ru.missingWords, 1, "Hi {name}! is one word without the placeholder");
  assert.equal((await api("/v1/translations?tag=cart")).body.data.find((l: { language: string }) => l.language === "de").total, 1);
  const releases = await api("/v1/releases");
  assert.equal(releases.body.data[0].number, 1);
  assert.deepEqual(releases.body.data[0].environments, ["live"]);
  step("translation progress per language (with missing keys and words) and releases");

  // Export, for example from a CI step or for a translator
  const csv = await fetch(`${BASE}/v1/translations/export?format=csv&missing=de&languages=de`, { headers: { Authorization: `Bearer ${secret}` } });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("Content-Disposition") ?? "", /^attachment; filename=".+\.csv"$/);
  const rows = (await csv.text()).replace(/^﻿/, "").trim().split(/\r?\n/);
  assert.match(rows[0], /^Key,Form,Description,Tags,en,de$/, "the main language comes along with the missing one");
  assert.deepEqual(rows.slice(1).map((row) => row.split(",").slice(0, 2).join(",")), ["CART_COUNT,one", "CART_COUNT,other"], "only what German is missing");
  const xml = await fetch(`${BASE}/v1/translations/export?format=android&language=ru`, { headers: { Authorization: `Bearer ${secret}` } });
  assert.match(await xml.text(), /<item quantity="few">%d товара<\/item>/);
  const badFormat = await api("/v1/translations/export?format=doc");
  assert.equal(badFormat.status, 400);
  assert.equal(badFormat.body.error.type, "invalid_request");
  const badLanguage = await api("/v1/translations/export?format=json&missing=fr");
  assert.equal(badLanguage.status, 400);
  step("translations export: a CSV of what's missing in one language, Android XML with plurals, clear errors");

  // Caching
  const first = await api("/v1/keys");
  const again = await api("/v1/keys", { "If-None-Match": first.etag! });
  assert.equal(again.status, 304);
  step("ETag and If-None-Match give 304 when nothing changed");

  // Try it, from the panel
  const tried = await panel("GET", `/api/apps/${appId}/try?path=${encodeURIComponent("/v1/texts/WELCOME?language=de&name=Ada")}`);
  assert.equal(tried.status, 200);
  assert.equal(tried.body.text, "Hallo Ada!");
  const triedError = await panel("GET", `/api/apps/${appId}/try?path=${encodeURIComponent("/v1/keys/NOPE")}`);
  assert.equal(triedError.status, 404);
  step("the API docs' Try it runs requests for the signed-in user");

  // Revoke
  await panel("DELETE", `/api/apps/${appId}/api-keys/${made.apiKey.id}`);
  assert.equal((await api("/v1/app")).status, 401);
  step("a revoked key stops working at once");
} finally {
  await panel("DELETE", `/api/apps/${appId}`, { confirm: name });
  step("deleted the temporary app");
}
