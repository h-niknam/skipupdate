// node --test cli/test/*.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { listsAssets, makeDartFile, makeSwiftFile } from "../build.mjs";
import { gradlePluginModules, pluginSetups, readPluginSetup } from "../mcp.mjs";

const cli = join(dirname(fileURLToPath(import.meta.url)), "..", "skipupdate.mjs");

/** A project folder with these files (path → text). */
function project(files) {
  const dir = mkdtempSync(join(tmpdir(), "su-mcp-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

/** An Android Studio project with the SkipUpdate Gradle plugin in its app module. */
const PLUGIN_APP = {
  "settings.gradle.kts": 'include(":app")\n',
  "build.gradle.kts": 'plugins {\n    id("com.android.application") version "9.4.1" apply false\n    id("com.skipupdate") version "0.2.0" apply false\n}\n',
  "app/build.gradle.kts": 'plugins {\n    id("com.android.application")\n    id("com.skipupdate") version "0.2.0"\n}\n\nskipupdate {\n    testKey = "https://su_test_abcdefgh@skipupdate.com"\n}\n',
};

test("finds the Gradle modules that use the SkipUpdate Gradle plugin", () => {
  assert.deepEqual(gradlePluginModules(project(PLUGIN_APP)), ["app"]);
  assert.deepEqual(gradlePluginModules(project({ "app/build.gradle": "plugins {\n    id 'com.android.application'\n    id 'com.skipupdate' version '0.2.0'\n}\n" })), ["app"]);
  assert.deepEqual(gradlePluginModules(project({ "app/build.gradle.kts": 'plugins {\n    alias(libs.plugins.skipupdate)\n}\n\nskipupdate {\n    testKey = "…"\n}\n' })), ["app"]);
  // Only declared (apply false) is not using it, and neither is an app without it.
  assert.deepEqual(gradlePluginModules(project({
    "build.gradle.kts": 'plugins {\n    id("com.skipupdate") version "0.2.0" apply false\n}\n',
    "app/build.gradle.kts": 'plugins {\n    id("com.android.application")\n}\n',
    "app/build/generated/build.gradle.kts": 'plugins { id("com.skipupdate") }\n',
  })), []);
});

/** A pretend SkipUpdate server for the AI endpoints. `state.newKeys`: the keys that were never published. */
function fakeServer(state) {
  const app = { id: "app_1", name: "Shop", languages: ["en"], defaultLanguage: "en", keyCount: 2, testRelease: 1, liveRelease: 1 };
  const keys = [
    { name: "HOME_TITLE", type: "text", value: { en: "Welcome" }, updatedAt: 1000 },
    { name: "PAY_BUTTON", type: "text", value: { en: "Pay {amount}" }, updatedAt: 2000 },
  ];
  return createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const send = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/ai/v1/me") {
      return send(200, { user: { name: "Sam", role: "admin" }, aiKey: { name: "Laptop", access: "draft" }, can: { addKeys: true, changeValues: true }, apps: [app] });
    }
    if (url.pathname === `/ai/v1/apps/${app.id}/keys`) return send(200, { app, keys });
    // What apps download with their client keys (the Vite and Metro plugins too): state.test and state.live.
    if (url.pathname === "/v1/config") {
      state.asked?.push(["platform", "version", "build"].map((name) => url.searchParams.get(name)).join(" "));
      const payload = (req.headers.authorization ?? "").startsWith("Bearer su_live_") ? state.live : state.test;
      return payload ? send(200, payload) : send(404, { error: { type: "not_found", message: "Nothing published." } });
    }
    if (url.pathname.startsWith("/v1/assets/")) {
      res.writeHead(200, { "Content-Type": "image/png" });
      return res.end(`png ${url.pathname.slice(11)}`);
    }
    if (url.pathname === `/ai/v1/apps/${app.id}/payload`) {
      const payload = { schema: 1, app: app.name, environment: "test", languages: ["en"], defaultLanguage: "en", keys: Object.fromEntries(keys.map((k) => [k.name, { type: k.type, value: k.value }])) };
      return send(200, { payload, newKeys: state.newKeys, unpublishedChanges: [] });
    }
    send(404, { error: { type: "not_found", message: "Not here." } });
  });
}

