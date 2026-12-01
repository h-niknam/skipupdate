// End-to-end check against a running backend (npm run dev in another terminal):
//   node test/smoke.ts [http://localhost:8788]
// Uses a fresh local database (setup must not be done yet). Creates the fixture app "Shop" with every key
// from spec/fixtures, publishes, and checks what apps receive. Leaves the app in place for the samples.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.argv[2] ?? "http://localhost:8788";
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const fixtures = join(root, "spec", "fixtures");
const fixture = JSON.parse(readFileSync(join(fixtures, "payload-v1-meta.json"), "utf8"));
const PASSWORD = "correct-horse-battery";

class Client {
  cookie = "";
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: any; headers: Headers }> {
    const init: RequestInit = { method, headers: { "X-SU-Panel": "1", ...headers, ...(this.cookie ? { Cookie: this.cookie } : {}) } };
    if (body instanceof Uint8Array) init.body = body;
    else if (body !== undefined) {
      init.body = typeof body === "string" ? body : JSON.stringify(body);
      (init.headers as Record<string, string>)["Content-Type"] ??= "application/json";
    }
    const response = await fetch(BASE + path, init);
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

async function config(token: string, platform: string, version = "1.0", build = "1", etag?: string, meta = false) {
  const query = new URLSearchParams({ platform, version, build, ...(meta ? { meta: "1" } : {}) });
  const response = await fetch(`${BASE}/v1/config?${query}`, { headers: { Authorization: `Bearer ${token}`, ...(etag ? { "If-None-Match": etag } : {}) } });
  const text = await response.text();
  return { status: response.status, etag: response.headers.get("ETag"), payload: text ? JSON.parse(text) : null, cors: response.headers.get("Access-Control-Allow-Origin") };
}

const step = (text: string) => console.log(`✓ ${text}`);

const admin = new Client();
const session = await admin.ok("GET", "/api/session");
assert.equal(session.setupNeeded, true, "Run this against a fresh local database");
assert.equal((await admin.call("POST", "/api/setup", { name: "Ada", email: "ada@example.com", password: "short" })).status, 400);
await admin.ok("POST", "/api/setup", { name: "Ada", email: "ada@example.com", password: PASSWORD });
assert.equal((await admin.ok("GET", "/api/session")).user.role, "admin");
assert.equal((await admin.call("POST", "/api/setup", { name: "Eve", email: "eve@example.com", password: PASSWORD })).status, 409);
step("setup creates the first admin once");

assert.equal((await new Client().call("GET", "/api/apps")).status, 401);
assert.equal((await admin.call("POST", "/api/apps", { name: "X" }, { "X-SU-Panel": "" })).status, 403);
step("signed-out requests and requests without the panel header are refused");

const { id: appId } = await admin.ok("POST", "/api/apps", { name: "Shop", languages: ["en", "de", "ru"], defaultLanguage: "en" });
const detail = await admin.ok("GET", `/api/apps/${appId}`);
const testToken = new URL(detail.environments.test.key).username;
const liveToken = new URL(detail.environments.live.key).username;
assert.match(testToken, /^su_test_[a-z0-9]{26}$/);
assert.match(liveToken, /^su_live_[a-z0-9]{26}$/);
assert.equal(new URL(detail.environments.test.key).host, new URL(BASE).host);
step("an app gets a Test and a Live key");

for (const image of ["3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png", "6f4b645a41a1a099fb7f69ea15361b3999ffdfc0e02495c843f2760131a0a5c1.png", "c04965ceb96cfdb1ad54f6f2432d3a0ec79c7dc3ec077ed6db1178b1a9e2d0d0.png"]) {
  const bytes = new Uint8Array(readFileSync(join(fixtures, "assets", image)));
  const uploaded = await admin.ok("POST", `/api/apps/${appId}/assets`, bytes, { "Content-Type": "image/png", "X-File-Name": encodeURIComponent(`banner-${image.slice(0, 6)}.png`) });
  assert.equal(uploaded.id, image, "asset ids are the sha256 of the file");
}
assert.equal((await admin.call("POST", `/api/apps/${appId}/assets`, new TextEncoder().encode("<svg/>"), { "Content-Type": "image/svg+xml" })).status, 400);
const asset = await fetch(`${BASE}/v1/assets/3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png`);
assert.equal(asset.status, 200);
assert.equal(asset.headers.get("Content-Type"), "image/png");
assert.match(asset.headers.get("Cache-Control") ?? "", /immutable/);
step("images upload with content-hash ids and are served publicly and cacheable");

for (const [name, key] of Object.entries<any>(fixture.keys)) {
  const created = await admin.ok("POST", `/api/apps/${appId}/keys`, {
    name, type: key.type, value: key.value, plural: key.plural === true, options: key.options, apply: key.apply,
    description: key.description, tags: key.tags,
  });
  if (key.deprecated) await admin.ok("PATCH", `/api/apps/${appId}/keys/${created.id}`, { deprecated: true });
}
assert.equal((await admin.call("POST", `/api/apps/${appId}/keys`, { name: "HOME_TITLE", type: "string", value: "x" })).status, 400);
assert.match((await admin.call("POST", `/api/apps/${appId}/keys`, { name: "BAD_COLOR", type: "color", value: { light: "blue" } })).data.error, /isn't a color/);
step(`created ${Object.keys(fixture.keys).length} keys of every type; bad values are refused with a reason`);

assert.equal((await config(testToken, "ios")).status, 404);
assert.equal((await config("su_test_nope0000000000", "ios")).status, 401);
assert.equal((await config(testToken, "windows")).status, 400);
step("the app endpoint: 404 before publishing, 401 for unknown tokens, 400 for bad platforms");

let keys = (await admin.ok("GET", `/api/apps/${appId}/keys`));
assert.equal(keys.changed.test.length, Object.keys(fixture.keys).length);
assert.equal((await admin.ok("POST", `/api/apps/${appId}/publish`, { environment: "test", note: "First values" })).release, 1);
assert.equal((await admin.call("POST", `/api/apps/${appId}/publish`, { environment: "test" })).status, 400, "nothing to publish");
const v1 = await config(testToken, "ios");
assert.equal(v1.status, 200);
assert.equal(v1.cors, "*");
assert.equal(v1.payload.release, 1);
assert.equal(v1.payload.environment, "test");
const expected = JSON.parse(readFileSync(join(fixtures, "payload-v1.json"), "utf8"));
for (const [name, key] of Object.entries<any>(expected.keys)) assert.deepEqual(v1.payload.keys[name], key, `key ${name} matches the fixture`);
assert.deepEqual(Object.keys(v1.payload.keys), Object.keys(expected.keys));
assert.equal((await config(testToken, "ios", "1.0", "1", v1.etag!)).status, 304);
assert.equal((await config(liveToken, "ios")).status, 404, "Live has nothing yet");
const withMeta = await config(testToken, "ios", "1.0", "1", undefined, true);
assert.equal(withMeta.payload.keys.HOME_TITLE.description, "Title on the home screen");
step("publishing to Test: apps get exactly the fixture payload, ETag gives 304, Live stays empty");

// The CLI, pulling from this server, must produce exactly the golden files the SDKs are built against.
const out = mkdtempSync(join(tmpdir(), "su-cli-"));
execFileSync("node", [join(root, "cli", "skipupdate.mjs"), "pull", "--key", detail.environments.test.key, "--platform", "ios",
  "--swift", join(out, "SU.swift"), "--kotlin", join(out, "SU.kt"), "--package", "com.skipupdate.sample",
  "--ts", join(out, "su.ts"), "--js", join(out, "su.js"), "--defaults", join(out, "defaults.json"), "--assets", join(out, "su-assets")], { stdio: "pipe" });
// TS/JS embed the defaults, which carry this server's release number and time: compare everything else.
const withoutDefaults = (text: string) => text.replace(/export const SU_DEFAULTS[\s\S]*?\n};\n/, "");
for (const file of ["SU.swift", "SU.kt", "su.ts", "su.js"]) {
  const strip = file.startsWith("su.") ? withoutDefaults : (t: string) => t;
  assert.equal(strip(readFileSync(join(out, file), "utf8")), strip(readFileSync(join(root, "spec", "generated", file), "utf8")), `${file} equals the golden file`);
}
// Flutter and React Native read iOS and Android; with no platform rule yet, one set of built-in values.
execFileSync("node", [join(root, "cli", "skipupdate.mjs"), "pull", "--key", detail.environments.test.key,
  "--dart", join(out, "su.dart"), "--react-native", join(out, "su.react-native.ts")], { stdio: "pipe" });
const withoutDart = (text: string) => text.replace(/const Map<String, Object\?> suDefaults = [\s\S]*?\n};\n/, "");
assert.equal(withoutDart(readFileSync(join(out, "su.dart"), "utf8")), withoutDart(readFileSync(join(root, "spec", "generated", "su.dart"), "utf8")), "su.dart equals the golden file");
assert.equal(withoutDefaults(readFileSync(join(out, "su.react-native.ts"), "utf8")), withoutDefaults(readFileSync(join(root, "spec", "generated", "su.react-native.ts"), "utf8")), "su.react-native.ts equals the golden file");
assert.match(readFileSync(join(out, "su.dart"), "utf8"), /^const Map<String, Object\?> suDefaults = \{\n  'schema': 1,/m, "one set of values");
assert.equal(JSON.parse(readFileSync(join(out, "defaults.json"), "utf8")).keys.HOME_TITLE.description, undefined);
assert.deepEqual(readFileSync(join(out, "su-assets", "3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png")), readFileSync(join(fixtures, "assets", "3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png")));
step("the CLI pulls from the server and generates the golden Swift, Kotlin, TS, JS, Dart and React Native code, plus defaults and images");

keys = await admin.ok("GET", `/api/apps/${appId}/keys`);
const byName = (name: string) => keys.keys.find((k: any) => k.name === name);
await admin.ok("POST", `/api/apps/${appId}/keys/${byName("HOME_TITLE").id}/overrides`, { platforms: ["android"], value: { en: "Welcome, Android" } });
await admin.ok("POST", `/api/apps/${appId}/keys/${byName("PRIMARY").id}/overrides`, { minVersion: "2.0", value: { light: "#00aa00" } });
await admin.ok("POST", `/api/apps/${appId}/keys/${byName("CARD_PADDING").id}/overrides`, { platforms: ["ios"], minVersion: "2.0", maxVersion: "2.9", value: 32 });
assert.equal((await admin.call("POST", `/api/apps/${appId}/keys/${byName("CARD_PADDING").id}/overrides`, { value: 1 })).status, 400, "an override needs a condition");
const preview = await admin.ok("GET", `/api/apps/${appId}/preview?platform=ios&version=2.4&build=1`);
assert.equal(preview.payload.keys.CARD_PADDING.value, 32);
assert.equal(preview.payload.keys.PRIMARY.value.light, "#00AA00");
assert.ok(preview.winners.CARD_PADDING);
assert.equal(preview.winners.HOME_TITLE, null);
assert.equal((await admin.ok("POST", `/api/apps/${appId}/publish`, { environment: "test" })).release, 2);
const android = await config(testToken, "android", "1.5", "7");
assert.deepEqual(android.payload.keys.HOME_TITLE.value, { en: "Welcome, Android", de: "Willkommen", ru: "Добро пожаловать" });
assert.deepEqual(android.payload.keys.PRIMARY.value, { light: "#0A66FF", dark: "#4C8DFF" });
const ios24 = await config(testToken, "ios", "2.4", "1");
assert.deepEqual(ios24.payload.keys.PRIMARY.value, { light: "#00AA00", dark: "#4C8DFF" });
assert.equal(ios24.payload.keys.CARD_PADDING.value, 32);
assert.equal((await config(testToken, "ios", "3.0", "1")).payload.keys.CARD_PADDING.value, 16);
assert.notEqual(ios24.etag, (await config(testToken, "ios", "1.0", "1")).etag, "different versions get different payloads");
execFileSync("node", [join(root, "cli", "skipupdate.mjs"), "pull", "--key", detail.environments.test.key, "--version", "1.5",
  "--dart", join(out, "su-2.dart"), "--react-native", join(out, "su-2.ts")], { stdio: "pipe" });
const perPlatform = readFileSync(join(out, "su-2.dart"), "utf8");
assert.match(perPlatform, /^const Map<String, Object\?> suDefaults = \{\n  'ios': \{/m, "an Android rule: built-in values per platform");
assert.match(perPlatform.slice(perPlatform.indexOf("'android': {")), /'en': 'Welcome, Android'/);
assert.match(readFileSync(join(out, "su-2.ts"), "utf8"), /"android": \{[\s\S]*"en": "Welcome, Android"/);
step("overrides by platform, version range and build: most specific wins, text and colors merge, preview agrees; Flutter and React Native code builds in each platform's values");

const live = await admin.ok("POST", `/api/apps/${appId}/publish`, { environment: "live" });
assert.equal(live.release, 2, "Live reuses the release QA saw on Test");
assert.equal((await config(liveToken, "ios")).payload.release, 2);
keys = await admin.ok("GET", `/api/apps/${appId}/keys`);
assert.equal(byName("HOME_TITLE").released, true);
assert.match((await admin.call("DELETE", `/api/apps/${appId}/keys/${byName("MAX_ITEMS").id}`)).data.error, /Deprecate/);
assert.match((await admin.call("PATCH", `/api/apps/${appId}/keys/${byName("MAX_ITEMS").id}`, { type: "float", value: 1.5 })).data.error, /locked/);
assert.match((await admin.call("PATCH", `/api/apps/${appId}/keys/${byName("MAX_ITEMS").id}`, { name: "MAX_CART" })).data.error, /name/);
const temp = await admin.ok("POST", `/api/apps/${appId}/keys`, { name: "TEMP", type: "bool", value: true });
await admin.ok("PATCH", `/api/apps/${appId}/keys/${temp.id}`, { type: "int", value: 3 });
await admin.ok("DELETE", `/api/apps/${appId}/keys/${temp.id}`);
step("publishing to Live reuses the Test release and locks released keys (no delete, type change or rename)");

const editor = new Client();
await admin.ok("POST", "/api/users", { name: "Ed", email: "ed@example.com", role: "editor", password: PASSWORD });
await editor.ok("POST", "/api/login", { email: "ed@example.com", password: PASSWORD });
assert.equal((await editor.call("POST", `/api/apps/${appId}/keys`, { name: "NEW_ONE", type: "bool", value: true })).status, 403);
assert.equal((await editor.call("PATCH", `/api/apps/${appId}/keys/${byName("MAX_ITEMS").id}`, { deprecated: true })).status, 403);
assert.equal((await editor.call("GET", "/api/users")).status, 403);
await editor.ok("PATCH", `/api/apps/${appId}/keys/${byName("HOME_TITLE").id}`, { value: { en: "Welcome back", de: "Willkommen zurück", ru: "С возвращением" } });
await editor.ok("POST", `/api/apps/${appId}/keys/${byName("MAX_ITEMS").id}/overrides`, { minVersion: "2.0", value: 9 });
assert.equal((await editor.ok("POST", `/api/apps/${appId}/publish`, { environment: "test" })).release, 3);
assert.equal((await config(testToken, "ios")).payload.keys.HOME_TITLE.value.en, "Welcome back");
assert.equal((await config(testToken, "web", "2.1")).payload.keys.MAX_ITEMS.value, 9);
assert.equal((await config(liveToken, "ios")).payload.release, 2, "Live is unchanged");
assert.equal((await editor.call("POST", "/api/login", { email: "ed@example.com", password: "wrong-password-x" })).status, 401);
step("editors change values and overrides and publish, but can't add keys or manage people");

const releases = await admin.ok("GET", `/api/apps/${appId}/releases`);
assert.deepEqual(releases.releases.map((r: any) => [r.number, r.environments]), [[3, ["test"]], [2, ["live"]], [1, []]]);
await admin.ok("POST", `/api/apps/${appId}/environments/test`, { releaseId: releases.releases.find((r: any) => r.number === 1).id });
const rolledBack = await config(testToken, "android");
assert.equal(rolledBack.payload.release, 1);
assert.equal(rolledBack.payload.keys.HOME_TITLE.value.en, "Welcome");
step("rollback: Test points at release 1 again");

const xml = `<resources><string name="home_title">Welcome from XML</string><string name="new_greeting">Good morning, %s</string>
<plurals name="cart_count"><item quantity="one">%d thing</item><item quantity="other">%d things</item></plurals></resources>`;
const importPreview = await admin.ok("POST", `/api/apps/${appId}/import?filename=strings.xml&language=en&dryRun=1`, xml, { "Content-Type": "text/plain" });
assert.deepEqual([importPreview.format, importPreview.created, importPreview.updated], ["android", 1, 2], "the format comes from the file name");
const titleChange = importPreview.changes.find((c: any) => c.key === "HOME_TITLE");
assert.equal(titleChange.kind, "update");
assert.equal(titleChange.languages.en.after, "Welcome from XML");
assert.equal(importPreview.changes.find((c: any) => c.key === "CART_COUNT").languages.en.after, "one: {count} thing · other: {count} things");
keys = await admin.ok("GET", `/api/apps/${appId}/keys`);
assert.equal(byName("HOME_TITLE").value.en, titleChange.languages.en.before, "a dry run changes nothing");
assert.equal(byName("NEW_GREETING"), undefined);
const imported = await admin.ok("POST", `/api/apps/${appId}/import?format=android&language=en`, xml, { "Content-Type": "text/plain" });
assert.deepEqual([imported.created, imported.updated], [1, 2]);
keys = await admin.ok("GET", `/api/apps/${appId}/keys`);
assert.equal(byName("NEW_GREETING").value.en, "Good morning, {arg1}");
assert.deepEqual(byName("CART_COUNT").value.en, { one: "{count} thing", other: "{count} things" });
assert.equal(byName("HOME_TITLE").value.de, "Willkommen zurück", "other languages are kept");
const editorImport = await editor.ok("POST", `/api/apps/${appId}/import?format=json&language=de`, JSON.stringify({ HOME_TITLE: "Hallo XML", BRAND_NEW: "Neu" }), { "Content-Type": "text/plain" });
assert.equal(editorImport.updated, 1);
assert.equal(editorImport.skipped[0].key, "BRAND_NEW");
const exported = await admin.call("GET", `/api/apps/${appId}/export?format=strings&language=en`);
assert.match(exported.data, /"NEW_GREETING" = "Good morning, %1\$@";/);
assert.match(exported.headers.get("Content-Disposition") ?? "", /en\.strings/);
const catalog = (await admin.call("GET", `/api/apps/${appId}/export?format=xcstrings`)).data;
assert.equal(catalog.sourceLanguage, "en");
assert.equal(catalog.strings.CART_COUNT.localizations.en.variations.plural.one.stringUnit.value, "%lld thing");
step("import (a dry-run preview, then Android XML and JSON) and export (.strings, .xcstrings) with placeholders; editors can't create keys by importing");

await admin.ok("PATCH", `/api/apps/${appId}`, { languages: ["en", "de"] });
keys = await admin.ok("GET", `/api/apps/${appId}/keys`);
assert.equal(byName("WELCOME").value.ru, undefined);
await admin.ok("PATCH", `/api/apps/${appId}`, { languages: ["en", "de", "ru"] });
step("removing a language removes its texts");

const activity = await admin.ok("GET", `/api/apps/${appId}/activity`);
assert.ok(activity.activity.some((a: any) => a.action.startsWith("published release 3") && a.user_name === "Ed"));
step("activity log records who did what");

// Put the app back to the fixture values, so the sample apps can use it: Test = release 1 values.
await admin.ok("POST", `/api/apps/${appId}/environments/test`, { releaseId: releases.releases.find((r: any) => r.number === 1).id });
console.log(`\nAll good. App ${appId}\nTest key: ${detail.environments.test.key}\nLive key: ${detail.environments.live.key}`);
