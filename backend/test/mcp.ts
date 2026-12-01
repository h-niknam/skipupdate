// Checks AI access end to end on a running backend (after test/smoke.ts made the admin):
//   node test/mcp.ts [base URL]
// Makes a temporary app and AI keys, calls the /ai/v1 API, then starts `skipupdate mcp` the way an AI tool does and drives
// every tool over JSON-RPC in a temporary project folder. Deletes everything it made.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const BASE = process.argv[2] ?? "http://localhost:8788";
const PASSWORD = "correct-horse-battery"; // the admin test/smoke.ts creates
const CLI = fileURLToPath(new URL("../../cli/skipupdate.mjs", import.meta.url));
const step = (text: string) => console.log(`✓ ${text}`);

function session() {
  let cookie = "";
  return async function panel(method: string, path: string, body?: unknown, expectOk = true) {
    const response = await fetch(BASE + path, {
      method,
      headers: { "X-SU-Panel": "1", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = response.headers.get("Set-Cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (expectOk) assert.ok(response.status < 300, `${method} ${path} → ${response.status} ${text}`);
    return { status: response.status, data };
  };
}

async function ai(key: string, method: string, path: string, body?: unknown, client = "Test runner") {
  const token = new URL(key).username;
  const response = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, "X-SU-Client": client, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

/** `skipupdate mcp` as an AI tool runs it: one JSON message per line on stdin and stdout. */
function mcp(key: string, folder: string) {
  const child = spawn(process.execPath, [CLI, "mcp"], { cwd: folder, env: { ...process.env, SKIPUPDATE_KEY: key }, stdio: ["pipe", "pipe", "pipe"] });
  let buffer = "";
  let nextId = 1;
  const waiting = new Map<number, (message: any) => void>();
  const write = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (!line.trim()) continue;
      const message = JSON.parse(line);
      if (message.method === "roots/list") write({ jsonrpc: "2.0", id: message.id, result: { roots: [{ uri: pathToFileURL(folder).href, name: "project" }] } });
      else if (waiting.has(message.id)) { waiting.get(message.id)!(message); waiting.delete(message.id); }
    }
  });
  const call = (method: string, params?: unknown) => new Promise<any>((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    write({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });
  });
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const answer = await call("tools/call", { name, arguments: args });
    assert.ok(answer.result, `${name}: ${JSON.stringify(answer.error)}`);
    const text = answer.result.content[0].text as string;
    return { error: answer.result.isError === true, text, data: answer.result.isError ? null : JSON.parse(text) };
  };
  return { call, tool, notify: (method: string) => write({ jsonrpc: "2.0", method }), close: () => child.kill() };
}

const admin = session();
await admin("POST", "/api/login", { email: "ada@example.com", password: PASSWORD });
const name = `AI check ${Date.now()}`;
const { data: { id: appId } } = await admin("POST", "/api/apps", { name, languages: ["en", "de"], defaultLanguage: "en" });
const editorEmail = `editor-${Date.now()}@example.com`;
let editorId: string | null = null;
const project = mkdtempSync(join(tmpdir(), "su-mcp-"));
let server: ReturnType<typeof mcp> | null = null;
try {
  const add = async (body: Record<string, unknown>) => (await admin("POST", `/api/apps/${appId}/keys`, body)).data;
  await add({ name: "HOME_TITLE", type: "text", value: { en: "Welcome", de: "Willkommen" }, description: "Title on the home screen", tags: ["home"] });
  await add({ name: "CART_COUNT", type: "text", plural: true, value: { en: { one: "{count} item", other: "{count} items" } }, description: "Items in the cart" });
  const promo = await add({ name: "OLD_PROMO", type: "text", value: { en: "Spring sale" }, description: "Old banner text" });
  const support = await add({ name: "SUPPORT_URL", type: "url", value: "https://example.com/help", description: "Help page" });
  await admin("POST", `/api/apps/${appId}/publish`, { environment: "live" });
  await admin("PATCH", `/api/apps/${appId}/keys/${promo.id}`, { deprecated: true });
  await admin("PATCH", `/api/apps/${appId}/keys/${support.id}`, { value: "https://example.com/new-help" }); // not published
  await add({ name: "DRAFT_ONLY", type: "bool", value: true, description: "Not published" });
  step("made a temporary app with texts, a plural, a URL, a deprecated key and an unpublished key; published to Live");

  // AI keys in the panel
  const { data: made } = await admin("POST", "/api/me/ai-keys", { name: "Test runner", access: "draft" });
  const key = made.key as string;
  assert.match(key, /^https?:\/\/su_ai_[a-z0-9]{32}@/);
  const { data: readOnly } = await admin("POST", "/api/me/ai-keys", { name: "Test runner (look only)", access: "read" });
  const { data: listed } = await admin("GET", "/api/me/ai-keys");
  assert.ok(listed.aiKeys.some((k: { name: string; access: string }) => k.name === "Test runner" && k.access === "draft"));
  assert.ok(!JSON.stringify(listed).includes(new URL(key).username), "the full key is never listed");
  step("AI keys are shown once, listed by hint, and can look only or also make changes");

  // The API behind skipupdate mcp
  assert.equal((await fetch(`${BASE}/ai/v1/me`)).status, 401);
  const me = await ai(key, "GET", "/ai/v1/me");
  assert.equal(me.body.user.name, "Ada");
  assert.equal(me.body.can.publish, false);
  assert.ok(me.body.apps.some((a: { id: string }) => a.id === appId));
  const listing = (await ai(key, "GET", `/ai/v1/apps/${appId}/keys`)).body;
  const state = (n: string) => listing.keys.find((k: { name: string }) => k.name === n);
  assert.deepEqual([state("HOME_TITLE").live, state("DRAFT_ONLY").live, state("OLD_PROMO").live], ["published", "not_published", "changed"]);
  assert.equal(state("SUPPORT_URL").onLive.value, "https://example.com/help", "what Live has, next to the current value");
  assert.equal((await ai(key, "POST", `/ai/v1/apps/${appId}/publish`)).status, 404, "there's no way to publish");
  const secret = await ai(key, "POST", `/ai/v1/apps/${appId}/keys`, { name: "STRIPE", type: "string", value: "sk_live_abcdefghijklmnop1234", description: "x" });
  assert.equal(secret.body.error.type, "looks_like_secret");
  const looking = await ai(readOnly.key, "POST", `/ai/v1/apps/${appId}/keys`, { name: "NOPE", type: "bool", value: true });
  assert.equal(looking.body.error.type, "read_only");
  const locked = await ai(key, "PATCH", `/ai/v1/apps/${appId}/keys/HOME_TITLE`, { type: "int" });
  assert.equal(locked.body.error.type, "not_for_ai");
  const stale = await ai(key, "PATCH", `/ai/v1/apps/${appId}/keys/HOME_TITLE`, { value: { de: "Hallo" }, expectedUpdatedAt: 1 });
  assert.equal(stale.status, 409);
  const merged = await ai(key, "PATCH", `/ai/v1/apps/${appId}/keys/HOME_TITLE`, { value: { de: "Hallo" }, expectedUpdatedAt: state("HOME_TITLE").updatedAt });
  assert.deepEqual(merged.body.key.value, { en: "Welcome", de: "Hallo" }, "other languages stay");
  const built = (await ai(key, "GET", `/ai/v1/apps/${appId}/payload?platform=ios&version=1.0`)).body;
  assert.equal(built.payload.environment, "draft");
  assert.equal(built.payload.keys.DRAFT_ONLY.value, true, "a key never published uses its current value");
  assert.equal(built.payload.keys.SUPPORT_URL.value, "https://example.com/help", "a published key keeps its published value");
  assert.deepEqual([built.newKeys, built.unpublishedChanges], [["DRAFT_ONLY"], ["HOME_TITLE", "SUPPORT_URL"]]);
  const current = (await ai(key, "GET", `/ai/v1/apps/${appId}/payload?platform=ios&values=current`)).body;
  assert.equal(current.payload.keys.SUPPORT_URL.value, "https://example.com/new-help");
  step("the AI API: who you are, keys with their Test/Live state, no publishing, no secrets, look-only keys, locked fields, conflicts, merged texts");

  // Editors' AI can't add keys, like editors
  const { data: editor } = await admin("POST", "/api/users", { name: "Eve", email: editorEmail, role: "editor", password: "temporary-password-1" });
  editorId = editor.id;
  const eve = session();
  await eve("POST", "/api/login", { email: editorEmail, password: "temporary-password-1" });
  const { data: eveKey } = await eve("POST", "/api/me/ai-keys", { name: "Eve's AI", access: "draft" });
  const eveMe = await ai(eveKey.key, "GET", "/ai/v1/me");
  assert.equal(eveMe.body.can.addKeys, false);
  assert.equal((await ai(eveKey.key, "POST", `/ai/v1/apps/${appId}/keys`, { name: "EVE_KEY", type: "bool", value: true })).status, 403);
  assert.equal((await ai(eveKey.key, "PATCH", `/ai/v1/apps/${appId}/keys/HOME_TITLE`, { value: { de: "Willkommen" } })).status, 200, "but can change values");
  step("an editor's AI can change values but not add keys");

  // skipupdate mcp, as an AI tool runs it
  server = mcp(key, project);
  const init = await server.call("initialize", { protocolVersion: "2025-06-18", capabilities: { roots: { listChanged: true } }, clientInfo: { name: "claude-code", version: "1.0" } });
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.match(init.result.instructions, /ensure_text/);
  server.notify("notifications/initialized");
  const { result: { tools } } = await server.call("tools/list");
  assert.deepEqual(tools.map((t: { name: string }) => t.name), ["skipupdate_status", "link_project", "find_keys", "get_key", "ensure_text", "ensure_value", "change_value", "check_code", "generate_code"]);
  mkdirSync(join(project, "App", "su-assets"), { recursive: true });
  writeFileSync(join(project, "App", "SU.swift"), "// Generated by SkipUpdate. Do not edit: run the SkipUpdate CLI again to update.\n");
  const status = await server.tool("skipupdate_status");
  assert.equal(status.data.project.linked, false);
  assert.match(status.data.next, /link_project/);
  assert.deepEqual(status.data.project.generated_files_found, ["App/SU.swift"]);
  assert.deepEqual(status.data.project.image_folders_found, ["App/su-assets"]);
  const notLinked = await server.tool("ensure_text", { text: "Hi", context: "x" });
  assert.ok(notLinked.error && /isn't linked/.test(notLinked.text));
  step("skipupdate mcp starts like an AI tool expects: protocol, instructions, 9 tools, and it asks to link the project first");

  const linked = await server.tool("link_project", { app: name, platform: "ios", swift: "App/SU.swift", defaults: "App/su-defaults.json", assets: "App/su-assets", version: "1.0" });
  assert.match(linked.data.linked, new RegExp(name));
  assert.match(linked.data.replaced, /App\/SU\.swift/, "it says which existing file it replaced");
  assert.match(linked.data.built_in_values, /DRAFT_ONLY isn't published yet, so it uses its current value/);
  assert.match(linked.data.built_in_values, /Not built in yet: the unpublished changes to SUPPORT_URL\./, "Eve put HOME_TITLE back to what Live has");
  const config = JSON.parse(readFileSync(join(project, "skipupdate.json"), "utf8"));
  assert.deepEqual([config.app, config.platform, config.swift], [appId, "ios", "App/SU.swift"]);
  assert.match(readFileSync(join(project, "App/SU.swift"), "utf8"), /public static var HOME_TITLE: String/);
  const defaults = JSON.parse(readFileSync(join(project, "App/su-defaults.json"), "utf8"));
  assert.equal(defaults.environment, "draft");
  assert.equal(defaults.keys.SUPPORT_URL.value, "https://example.com/help", "a build never ships unpublished changes");
  assert.equal(defaults.keys.DRAFT_ONLY.value, true);
  assert.equal((await server.tool("link_project", { app: name, platform: "ios", swift: "../outside/SU.swift", defaults: "x.json" })).error, true, "paths stay inside the project");
  step("link_project writes skipupdate.json, says what it replaced, and builds in published values (current ones only for new keys)");

  const reused = await server.tool("ensure_text", { text: "Welcome", context: "Big title on the home screen" });
  assert.equal(reused.data.result, "reused");
  assert.equal(reused.data.use, "SUString.HOME_TITLE");
  const created = await server.tool("ensure_text", { text: "Try again", context: "Button on the payment error screen", name: "PAYMENT_RETRY_BUTTON", tags: ["checkout"] });
  assert.equal(created.data.result, "created");
  assert.equal(created.data.use, "SUString.PAYMENT_RETRY_BUTTON");
  assert.ok(created.data.warnings.some((w: string) => /isn't published yet/.test(w)));
  assert.ok(created.data.warnings.some((w: string) => /PAYMENT_RETRY_BUTTON has no German text yet/.test(w)));
  assert.match(readFileSync(join(project, "App/SU.swift"), "utf8"), /PAYMENT_RETRY_BUTTON/, "the generated code has the new key right away");
  const greeting = await server.tool("ensure_text", { text: "Hi {name}, welcome back!", context: "Greeting on the home screen", name: "HOME_GREETING" });
  assert.equal(greeting.data.use, "SUString.HOME_GREETING(name: name)");
  const items = await server.tool("ensure_text", { forms: { one: "{count} item", other: "{count} items" }, context: "Cart badge" });
  assert.equal(items.data.result, "reused");
  assert.equal(items.data.use, "SUString.CART_COUNT(count: count)");
  const differs = await server.tool("ensure_text", { text: "Welcome home!", context: "Home title", name: "HOME_TITLE" });
  assert.equal(differs.data.result, "exists");
  assert.ok(differs.data.warnings.some((w: string) => /not “Welcome home!”/.test(w)), "never overwrites a text");
  const deprecated = await server.tool("ensure_text", { text: "Spring sale", context: "Banner on the home screen", name: "HOME_SALE_BANNER" });
  assert.equal(deprecated.data.result, "created", "a deprecated key with the same text isn't reused");
  const wrongType = await server.tool("ensure_text", { text: "Help", context: "Help link", name: "SUPPORT_URL" });
  assert.equal(wrongType.data.result, "exists_but_unusable");
  const leaked = await server.tool("ensure_text", { text: "password: hunter2hunter2", context: "x", name: "PW" });
  assert.equal(leaked.error, true);
  step("ensure_text reuses texts (also plurals), adds new ones with warnings, never overwrites, skips deprecated keys, refuses secrets");

  const url = await server.tool("ensure_value", { name: "HELP_URL", type: "url", value: "https://example.com/new-help", context: "Help page" });
  assert.equal(url.data.result, "reused");
  assert.equal(url.data.use, "SUURL.SUPPORT_URL");
  const limit = await server.tool("ensure_value", { name: "MAX_CART_ITEMS", type: "int", value: 20, context: "Most items in the cart" });
  assert.equal(limit.data.result, "created");
  assert.equal(limit.data.use, "SUInt.MAX_CART_ITEMS");
  const color = await server.tool("ensure_value", { name: "BRAND_COLOR", type: "color", value: "#0A66FF", context: "Brand color" });
  assert.equal(color.data.key.value.light, "#0A66FF");
  assert.equal((await server.tool("ensure_value", { name: "HOME_TITLE", type: "int", value: 1, context: "x" })).data.result, "exists_but_unusable");
  step("ensure_value reuses an equal URL, adds numbers and colors, and won't use a key of another type");

  const before = await server.tool("get_key", { name: "HOME_TITLE" });
  assert.equal(before.data.in_a_live_release, true);
  const newVersions = await server.tool("change_value", { name: "HOME_TITLE", text: "Welcome back", only_from_version: "2.0", expected_updated_at: before.data.updated_at });
  assert.ok(newVersions.data.warnings.some((w: string) => /2\.0 and later get the new value/.test(w)));
  assert.equal(newVersions.data.key.texts.en, "Welcome", "the default stays for older versions");
  assert.equal(newVersions.data.key.rules[0].who, "app version 2.0 and later");
  const conflict = await server.tool("change_value", { name: "HOME_TITLE", translations: { de: "Hallo" }, expected_updated_at: before.data.updated_at });
  assert.ok(conflict.error && /changed since you read it/.test(conflict.text));
  const supportKey = await server.tool("get_key", { name: "SUPPORT_URL" });
  assert.deepEqual(supportKey.data.on_live, { value: "https://example.com/help", rules: 0 });
  const typo = await server.tool("get_key", { name: "HOME_TITEL" });
  assert.ok(typo.error && /Did you mean HOME_TITLE/.test(typo.text));
  const found = await server.tool("find_keys", { query: "try again" });
  assert.equal(found.data.found[0].name, "PAYMENT_RETRY_BUTTON");
  step("change_value adds a version rule instead of changing old versions, refuses stale changes; get_key and find_keys");

  writeFileSync(join(project, "App/Home.swift"), [
    "title.text = SUString.HOME_TITLE",
    "retry.setTitle(SUString.PAYMENT_RETRY_BUTTON, for: .normal)",
    "banner.text = SUString.OLD_PROMO",
    "subtitle.text = SUString.HOME_TITEL",
    "view.backgroundColor = SUColor.HOME_TITLE",
    "greeting.text = SUString.HOME_GREETING",
    "let promo = su.string(\"OLD_PROMO\")",
    "if SU.shared.bool(\"NOPE_FLAG\") { }",
    "let items = SU.shared.string(\"CART_COUNT\")",
    ...Array.from({ length: 6 }, (_, i) => `label${i}.text = SUString.OLD_PROMO + SUString.OLD_PROMO`),
  ].join("\n"));
  const checked = await server.tool("check_code");
  const problems = checked.data.problems.join("\n");
  const warnings = checked.data.warnings.join("\n");
  assert.match(problems, /HOME_TITEL doesn't exist.*Did you mean HOME_TITLE/);
  assert.match(problems, /SUColor\.HOME_TITLE.*it's SUString\.HOME_TITLE/);
  assert.match(problems, /call it as SUString\.HOME_GREETING\(name: name\)/);
  assert.match(problems, /bool\("NOPE_FLAG"\).*NOPE_FLAG doesn't exist/, "runtime reads are checked too");
  assert.match(problems, /string\("CART_COUNT"\).*plural Text, so read it as SUString\.CART_COUNT\(count: count\)/);
  assert.match(warnings, /Deprecated, but still used: OLD_PROMO \(App\/Home\.swift:3, App\/Home\.swift:10, App\/Home\.swift:11, App\/Home\.swift:12, App\/Home\.swift:13 and 2 more\)/, "every place, each line once");
  assert.match(warnings, /OLD_PROMO \(App\/Home\.swift:7, read through the runtime API\)/);
  assert.match(warnings, /Not published yet: .*PAYMENT_RETRY_BUTTON/);
  assert.match(warnings, /No German text yet: .*PAYMENT_RETRY_BUTTON/, "grouped by language, with the key names");
  assert.match(warnings, /Added or changed by AI, and nobody has looked at them yet: .*PAYMENT_RETRY_BUTTON/);
  assert.equal(checked.data.warnings.filter((w: string) => w.startsWith("Not published yet")).length, 1, "one line per kind");
  assert.equal(checked.data.generated_code, "Up to date.");
  const regenerated = await server.tool("generate_code");
  assert.deepEqual(regenerated.data.written, []);
  assert.match(regenerated.data.built_in_values, /aren't published yet, so they use their current values/);
  assert.match(regenerated.data.built_in_values, /Not built in yet: the unpublished changes to .*SUPPORT_URL/);
  step("check_code finds typos, wrong types and call shapes (also in runtime reads), and groups warnings with every place; generate_code keeps files steady");

  // What people see
  const { data: { keys } } = await admin("GET", `/api/apps/${appId}/keys`);
  const byAi = keys.filter((k: { aiChangedAt: number | null }) => k.aiChangedAt).map((k: { name: string }) => k.name).sort();
  assert.ok(byAi.includes("PAYMENT_RETRY_BUTTON") && byAi.includes("HOME_TITLE") && !byAi.includes("SUPPORT_URL"));
  const { data: changes } = await admin("GET", `/api/apps/${appId}/changes?environment=test`);
  assert.ok(changes.aiChanged.includes("PAYMENT_RETRY_BUTTON"));
  const { data: { activity } } = await admin("GET", `/api/apps/${appId}/activity`);
  assert.ok(activity.some((a: { via: string | null; subject: string }) => a.via === "Claude Code" && a.subject === "PAYMENT_RETRY_BUTTON"));
  await admin("POST", `/api/apps/${appId}/publish`, { environment: "test" });
  const { data: after } = await admin("GET", `/api/apps/${appId}/keys`);
  assert.ok(after.keys.every((k: { aiChangedAt: number | null }) => !k.aiChangedAt), "publishing clears the marks");
  step("people see “by AI” on keys, in Publish and in the activity log (with the tool's name); publishing clears the marks");

  // Flutter and React Native: one codebase for iOS and Android, so the built-in values come from both platforms.
  const homeTitle = after.keys.find((k: { name: string }) => k.name === "HOME_TITLE");
  await admin("POST", `/api/apps/${appId}/keys/${homeTitle.id}/overrides`, { platforms: ["android"], value: { en: "Welcome, Android" } });
  await admin("POST", `/api/apps/${appId}/publish`, { environment: "live" });
  const flutterApp = join(project, "flutter_app");
  mkdirSync(join(flutterApp, "lib"), { recursive: true });
  const flutter = mcp(key, flutterApp);
  await flutter.call("initialize", { protocolVersion: "2025-06-18", capabilities: { roots: {} }, clientInfo: { name: "Claude Code", version: "1" } });
  flutter.notify("notifications/initialized");
  assert.equal((await flutter.tool("link_project", { app: name, platform: "flutter", swift: "nope" })).error, true, "Flutter needs dart");
  const flutterLinked = await flutter.tool("link_project", { app: name, platform: "flutter", dart: "lib/su.dart", assets: "assets/su-assets", version: "1.0" });
  assert.deepEqual(flutterLinked.data.wrote, ["skipupdate.json", "lib/su.dart (new)"]);
  assert.match(flutterLinked.data.tip, /SkipUpdateScope/);
  assert.match(flutterLinked.data.tip, /Declare assets\/su-assets\/ under flutter: assets:/);
  const dart = readFileSync(join(flutterApp, "lib", "su.dart"), "utf8");
  assert.match(dart, /^import 'package:skipupdate\/skipupdate\.dart';$/m);
  assert.match(dart, /'ios': \{[\s\S]*'android': \{[\s\S]*'Welcome, Android'/, "an Android rule: values per platform");
  assert.match(dart, /static String CART_COUNT\(\{required int count\}\) => _su\.plural\('CART_COUNT', count\);/);
  assert.equal(existsSync(join(flutterApp, "su-defaults.json")), false, "no separate defaults file");
  const cart = await flutter.tool("find_keys", { query: "cart" });
  assert.equal(cart.data.found[0].use, "SUString.CART_COUNT(count: count)", "Dart names its arguments");
  writeFileSync(join(flutterApp, "lib", "home.dart"), [
    "Text(SUString.HOME_TITEL)",
    "final max = SU.integer('HOME_TITLE');",
    "final ok = SUString.CART_COUNT(count: 2);",
  ].join("\n"));
  const flutterChecked = await flutter.tool("check_code");
  const flutterProblems = flutterChecked.data.problems.join("\n");
  assert.match(flutterProblems, /HOME_TITEL doesn't exist.*Did you mean HOME_TITLE/);
  assert.match(flutterProblems, /integer\("HOME_TITLE"\) \(lib\/home\.dart:2\).*Text, so read it as SUString\.HOME_TITLE/, "Dart's runtime reads, in single quotes");
  assert.equal(flutterChecked.data.generated_code, "Up to date.");
  flutter.close();

  const rnApp = join(project, "rn_app");
  mkdirSync(join(rnApp, "src"), { recursive: true });
  const rn = mcp(key, rnApp);
  await rn.call("initialize", { protocolVersion: "2025-06-18", capabilities: { roots: {} }, clientInfo: { name: "Cursor", version: "1" } });
  rn.notify("notifications/initialized");
  const rnLinked = await rn.tool("link_project", { app: name, platform: "react-native", ts: "src/su.ts" });
  assert.deepEqual(rnLinked.data.wrote, ["skipupdate.json", "src/su.ts (new)"]);
  assert.match(rnLinked.data.tip, /useSkipUpdate\(\)/);
  const ts = readFileSync(join(rnApp, "src", "su.ts"), "utf8");
  assert.match(ts, /^import \{ SU, type SUDefaults \} from "skipupdate-react-native";$/m);
  assert.match(ts, /export const SU_DEFAULTS: SUDefaults = \{\n  "ios": \{/);
  assert.equal((await rn.tool("find_keys", { query: "cart" })).data.found[0].use, "SUString.CART_COUNT(count)");
  rn.close();
  step("Flutter and React Native: link_project writes su.dart / su.ts with values per platform when a platform rule differs, Dart's call shapes, and check_code reads Dart");

  await admin("DELETE", `/api/me/ai-keys/${made.aiKey.id}`);
  assert.equal((await ai(key, "GET", "/ai/v1/me")).status, 401);
  const revoked = await server.tool("skipupdate_status");
  assert.ok(revoked.error && /doesn't work anymore/.test(revoked.text));
  await admin("DELETE", `/api/me/ai-keys/${readOnly.aiKey.id}`);
  step("a revoked AI key stops working at once, also in a running skipupdate mcp");
} finally {
  server?.close();
  rmSync(project, { recursive: true, force: true });
  if (editorId) await admin("DELETE", `/api/users/${editorId}`, undefined, false);
  await admin("DELETE", `/api/apps/${appId}`, { confirm: name }, false);
  step("deleted the temporary app, person and project folder");
}
if (existsSync(project)) throw new Error("the project folder is still there");