/** `skipupdate mcp` talking to [port]. call(tool, args) gives the tool's answer, parsed. */
async function startMcp(port) {
  const child = spawn(process.execPath, [cli, "mcp"], {
    env: { ...process.env, SKIPUPDATE_KEY: `http://su_ai_${"a".repeat(32)}@127.0.0.1:${port}` },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const waiting = new Map();
  let buffer = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      waiting.get(message.id)?.(message);
    }
  });
  let id = 0;
  const request = (method, params) => new Promise((resolve) => {
    waiting.set(++id, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test" } });
  return {
    async call(name, args) {
      const { result } = await request("tools/call", { name, arguments: args });
      if (result.isError) throw new Error(result.content[0].text);
      return JSON.parse(result.content[0].text);
    },
    stop: () => child.kill(),
  };
}

test("Gradle plugin projects: the MCP server only writes su-new-keys.json, with the keys that aren't published yet", async (t) => {
  const state = { newKeys: ["PAY_BUTTON"] };
  const server = fakeServer(state);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const mcp = await startMcp(server.address().port);
  t.after(() => {
    mcp.stop();
    server.close();
  });
  const dir = project(PLUGIN_APP);

  const status = await mcp.call("skipupdate_status", { project_dir: dir });
  assert.equal(status.project.gradle_plugin, "app uses the SkipUpdate Gradle plugin, which makes the code when the app builds.");
  assert.match(status.next, /platform android\. No paths needed\.$/);

  // No kotlin, kotlin_package or defaults: the plugin makes SU.kt, the built-in values and the images.
  const linked = await mcp.call("link_project", { app: "Shop", platform: "android", project_dir: dir });
  assert.deepEqual(linked.wrote, ["skipupdate.json", "app/su-new-keys.json (new)"]);
  assert.match(linked.tip, /^The SkipUpdate Gradle plugin makes SUString and the others when the app builds/);
  assert.match(linked.built_in_values, /PAY_BUTTON isn't published yet, so su-new-keys\.json adds it to the code with its current value/);
  const file = JSON.parse(readFileSync(join(dir, "app", "su-new-keys.json"), "utf8"));
  assert.equal(file.defaultLanguage, "en");
  assert.deepEqual(file.keys, { PAY_BUTTON: { type: "text", value: { en: "Pay {amount}" } } });
  assert.equal(existsSync(join(dir, "app", "src")), false);

  // A built-in values file from the CLI would stop the plugin's build: it says to delete it.
  mkdirSync(join(dir, "app", "src", "main", "assets"), { recursive: true });
  writeFileSync(join(dir, "app", "src", "main", "assets", "su-defaults.json"), "{}\n");
  const again = await mcp.call("skipupdate_status", { project_dir: dir });
  assert.equal(again.generated_code, "Up to date. The SkipUpdate Gradle plugin makes SU.kt and the built-in values when the app builds. "
    + "Delete app/src/main/assets/su-defaults.json: old copies from before the SkipUpdate Gradle plugin stop the build.");

  // Once every key is published, the file goes.
  state.newKeys = [];
  const generated = await mcp.call("generate_code", { project_dir: dir });
  assert.deepEqual(generated.written, ["app/su-new-keys.json (removed: every key is published)"]);
  assert.equal(existsSync(join(dir, "app", "su-new-keys.json")), false);
});

test("finds SkipUpdate's Vite and Metro plugins, and the keys and options their config says plainly", () => {
  const vite = readPluginSetup("vite", [
    'import { defineConfig } from "vite";',
    'import su from "skipupdate/vite";',
    "",
    "export default defineConfig({",
    "  plugins: [",
    "    react(),",
    "    su({",
    '      testKey: "https://su_test_abc@skipupdate.com", // Test (keys in comments: "file: x")',
    "      liveKey: 'https://su_live_abc@skipupdate.com',",
    '      file: "app/values.ts",',
    "      autoStart: false,",
    "    }),",
    "  ],",
    '  build: { lib: { file: "not this one" } },',
    "});",
  ].join("\n"));
  assert.deepEqual(vite, { keys: { testKey: "https://su_test_abc@skipupdate.com", liveKey: "https://su_live_abc@skipupdate.com" }, options: { file: "app/values.ts", autoStart: false } });
  const fromEnv = readPluginSetup("vite", 'import skipupdate from "skipupdate/vite";\nexport default { plugins: [skipupdate({ testKey: process.env.SU_TEST_KEY })] };\n');
  assert.deepEqual(fromEnv, { keys: { testKey: undefined, liveKey: undefined }, options: {} });
  const metro = readPluginSetup("metro", [
    'const { getDefaultConfig } = require("expo/metro-config");',
    'const { withSkipUpdate } = require("skipupdate-react-native/metro");',
    "",
    "const config = getDefaultConfig(__dirname);",
    "module.exports = withSkipUpdate(config, {",
    '  testKey: "https://su_test_abc@skipupdate.com",',
    '  liveKey: "https://su_live_abc@skipupdate.com",',
    '  assets: "assets/images/su",',
    '  version: "2.0.0",',
    "});",
  ].join("\n"));
  assert.deepEqual(metro, { keys: { testKey: "https://su_test_abc@skipupdate.com", liveKey: "https://su_live_abc@skipupdate.com" }, options: { assets: "assets/images/su", version: "2.0.0" } });
  assert.equal(readPluginSetup("vite", 'import react from "@vitejs/plugin-react";\nexport default { plugins: [react()] };\n'), null);

  const dir = project({
    "web/vite.config.ts": 'import skipupdate from "skipupdate/vite";\nexport default { plugins: [skipupdate({ testKey: "https://su_test_abc@x.com" })] };\n',
    "web/tsconfig.json": "{}\n",
    "mobile/metro.config.js": 'const { withSkipUpdate } = require("skipupdate-react-native/metro");\nmodule.exports = withSkipUpdate({}, { testKey: "https://su_test_abc@x.com" });\n',
    "web/node_modules/other/vite.config.js": 'import skipupdate from "skipupdate/vite";\n',
  });
  assert.deepEqual(pluginSetups(dir).map((s) => [s.kind, s.dir, s.config, s.file]), [
    ["metro", "mobile", "mobile/metro.config.js", "mobile/src/su.js"],
    ["vite", "web", "web/vite.config.ts", "web/src/su.ts"],
  ]);
});

const TEST_VALUES = { schema: 1, app: "Shop", environment: "test", release: 3, languages: ["en"], defaultLanguage: "en", keys: {
  HOME_TITLE: { type: "text", value: { en: "Welcome" } },
  BANNER: { type: "image", value: { light: "abc123.png" } },
} };
const LIVE_VALUES = { ...TEST_VALUES, environment: "live", release: 2, keys: { HOME_TITLE: { type: "text", value: { en: "Welcome back" } } } };

async function mcpWith(t, state) {
  const server = fakeServer(state);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const mcp = await startMcp(server.address().port);
  t.after(() => {
    mcp.stop();
    server.close();
  });
  const host = `127.0.0.1:${server.address().port}`;
  return { mcp, keys: { test: `http://su_test_abcdefgh12345678@${host}`, live: `http://su_live_abcdefgh12345678@${host}` } };
}

test("Vite plugin projects: su-new-keys.json, and src/su.ts made the way the plugin makes it when vite.config has the keys", async (t) => {
  const state = { newKeys: ["PAY_BUTTON"], test: TEST_VALUES, live: LIVE_VALUES };
  const { mcp, keys } = await mcpWith(t, state);
  const config = `import { defineConfig } from "vite";\nimport skipupdate from "skipupdate/vite";\n\nexport default defineConfig({\n  plugins: [skipupdate({ testKey: "${keys.test}", liveKey: "${keys.live}" })],\n});\n`;
  const dir = project({ "vite.config.ts": config, "tsconfig.json": "{}\n", "package.json": '{ "name": "shop", "version": "1.2.0" }\n' });

  const status = await mcp.call("skipupdate_status", { project_dir: dir });
  assert.deepEqual(status.project.plugins, ["vite.config.ts uses SkipUpdate's Vite plugin, which makes src/su.ts each time the app runs or builds."]);
  assert.match(status.next, /platform web\. No paths needed\.$/);

  const linked = await mcp.call("link_project", { app: "Shop", platform: "web", project_dir: dir });
  assert.deepEqual(linked.wrote, ["skipupdate.json", "su-new-keys.json (new)", "src/su.ts (new)"]);
  assert.match(linked.tip, /^SkipUpdate's Vite plugin makes src\/su\.ts each time the app runs or builds\. .+remove the app's own SU\.start\(…\) call/);
  assert.match(linked.built_in_values, /^SkipUpdate's Vite plugin builds in what's published: Test's values while you work, Live's in builds \(vite build\)\. PAY_BUTTON isn't published yet/);
  const text = readFileSync(join(dir, "src", "su.ts"), "utf8");
  assert.match(text, /^\/\/ Generated by SkipUpdate's Vite plugin/);
  assert.match(text, /^const LIVE: boolean = false;$/m);
  assert.ok(text.includes(`"${keys.test}"`) && text.includes(`"${keys.live}"`));
  assert.match(text, /"Welcome back"/, "Live's values");
  assert.match(text, /PAY_BUTTON\(amount/, "a key from su-new-keys.json");
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "skipupdate.json"), "utf8")).platform, "web");

  assert.equal((await mcp.call("skipupdate_status", { project_dir: dir })).generated_code, "Up to date. SkipUpdate's Vite plugin makes src/su.ts each time the app runs or builds.");
  state.test = { ...TEST_VALUES, keys: { ...TEST_VALUES.keys, CART_TITLE: { type: "text", value: { en: "Cart" } } } };
  assert.equal((await mcp.call("skipupdate_status", { project_dir: dir })).generated_code, "Out of date: src/su.ts. Call generate_code.");
  assert.deepEqual((await mcp.call("generate_code", { project_dir: dir })).written, ["src/su.ts"]);
  assert.match(readFileSync(join(dir, "src", "su.ts"), "utf8"), /CART_TITLE/);

  // Keys from somewhere else: only the plugin knows them, so it adds new keys.
  writeFileSync(join(dir, "vite.config.ts"), 'import skipupdate from "skipupdate/vite";\nexport default { plugins: [skipupdate({ testKey: process.env.SU_TEST_KEY })] };\n');
  state.newKeys = [];
  const generated = await mcp.call("generate_code", { project_dir: dir });
  assert.deepEqual(generated.written, ["su-new-keys.json (removed: every key is published)"]);
  assert.equal(generated.note, "SkipUpdate's Vite plugin adds new keys to src/su.ts while the app runs (vite), or the next time it starts.");

  // A file from before the plugin, at another place: it says so.
  writeFileSync(join(dir, "skipupdate.json"), JSON.stringify({ app: "app_1", platform: "web", ts: "src/generated/su.ts" }));
  mkdirSync(join(dir, "src", "generated"));
  writeFileSync(join(dir, "src", "generated", "su.ts"), "// Generated by SkipUpdate. Do not edit.\n");
  assert.equal((await mcp.call("skipupdate_status", { project_dir: dir })).generated_code, "Up to date. SkipUpdate's Vite plugin makes src/su.ts each time the app runs or builds. "
    + "src/generated/su.ts is from before SkipUpdate's Vite plugin, which makes src/su.ts now: import SUString and the others from there, and delete it.");
});

test("Metro plugin projects: su-new-keys.json, src/su.ts and the images, made the way the plugin makes them", async (t) => {
  const state = { newKeys: ["PAY_BUTTON"], test: TEST_VALUES, live: LIVE_VALUES };
  const { mcp, keys } = await mcpWith(t, state);
  const dir = project({
    "metro.config.js": `const { getDefaultConfig } = require("expo/metro-config");\nconst { withSkipUpdate } = require("skipupdate-react-native/metro");\n\nmodule.exports = withSkipUpdate(getDefaultConfig(__dirname), {\n  testKey: "${keys.test}",\n  liveKey: "${keys.live}",\n});\n`,
    "tsconfig.json": "{}\n",
    "package.json": JSON.stringify({ name: "shop", dependencies: { "@react-native-async-storage/async-storage": "2.2.0" } }),
    "app.json": JSON.stringify({ expo: { name: "Shop", version: "4.0.0" } }),
    "skipupdate.json": JSON.stringify({ testKey: "kept", other: "dropped" }),
  });
  const linked = await mcp.call("link_project", { app: "Shop", platform: "react-native", project_dir: dir });
  assert.deepEqual(linked.wrote, ["skipupdate.json", "su-new-keys.json (new)", "src/su.ts (new)"]);
  assert.match(linked.tip, /^SkipUpdate's Metro plugin makes src\/su\.ts each time Metro starts\./);
  const text = readFileSync(join(dir, "src", "su.ts"), "utf8");
  assert.match(text, /^\/\/ Generated by SkipUpdate's Metro plugin/);
  assert.match(text, /^import AsyncStorage from "@react-native-async-storage\/async-storage";$/m);
  assert.match(text, /^ {2}"abc123\.png": require\("\.\.\/assets\/su-assets\/abc123\.png"\),$/m);
  assert.match(text, /^ {4}version: "4\.0\.0",$/m);
  assert.equal(readFileSync(join(dir, "assets", "su-assets", "abc123.png"), "utf8"), "png abc123.png");
  const settings = JSON.parse(readFileSync(join(dir, "skipupdate.json"), "utf8"));
  assert.equal(settings.testKey, "kept", "linking keeps the keys dart run skipupdate and the Xcode plugin use");
  assert.equal(settings.other, undefined);
});

test("Flutter apps where `dart run skipupdate` ran: lib/su.dart made the way the command makes it, from the keys in skipupdate.json", async (t) => {
  const state = { newKeys: ["PAY_BUTTON"], test: TEST_VALUES, live: LIVE_VALUES, asked: [] };
  const { mcp, keys } = await mcpWith(t, state);
  const dir = project({
    "pubspec.yaml": "name: shop\nversion: 3.1.0+7\n\ndependencies:\n  skipupdate: ^0.2.0\n",
    // What `dart run skipupdate --test-key … --live-key …` saves, with a file of its own.
    "skipupdate.json": `${JSON.stringify({ testKey: keys.test, liveKey: keys.live, dart: "lib/generated/su.dart" }, null, 2)}\n`,
  });

  const status = await mcp.call("skipupdate_status", { project_dir: dir });
  assert.deepEqual(status.project.plugins, ["skipupdate.json has the keys for dart run skipupdate, which makes lib/generated/su.dart each time you run it."]);
  assert.match(status.next, /platform flutter\. No paths needed\.$/);

  // No dart path needed; a version given here would stop following pubspec.yaml's.
  const linked = await mcp.call("link_project", { app: "Shop", platform: "flutter", version: "9.9.9", project_dir: dir });
  assert.deepEqual(linked.wrote, ["skipupdate.json", "su-new-keys.json (new)", "lib/generated/su.dart (new)"]);
  assert.match(linked.tip, /^dart run skipupdate makes lib\/generated\/su\.dart each time you run it\. .+SkipUpdateScope\(start: startSkipUpdate/);
  assert.match(linked.built_in_values, /^dart run skipupdate builds in what's published: Test's values in debug builds, Live's in release builds\. PAY_BUTTON isn't published yet/);
  assert.match(linked.note, /Images aren't built in: add assets\/su-assets\/ under flutter: assets: in pubspec\.yaml, and they show offline too\./);
  assert.equal(existsSync(join(dir, "assets")), false, "pubspec.yaml is never changed, and no images without it");
  const settings = JSON.parse(readFileSync(join(dir, "skipupdate.json"), "utf8"));
  assert.deepEqual([settings.platform, settings.testKey, settings.liveKey, settings.dart, settings.version], ["flutter", keys.test, keys.live, "lib/generated/su.dart", undefined]);
  assert.deepEqual([...new Set(state.asked)].sort(), ["android 3.1.0 7", "ios 3.1.0 7"], "pubspec.yaml's version and build");

  // The command's file (makeDartFile, which `dart run skipupdate` matches byte for byte), not the old kind.
  const text = readFileSync(join(dir, "lib", "generated", "su.dart"), "utf8");
  const newKeys = JSON.parse(readFileSync(join(dir, "su-new-keys.json"), "utf8"));
  assert.equal(text, (await makeDartFile({ dir, config: settings, newKeys })).text);
  assert.match(text, /^\/\/ Generated by SkipUpdate\. Don't edit it: run `dart run skipupdate` to update it\./);
  assert.ok(text.includes(`kDebugMode ? '${keys.test}' : '${keys.live}'`));
  assert.match(text, /Welcome back/, "Live's values");
  assert.match(text, /PAY_BUTTON/, "a key from su-new-keys.json");

  assert.equal((await mcp.call("skipupdate_status", { project_dir: dir })).generated_code, "Up to date. dart run skipupdate makes lib/generated/su.dart each time you run it.");
  state.test = { ...TEST_VALUES, keys: { ...TEST_VALUES.keys, CART_TITLE: { type: "text", value: { en: "Cart" } } } };
  assert.equal((await mcp.call("skipupdate_status", { project_dir: dir })).generated_code, "Out of date: lib/generated/su.dart. Call generate_code.");
  assert.deepEqual((await mcp.call("generate_code", { project_dir: dir })).written, ["lib/generated/su.dart"]);
  assert.match(readFileSync(join(dir, "lib", "generated", "su.dart"), "utf8"), /CART_TITLE/);

  // Once pubspec.yaml lists the folder, the images are built in, though lib/su.dart stays the same.
  writeFileSync(join(dir, "pubspec.yaml"), "name: shop\nversion: 3.1.0+7\n\nflutter:\n  uses-material-design: true\n  assets:\n    - assets/su-assets/\n");
  const withImages = await mcp.call("generate_code", { project_dir: dir });
  assert.deepEqual(withImages.unchanged, ["su-new-keys.json", "lib/generated/su.dart"]);
  assert.doesNotMatch(withImages.note ?? "", /Images aren't built in/);
  assert.equal(readFileSync(join(dir, "assets", "su-assets", "abc123.png"), "utf8"), "png abc123.png");

  // Linking again keeps the command's settings.
  await mcp.call("link_project", { app: "Shop", platform: "flutter", project_dir: dir });
  assert.equal(JSON.parse(readFileSync(join(dir, "skipupdate.json"), "utf8")).dart, "lib/generated/su.dart");
});

/** An Xcode project's settings: two configurations of the app, then its tests' (which come later, so don't count). */
const PBXPROJ = "// !$*UTF8*$!\n{\n\tobjects = {\n\t\tA1 /* Debug */ = {\n\t\t\tbuildSettings = {\n\t\t\t\tCURRENT_PROJECT_VERSION = 12;\n\t\t\t\tMARKETING_VERSION = 2.4.1;\n\t\t\t};\n\t\t};\n\t\tA2 /* Release */ = {\n\t\t\tbuildSettings = {\n\t\t\t\tCURRENT_PROJECT_VERSION = 12;\n\t\t\t\tMARKETING_VERSION = 2.4.1;\n\t\t\t};\n\t\t};\n\t\tA3 /* Tests */ = {\n\t\t\tbuildSettings = {\n\t\t\t\tMARKETING_VERSION = \"1.0\";\n\t\t\t};\n\t\t};\n\t};\n}\n";

test("iOS apps with SkipUpdate's Xcode plugin: SU.swift made the way the plugin makes it, next to each skipupdate.json with the keys", async (t) => {
  const state = { newKeys: ["PAY_BUTTON"], test: TEST_VALUES, live: LIVE_VALUES, asked: [] };
  const { mcp, keys } = await mcpWith(t, state);
  const settings = (more = {}) => `${JSON.stringify({ testKey: keys.test, liveKey: keys.live, ...more }, null, 2)}\n`;
  const dir = project({
    "Shop.xcodeproj/project.pbxproj": PBXPROJ,
    // The plugin's settings, next to the app's code (where it writes SU.swift)…
    "Shop/skipupdate.json": settings(),
    "Shop/ContentView.swift": "import SwiftUI\n",
    // …and folders it never looks in: CocoaPods', and deeper than 3 folders down.
    "Pods/Lib/skipupdate.json": settings(),
    "a/b/c/d/skipupdate.json": settings(),
  });

  const status = await mcp.call("skipupdate_status", { project_dir: dir });
  assert.equal(status.project.plugins.length, 1);
  assert.match(status.project.plugins[0], /^Shop\/skipupdate\.json has the keys for SkipUpdate's Xcode plugin, which makes Shop\/SU\.swift each time you run it \(in Xcode, /);
  assert.match(status.next, /platform ios\. No paths needed\.$/);

  // No swift or defaults needed; a version given here would stop following the Xcode project's.
  const linked = await mcp.call("link_project", { app: "Shop", platform: "ios", version: "9.9.9", project_dir: dir });
  assert.deepEqual(linked.wrote, ["skipupdate.json", "Shop/su-new-keys.json (new)", "Shop/SU.swift (new)"]);
  assert.match(linked.tip, /^SkipUpdate's Xcode plugin makes Shop\/SU\.swift each time you run it .+The first value the app reads starts SkipUpdate.+Commit it, Shop\/skipupdate\.json, and su-new-keys\.json when it's there\.$/);
  assert.match(linked.built_in_values, /^SkipUpdate's Xcode plugin builds in what's published: Test's values in debug builds, Live's in release builds \(TestFlight, the App Store\)\. PAY_BUTTON isn't published yet/);
  const root = JSON.parse(readFileSync(join(dir, "skipupdate.json"), "utf8"));
  assert.deepEqual([root.platform, root.swift, root.defaults, root.version, root.testKey], ["ios", undefined, undefined, undefined, undefined]);
  assert.deepEqual([...new Set(state.asked)], ["ios 2.4.1 12"], "the app's MARKETING_VERSION and CURRENT_PROJECT_VERSION");
  assert.equal(existsSync(join(dir, "Pods", "Lib", "SU.swift")), false);
  assert.equal(existsSync(join(dir, "a", "b", "c", "d", "SU.swift")), false);

  // The plugin's file (makeSwiftFile, which the plugin matches byte for byte), not the old kind.
  const text = readFileSync(join(dir, "Shop", "SU.swift"), "utf8");
  const newKeys = JSON.parse(readFileSync(join(dir, "Shop", "su-new-keys.json"), "utf8"));
  const cacheDir = mkdtempSync(join(tmpdir(), "su-cache-"));
  const shop = JSON.parse(readFileSync(join(dir, "Shop", "skipupdate.json"), "utf8"));
  assert.equal(text, (await makeSwiftFile({ dir: join(dir, "Shop"), top: dir, config: shop, cacheDir, newKeys })).text);
  assert.match(text, /^\/\/ Generated by SkipUpdate\. Don't edit it: in Xcode, right-click your project/);
  assert.ok(text.includes(`    #if DEBUG\n    SU.start(${JSON.stringify(keys.test)}`));
  assert.ok(text.includes(`    #else\n    SU.start(${JSON.stringify(keys.live)}`));
  assert.match(text, /private let suStarted: Void = startSkipUpdate\(\)/, "the first value read starts it");
  assert.match(text, /Welcome back/, "Live's values");
  assert.match(text, /PAY_BUTTON/, "a key from su-new-keys.json");

  assert.match((await mcp.call("skipupdate_status", { project_dir: dir })).generated_code, /^Up to date\. SkipUpdate's Xcode plugin makes Shop\/SU\.swift each time you run it/);
  state.test = { ...TEST_VALUES, keys: { ...TEST_VALUES.keys, CART_TITLE: { type: "text", value: { en: "Cart" } } } };
  assert.equal((await mcp.call("skipupdate_status", { project_dir: dir })).generated_code, "Out of date: Shop/SU.swift. Call generate_code.");
  assert.deepEqual((await mcp.call("generate_code", { project_dir: dir })).written, ["Shop/SU.swift"]);
  assert.match(readFileSync(join(dir, "Shop", "SU.swift"), "utf8"), /CART_TITLE/);

  // The app's own SU.swift is never written over.
  writeFileSync(join(dir, "Shop", "SU.swift"), "// Mine\n");
  const own = await mcp.call("generate_code", { project_dir: dir });
  assert.match(own.note, /Shop\/SU\.swift is your own file, so SkipUpdate doesn't write over it\./);
  assert.equal(readFileSync(join(dir, "Shop", "SU.swift"), "utf8"), "// Mine\n");
});

test("iOS: with the plugin's keys in the project's own skipupdate.json, linking keeps its settings", async (t) => {
  const state = { newKeys: [], test: TEST_VALUES, live: LIVE_VALUES, asked: [] };
  const { mcp, keys } = await mcpWith(t, state);
  const dir = project({
    "Shop.xcodeproj/project.pbxproj": PBXPROJ,
    "skipupdate.json": `${JSON.stringify({ testKey: keys.test, liveKey: keys.live, swift: "Shop/Generated/SU.swift", version: "3.0", autoStart: false }, null, 2)}\n`,
  });
  assert.match((await mcp.call("skipupdate_status", { project_dir: dir })).project.plugins[0], /^skipupdate\.json has the keys for SkipUpdate's Xcode plugin, which makes Shop\/Generated\/SU\.swift /);

  const linked = await mcp.call("link_project", { app: "Shop", platform: "ios", project_dir: dir });
  assert.deepEqual(linked.wrote, ["skipupdate.json", "Shop/Generated/SU.swift (new)"]);
  const root = JSON.parse(readFileSync(join(dir, "skipupdate.json"), "utf8"));
  assert.deepEqual([root.app, root.testKey, root.liveKey, root.swift, root.version, root.autoStart], ["app_1", keys.test, keys.live, "Shop/Generated/SU.swift", "3.0", false]);
  assert.deepEqual([...new Set(state.asked)], ["ios 3.0 12"], "skipupdate.json's version, the Xcode project's build");
  const text = readFileSync(join(dir, "Shop", "Generated", "SU.swift"), "utf8");
  assert.match(text, /Call it once when your app starts\./, "autoStart: false");
  assert.doesNotMatch(text, /suStarted/);
});

test("Flutter: which image folders pubspec.yaml builds in (like dart run skipupdate's listsAssets)", () => {
  const lists = (pubspec, folder = "assets/su-assets") => listsAssets(pubspec, folder);
  assert.equal(lists("flutter:\n  assets:\n    - assets/su-assets/\n"), true);
  assert.equal(lists("flutter:\n  assets:\n  - ./assets/su-assets/ # images\n"), true, "same indent, ./, a comment");
  assert.equal(lists("flutter:\n  assets:\n    - \"assets/su-assets/\"\n"), true);
  assert.equal(lists("flutter:\n  assets:\n    - path: assets/su-assets/\n      flavors: [prod]\n"), true);
  assert.equal(lists("flutter:\n  assets: [images/, assets/su-assets/]\n"), true);
  assert.equal(lists("flutter:\n  assets:\n    - assets/\n"), false, "a parent folder doesn't build in subfolders");
  assert.equal(lists("flutter:\n  assets:\n    - assets/su-assets\n"), false, "a folder needs its /");
  assert.equal(lists("dependencies:\n  assets:\n    - assets/su-assets/\n"), false, "not under flutter:");
  assert.equal(lists("flutter:\n  deferred-components:\n    - name: extra\n      assets:\n        - assets/su-assets/\n"), false);
  assert.equal(lists("flutter:\n  assets:\n    - images/\n  fonts: []\n  # - assets/su-assets/\n"), false);
  assert.equal(lists("flutter:\n  assets:\n    - shop/images/\n", "./shop/images/"), true, "the folder from skipupdate.json, tidied");
});
