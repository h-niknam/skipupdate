// SkipUpdate build files: the one code file an app needs, made by the Vite plugin (web), the Metro plugin (React
// Native), the Xcode plugin (iOS, a Swift copy of this) and `dart run skipupdate` (Flutter, a Dart copy of this), and
// by the MCP server for those apps. SPEC.md section 14.
//
// The file holds SUString, SUColor, … for every key on Test (plus the keys in su-new-keys.json, made by AI tools and
// not published yet), the values built into the app for development (Test's) and for release builds (Live's, and
// Test's for keys not on Live yet), both keys, and the code that starts SkipUpdate with the right one. So there's
// nothing to set up in the app's code, and debug builds never ship Test's values or key to people.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import {
  DART_READS, VERSION, dartLiteral, dartString, dartTypes, defaultsFile, oneLine, platformDefaults, reactNativeImport, reactNativeTypes,
  scriptTypes, sortedKeys, swiftTypes,
} from "./skipupdate.mjs";

export const NEW_KEYS_FILE = "su-new-keys.json";
const TOKEN = /^su_(test|live)_[a-z0-9]+$/;
const ASSET_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const MAX_BYTES = 20 * 1024 * 1024;

/** A problem the user has to fix: the message says what to do. */
export class BuildProblem extends Error {}

/** A client key (https://su_test_…@host): `{ token, base, live, environment }`, or null when `text` isn't one. */
export function readKey(text) {
  try {
    const url = new URL(String(text ?? "").trim());
    const token = decodeURIComponent(url.username);
    if (!/^https?:$/.test(url.protocol) || !url.hostname || !TOKEN.test(token)) return null;
    const live = token.startsWith("su_live_");
    return { token, base: `${url.protocol}//${url.host}`, live, environment: live ? "Live" : "Test" };
  } catch {
    return null;
  }
}

/**
 * The test and live keys, checked. `where` says where they go (shown in every problem). A missing live key is fine
 * unless `needLive`: then release builds just have no key (they use the built-in values) and `warnings` says so.
 */
export function checkKeys({ testKey, liveKey, where, needLive = false, warnings = [] }) {
  const check = (text, name, live) => {
    if (!String(text ?? "").trim()) return null;
    const key = readKey(text);
    if (!key) throw new BuildProblem(`${name} isn't a SkipUpdate key: they look like https://su_test_…@skipupdate.com. ${where}`);
    if (key.live !== live) throw new BuildProblem(`${name} is your ${key.environment} key. Put the ${live ? "Live" : "Test"} key there (they're the other way round). ${where}`);
    return { ...key, text: String(text).trim() };
  };
  const test = check(testKey, "testKey", false);
  if (!test) throw new BuildProblem(`Add your testKey. ${where}`);
  const live = check(liveKey, "liveKey", true);
  if (!live && needLive) throw new BuildProblem(`Release builds need your liveKey. ${where}`);
  if (!live) warnings.push("There's no liveKey yet, so release builds can't get new values (they only have the ones built in). Add it before you ship.");
  return { test, live };
}

// ---------- downloads, with a copy kept for offline ----------

/** The payload a client key gets, or null (nothing published there yet). Offline, a saved copy (`offlineReason` says why). */
export async function loadPayload(key, { platform, version = "0.0.0", build = "0", cacheDir, offline = false, client = "build" }) {
  const file = join(cacheDir, `${hash(`${key.base} ${key.token} ${platform}`)}.json`);
  const saved = readSaved(file);
  if (offline) {
    if (!saved) throw noCopy(`This runs offline, and there's no saved copy of your ${key.environment} keys yet. Try again with internet.`, "this runs offline");
    return { payload: saved.payload, offlineReason: "this runs offline" };
  }
  const query = new URLSearchParams({ platform, version: safe(version, "0.0.0"), build: safe(build, "0"), meta: "1" });
  try {
    const headers = { Authorization: `Bearer ${key.token}`, "X-SU-SDK": `${client}/${VERSION}` };
    if (saved?.etag) headers["If-None-Match"] = saved.etag;
    const response = await fetch(`${key.base}/v1/config?${query}`, { headers, signal: AbortSignal.timeout(20_000) });
    if (response.status === 304 && saved) return { payload: saved.payload };
    if (response.status === 404) return { payload: null };
    if (response.status === 401) {
      throw new BuildProblem(`The server doesn't know your ${key.environment.toLowerCase()}Key. Copy it again from the SkipUpdate panel: Settings → Keys for your apps.`);
    }
    if (response.status !== 200) throw new Error(`the server answered ${response.status}`);
    const body = await response.text();
    if (body.length > MAX_BYTES) throw new Error("the answer is too large");
    const payload = parsePayload(body);
    if (!payload) throw new Error("the answer wasn't SkipUpdate values: is the key's address right?");
    writeAtomically(file, `${(response.headers.get("etag") ?? "").replace(/\n/g, "")}\n${body}`);
    return { payload };
  } catch (error) {
    if (error instanceof BuildProblem) throw error;
    const reason = `couldn't reach ${key.base} (${describe(error)})`;
    if (!saved) throw noCopy(`${reason[0].toUpperCase()}${reason.slice(1)}, and there's no saved copy of your ${key.environment} keys yet. Check your internet connection, then try again.`, reason);
    return { payload: saved.payload, offlineReason: reason };
  }
}

/**
 * The problem when the values can't be had (offline, or the server can't be reached) and nothing was saved yet.
 * `noCopy` and `reason` let a plugin with a file made earlier keep that file instead of stopping.
 */
function noCopy(message, reason) {
  return Object.assign(new BuildProblem(message), { noCopy: true, reason });
}

/** An image's bytes: saved, else downloaded (an id is the image's hash, so it never changes). Null when it can't be had. */
export async function loadAsset(base, id, { cacheDir, offline = false }) {
  if (!ASSET_ID.test(id)) return null;
  const file = join(cacheDir, "assets", id);
  try {
    if (existsSync(file)) return readFileSync(file);
    if (offline) return null;
    const response = await fetch(`${base}/v1/assets/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(30_000) });
    if (response.status !== 200) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_BYTES) return null;
    writeAtomically(file, bytes);
    return bytes;
  } catch {
    return null;
  }
}

/** The payload in `text`, or null when it isn't one (like a Wi-Fi sign-in page instead of the server's answer). */
export function parsePayload(text) {
  try {
    const payload = JSON.parse(text);
    return payload && payload.schema === 1 && payload.keys && typeof payload.keys === "object" && !Array.isArray(payload.keys) ? payload : null;
  } catch {
    return null;
  }
}

function readSaved(file) {
  try {
    const text = readFileSync(file, "utf8");
    const newline = text.indexOf("\n");
    const payload = newline < 0 ? null : parsePayload(text.slice(newline + 1));
    return payload ? { etag: text.slice(0, newline), payload } : null;
  } catch {
    return null;
  }
}

function writeAtomically(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, data);
  try {
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

function describe(error) {
  const cause = error?.cause?.code ?? error?.code;
  if (cause === "ENOTFOUND" || cause === "EAI_AGAIN") return "no internet, or an unknown host";
  if (cause === "ECONNREFUSED") return "nothing answers there";
  if (error?.name === "TimeoutError" || error?.name === "AbortError") return "timed out";
  return error?.message || String(error);
}

/** Version and build must look like 1.2.3 for the server (SPEC section 3); anything else is sent as `fallback`. */
function safe(value, fallback) {
  const text = String(value ?? "");
  return /^[0-9A-Za-z.+-]{1,40}$/.test(text) ? text : fallback;
}

function hash(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 20);
}

// ---------- what goes into the file ----------

/**
 * What a release build has built in: Live's values, and Test's for keys that aren't on Live yet (their names go into
 * `notOnLive`), since the code uses every key on Test. Test's alone when nothing is on Live.
 */
export function releaseValues(live, test, notOnLive = []) {
  if (!live) return test;
  if (!test) return live;
  const keys = { ...live.keys };
  for (const [name, key] of Object.entries(test.keys)) {
    if (Object.hasOwn(keys, name)) continue;
    keys[name] = key;
    notOnLive.push(name);
  }
  notOnLive.sort();
  return { ...live, keys };
}

/**
 * `payload` plus the keys from su-new-keys.json it doesn't have (their names, sorted, go into `added`), so the code and
 * the built-in values have keys made by AI tools before they're published. Just those keys when `payload` is null.
 */
export function withNewKeys(payload, newKeys, added = []) {
  const extra = newKeys?.keys;
  if (!extra || typeof extra !== "object") return payload;
  const keys = { ...(payload?.keys ?? {}) };
  for (const [name, key] of Object.entries(extra)) {
    if (Object.hasOwn(keys, name) || !key || typeof key !== "object" || Array.isArray(key)) continue;
    keys[name] = key;
    added.push(name);
  }
  if (!added.length) return payload;
  added.sort();
  const base = payload ?? { schema: 1, ...(typeof newKeys.defaultLanguage === "string" ? { defaultLanguage: newKeys.defaultLanguage } : {}) };
  return { ...base, keys };
}

/** su-new-keys.json in `dir`: `{ newKeys }`, or `{ newKeys: null, warning }` when it isn't one the MCP server wrote. */
export function readNewKeys(dir) {
  const file = join(dir, NEW_KEYS_FILE);
  if (!existsSync(file)) return { newKeys: null };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (parsed && typeof parsed.keys === "object" && parsed.keys && !Array.isArray(parsed.keys)) return { newKeys: parsed };
  } catch {
    // said below
  }
  return { newKeys: null, warning: `${NEW_KEYS_FILE} isn't what the SkipUpdate MCP server writes, so it's skipped. Ask your AI tool to call generate_code, or delete the file.` };
}

/** The asset ids of every image key (light and dark) in these values (a payload, or one per platform), sorted. */
export function imageIds(...values) {
  const ids = new Set();
  const visit = (payload) => {
    for (const key of Object.values(payload?.keys ?? {})) {
      if (key?.type !== "image") continue;
      for (const id of [key.value?.light, key.value?.dark]) if (typeof id === "string" && id) ids.add(id);
    }
  };
  for (const value of values) {
    if (value?.keys) visit(value);
    else for (const payload of Object.values(value ?? {})) visit(payload);
  }
  return [...ids].sort();
}

const EMPTY = { schema: 1, keys: {} };

/**
 * Downloads Test's and Live's values for `platforms` (one, or ios and android for Flutter and React Native) and puts
 * together what a build file is made from (combineBuild). Offline, or when the server can't be reached, saved copies.
 * The new keys are su-new-keys.json's in `newKeysDir`, or `newKeys` when given (the MCP server, before it writes it).
 */
export async function loadBuild({ test, live, platforms, version, build, cacheDir, offline = false, newKeysDir, newKeys: given, client }) {
  const download = async (key) => Promise.all(platforms.map((platform) => loadPayload(key, { platform, version, build, cacheDir, offline, client })));
  const [testAnswers, liveAnswers] = await Promise.all([download(test), live ? download(live) : null]);
  const warnings = [];
  for (const [answers, key] of [[testAnswers, test], [liveAnswers, live]]) {
    const reason = answers?.find((a) => a.offlineReason)?.offlineReason;
    if (reason) warnings.push(`${reason[0].toUpperCase()}${reason.slice(1)}, so this uses your ${key.environment} keys from the last download.`);
  }
  const { newKeys, warning } = given !== undefined ? { newKeys: given } : newKeysDir ? readNewKeys(newKeysDir) : { newKeys: null };
  if (warning) warnings.push(warning);
  const combined = combineBuild({
    platforms,
    testPayloads: testAnswers.map((a) => a.payload),
    livePayloads: liveAnswers ? liveAnswers.map((a) => a.payload) : null,
    newKeys,
  });
  return { ...combined, warnings: [...warnings, ...combined.warnings] };
}

/**
 * What a build file is made from, out of the downloaded payloads (null: nothing published there; `livePayloads` null:
 * no live key):
 *
 * - `code`: the payload SUString and the others are made from: Test's (the first platform's), plus new keys;
 * - `test` and `live`: the built-in values for development and for release builds (one payload, or one per platform
 *   when a platform rule makes them differ);
 * - `warnings` for every build, and `releaseWarnings`, which only matter for release builds.
 *
 * The Xcode plugin and `dart run skipupdate` do the same (spec/generated/build has the expected files).
 */
export function combineBuild({ platforms, testPayloads, livePayloads, newKeys }) {
  const warnings = [];
  const releaseWarnings = [];
  const firstTest = testPayloads[0];
  if (!firstTest) warnings.push("Nothing is published to Test yet, so SUString and the others have no keys. In the SkipUpdate panel, add a key, press Publish and pick Test, then try again.");
  const code = withNewKeys(firstTest, newKeys) ?? EMPTY;
  const testValues = [];
  const liveValues = [];
  const notOnLive = new Set();
  const unpublished = new Set();
  let anyLive = false;
  platforms.forEach((platform, i) => {
    const testPayload = testPayloads[i];
    testValues.push({ platform, payload: withNewKeys(testPayload, newKeys) ?? EMPTY });
    const livePayload = livePayloads?.[i] ?? null;
    if (livePayload) anyLive = true;
    const missing = [];
    const added = [];
    const release = withNewKeys(releaseValues(livePayload, testPayload, missing), newKeys, added) ?? EMPTY;
    if (livePayload) missing.forEach((name) => notOnLive.add(name));
    added.forEach((name) => unpublished.add(name));
    liveValues.push({ platform, payload: release });
  });
  if (livePayloads && !anyLive && firstTest) {
    releaseWarnings.push("Nothing is published to Live yet, so release builds have Test's values built in. Publish to Live before you ship.");
  } else if (notOnLive.size) {
    const names = [...notOnLive].sort();
    releaseWarnings.push(`${names.join(", ")} ${names.length === 1 ? "isn't" : "aren't"} on Live yet, so release builds have the Test value built in. Publish to Live before you ship.`);
  }
  if (unpublished.size) {
    const names = [...unpublished].sort();
    const one = names.length === 1;
    releaseWarnings.push(`${names.join(", ")} ${one ? "isn't" : "aren't"} published yet (from ${NEW_KEYS_FILE}), so release builds have ${one ? "its" : "their"} current value built in. Publish ${one ? "it" : "them"} to Test and Live before you ship.`);
  }
  return { code, test: platformDefaults(testValues), live: platformDefaults(liveValues), warnings, releaseWarnings };
}

// ---------- the files ----------

const WEB_HEADER = "Generated by SkipUpdate's Vite plugin each time your app runs or builds. Don't edit it.";
const RN_HEADER = "Generated by SkipUpdate's Metro plugin each time Metro starts. Don't edit it.";
const SWIFT_HEADER = "Generated by SkipUpdate. Don't edit it: in Xcode, right-click your project and pick SkipUpdatePlugin to update it.";
const DART_HEADER = "Generated by SkipUpdate. Don't edit it: run `dart run skipupdate` to update it.";

/**
 * The web's su.ts / su.js. `LIVE` is false on disk (Test, also in tests); the Vite plugin makes it true in builds,
 * which then leave Test's values and key out. `version`, the one the values were downloaded for, goes into SU.start,
 * so the page asks for the same values.
 */
export function webFile(build, { typed = true, keys, autoStart = true, version, importFrom = "skipupdate" }) {
  const t = (type) => (typed ? `: ${type}` : "");
  const out = [`// ${WEB_HEADER}`, `// App: ${oneLine(build.code.app)}`, ""];
  out.push(typed ? `import { SU, type SUPayload } from ${JSON.stringify(importFrom)};` : `import { SU } from ${JSON.stringify(importFrom)};`, "");
  out.push("/** True in builds (vite build): they start with the Live key and have Live's values built in. */");
  out.push(`const LIVE${t("boolean")} = false;`, "");
  out.push("/** Test's values, built in while you work. */");
  out.push(`const TEST_VALUES${t("SUPayload")} = ${JSON.stringify(defaultsOf(build.test), null, 2)};`, "");
  out.push("/** Live's values, built into builds (and Test's for keys that aren't on Live yet). */");
  out.push(`const LIVE_VALUES${t("SUPayload")} = ${JSON.stringify(defaultsOf(build.live), null, 2)};`, "");
  out.push("/** The values built in: Test's while you work, Live's in builds. */");
  out.push(`export const SU_DEFAULTS${t("SUPayload")} = LIVE ? LIVE_VALUES : TEST_VALUES;`, "");
  out.push(autoStart
    ? "/** Starts SkipUpdate: with the Test key while you work, the Live key in builds. This file calls it by itself. */"
    : "/** Starts SkipUpdate: with the Test key while you work, the Live key in builds. Call it once when your app starts. */");
  out.push(`export function startSkipUpdate()${t("Promise<void>")} {`);
  const versionPart = version ? `, version: ${JSON.stringify(String(version))}` : "";
  out.push(`  return SU.start({ key: LIVE ? ${JSON.stringify(keys.live ?? "")} : ${JSON.stringify(keys.test)}, defaults: SU_DEFAULTS${versionPart} });`, "}");
  if (autoStart) out.push("startSkipUpdate();");
  out.push("", ...scriptTypes(build.code, typed));
  return out.join("\n");
}

/** The web file with `LIVE` true: what builds bundle (the Vite plugin swaps it in). */
export function liveVersion(text) {
  return text.replace(/^const LIVE(: boolean)? = false;$/m, (line, type) => `const LIVE${type ?? ""} = true;`);
}

/**
 * React Native's su.ts / su.js. `__DEV__` picks: Metro makes it false in store builds, which then leave Test's
 * values and key out. `assets` is `{ folder, ids }` for SU_ASSETS; `storage` and `version` go into SU.start.
 */
export function reactNativeFile(build, { typed = true, keys, autoStart = true, assets, storage, version, importFrom = "skipupdate-react-native" }) {
  const t = (type) => (typed ? `: ${type}` : "");
  const out = [`// ${RN_HEADER}`, `// App: ${oneLine(build.code.app)}`, ""];
  if (storage) out.push(`import AsyncStorage from ${JSON.stringify(storage)};`);
  out.push(reactNativeImport(build.code, typed, importFrom, ["SUDefaults"]), "");
  out.push("/** Test's values, built in while you work. */");
  out.push(`const TEST_VALUES${t("SUDefaults")} = ${JSON.stringify(defaultsOf(build.test), null, 2)};`, "");
  out.push("/** Live's values, built into store builds (and Test's for keys that aren't on Live yet). */");
  out.push(`const LIVE_VALUES${t("SUDefaults")} = ${JSON.stringify(defaultsOf(build.live), null, 2)};`, "");
  out.push("/** The values built in: Test's in development, Live's in store builds. */");
  out.push(`export const SU_DEFAULTS${t("SUDefaults")} = __DEV__ ? TEST_VALUES : LIVE_VALUES;`, "");
  const ids = assets?.ids ?? [];
  // Metro bundles an image only when code requires it by a fixed path.
  const entries = ids.map((id) => `  ${JSON.stringify(id)}: require(${JSON.stringify(`${assets.folder}/${id}`)}),`);
  out.push("/** The images built in, so they show offline. */");
  out.push(`export const SU_ASSETS${t("Record<string, number>")} = {${entries.length ? `\n${entries.join("\n")}\n` : ""}};`, "");
  out.push(autoStart
    ? "/** Starts SkipUpdate: with the Test key in development, the Live key in store builds. This file calls it by itself. */"
    : "/** Starts SkipUpdate: with the Test key in development, the Live key in store builds. Call it once when your app starts. */");
  out.push(`export function startSkipUpdate()${t("Promise<void>")} {`, "  return SU.start({");
  out.push(`    key: __DEV__ ? ${JSON.stringify(keys.test)} : ${JSON.stringify(keys.live ?? "")},`);
  out.push("    defaults: SU_DEFAULTS,", "    assets: SU_ASSETS,");
  if (storage) out.push("    storage: AsyncStorage,");
  if (version) out.push(`    version: ${JSON.stringify(String(version))},`);
  out.push("  });", "}");
  if (autoStart) out.push("startSkipUpdate();");
  out.push("", ...reactNativeTypes(build.code, typed));
  return out.join("\n");
}

/**
 * iOS's SU.swift. `#if DEBUG` picks: debug builds (run from Xcode) start with the Test key and have Test's values, and
 * release builds (TestFlight, the App Store) the Live key and Live's values. The first value read starts SkipUpdate.
 */
export function swiftFile(build, { keys, autoStart = true }) {
  const out = [`// ${SWIFT_HEADER}`, `// App: ${oneLine(build.code.app)}`, "", "import Foundation", "import SkipUpdate", ""];
  out.push(autoStart
    ? "/// Starts SkipUpdate: with the Test key in debug builds (when you run from Xcode), the Live key in release builds\n/// (TestFlight and the App Store). The first value your app reads calls it."
    : "/// Starts SkipUpdate: with the Test key in debug builds (when you run from Xcode), the Live key in release builds\n/// (TestFlight and the App Store). Call it once when your app starts.");
  out.push("func startSkipUpdate() {", "    #if DEBUG");
  out.push(`    SU.start(${JSON.stringify(keys.test)}, options: SUOptions(defaultsJSON: ${swiftRawString(compactDefaults(build.test))}))`);
  out.push("    #else");
  out.push(`    SU.start(${JSON.stringify(keys.live ?? "")}, options: SUOptions(defaultsJSON: ${swiftRawString(compactDefaults(build.live))}))`);
  out.push("    #endif", "}", "");
  if (autoStart) {
    out.push("private let suStarted: Void = startSkipUpdate()", "", "private var su: SU {", "    _ = suStarted", "    return SU.shared", "}", "");
  } else {
    out.push("private var su: SU { SU.shared }", "");
  }
  out.push(...swiftTypes(build.code, "su"));
  return out.join("\n");
}

/**
 * Flutter's su.dart. `kDebugMode` picks: debug builds start with the Test key and have Test's values, and release
 * builds the Live key and Live's values. SkipUpdateScope(start: startSkipUpdate, …) starts it.
 */
export function dartFile(build, { keys }) {
  const out = [
    `// ${DART_HEADER}`,
    `// App: ${oneLine(build.code.app)}`,
    "// ignore_for_file: constant_identifier_names, non_constant_identifier_names",
    "",
    "import 'package:flutter/foundation.dart';",
    "import 'package:skipupdate/skipupdate.dart';",
    "",
    "/// Starts SkipUpdate: with the Test key in debug builds, the Live key in release builds. Give it to SkipUpdateScope:",
    "/// `runApp(const SkipUpdateScope(start: startSkipUpdate, child: MyApp()))`.",
    `Future<void> startSkipUpdate() => SU.start(kDebugMode ? ${dartString(keys.test)} : ${dartString(keys.live ?? "")}, defaults: suDefaults);`,
    "",
    "/// The values built in: Test's in debug builds, Live's in release builds.",
    "const Map<String, Object?> suDefaults = kDebugMode ? _testValues : _liveValues;",
    "",
    "/// Test's values, built into debug builds.",
    `const Map<String, Object?> _testValues = ${dartLiteral(defaultsOf(build.test))};`,
    "",
    "/// Live's values, built into release builds (and Test's for keys that aren't on Live yet).",
    `const Map<String, Object?> _liveValues = ${dartLiteral(defaultsOf(build.live))};`,
    "",
    ...DART_READS,
    ...dartTypes(build.code),
  ];
  return out.join("\n");
}

/** Built-in values without CLI-only metadata (descriptions, tags): one payload, or one per platform. */
function defaultsOf(values) {
  if (values.keys) return JSON.parse(defaultsFile(values));
  return Object.fromEntries(Object.entries(values).map(([platform, payload]) => [platform, JSON.parse(defaultsFile(payload))]));
}

function compactDefaults(values) {
  return JSON.stringify(defaultsOf(values));
}

/**
 * A Swift raw string literal: #"…"#, with as many # as it takes so nothing inside can end it (a " followed by that
 * many #) or escape (a \\ followed by that many #). JSON escapes like \\n then stay as they are, for the SDK to read.
 */
export function swiftRawString(text) {
  let longest = 0;
  for (const match of text.matchAll(/["\\](#+)/g)) longest = Math.max(longest, match[1].length);
  const mark = "#".repeat(longest + 1);
  return `${mark}"${text}"${mark}`;
}

// ---------- the plugins' work (also done by the MCP server, so both make the same file) ----------

/** How every generated file starts: SkipUpdate only writes over files that start like this. */
export const GENERATED = "// Generated by SkipUpdate";
const STORAGE = "@react-native-async-storage/async-storage";

/**
 * Where the Vite plugin's file goes: `file` from `dir` (vite.config's folder), else src/su.ts, or src/su.js in a
 * project without TypeScript (no tsconfig.json, and vite.config isn't .ts).
 */
export function webFilePlace(dir, { file, typedConfig = false } = {}) {
  const typedProject = typedConfig || existsSync(join(dir, "tsconfig.json"));
  const full = resolve(dir, file ?? (typedProject ? "src/su.ts" : "src/su.js"));
  return { file: full, shown: shownPath(dir, full), typed: /\.[cm]?tsx?$/.test(full) };
}

/**
 * The Vite plugin's file for skipupdate({ … }) `options`, at `place` (webFilePlace) in `dir`: `{ text, warnings }`,
 * or `text` null when the values can't be had and the file made earlier stays. `live`: a build with the Live key.
 */
export async function makeWebFile({ dir, place, options = {}, where, live = false, version, newKeys, client = "vite" }) {
  const warnings = [];
  const keys = checkedFor(place, { options, where, needLive: live, warnings, other: `skipupdate({ file: "src/skipupdate.ts", … })` });
  const build = await loadOrKeep(place, warnings, {
    test: keys.test, live: keys.live, platforms: ["web"], version, cacheDir: cacheIn(dir), offline: options.offline === true, newKeysDir: dir, newKeys, client,
  });
  if (!build) return { text: null, warnings };
  warnings.push(...build.warnings, ...(live ? build.releaseWarnings : []));
  const text = webFile(build, { typed: place.typed, keys: { test: keys.test.text, live: keys.live?.text }, autoStart: options.autoStart !== false, version });
  return { text, warnings };
}

/** Where the Metro plugin's file goes: `file` from the project folder, else src/su.ts (src/su.js without a tsconfig.json). */
export function reactNativeFilePlace(projectRoot, { file } = {}) {
  const full = resolve(projectRoot, file ?? (existsSync(join(projectRoot, "tsconfig.json")) ? "src/su.ts" : "src/su.js"));
  return { file: full, shown: shownPath(projectRoot, full), typed: /\.[cm]?tsx?$/.test(full) };
}

/**
 * The Metro plugin's file for withSkipUpdate(config, { … }) `options`: `{ text, images, warnings }`, `images` being
 * the files to write in the images folder (path → bytes), or `text` null when the file made earlier stays.
 * `release`: a store build's bundle. `assetExts`: the image types Metro bundles.
 */
export async function makeReactNativeFile({ projectRoot, options = {}, release = false, assetExts = null, newKeys, client = "metro" }) {
  const warnings = [];
  const place = reactNativeFilePlace(projectRoot, options);
  const where = "Put them in withSkipUpdate(config, { testKey, liveKey }) in metro.config.js.";
  const keys = checkedFor(place, { options, where, needLive: release, warnings, other: `withSkipUpdate(config, { file: "src/skipupdate.ts", … })` });
  const cacheDir = cacheIn(projectRoot);
  const offline = options.offline === true;
  const version = typeof options.version === "string" && options.version ? options.version : expoVersion(projectRoot);
  const build = await loadOrKeep(place, warnings, {
    test: keys.test, live: keys.live, platforms: ["ios", "android"], version, cacheDir, offline, newKeysDir: projectRoot, newKeys, client,
  });
  if (!build) return { place, text: null, images: new Map(), warnings };
  warnings.push(...build.warnings, ...(release ? build.releaseWarnings : []));

  // The images, so they show offline and on the first launch: Metro bundles the ones the file requires.
  const assetsDir = resolve(projectRoot, options.assets ?? "assets/su-assets");
  const images = new Map();
  const ids = [];
  for (const id of imageIds(build.test, build.live)) {
    const type = extname(id).slice(1).toLowerCase();
    if (Array.isArray(assetExts) && !assetExts.includes(type)) {
      warnings.push(`The image ${id} isn't built in, because Metro doesn't bundle .${type} files (resolver.assetExts in metro.config.js). It shows once the app downloads it.`);
      continue;
    }
    let bytes = null;
    for (const key of [keys.test, keys.live]) bytes ??= key ? await loadAsset(key.base, id, { cacheDir, offline }) : null;
    const target = join(assetsDir, id);
    if (bytes) images.set(target, bytes);
    if (bytes || existsSync(target)) ids.push(id);
    else warnings.push(`Couldn't download the image ${id}, so it isn't built in. It shows once the app downloads it.`);
  }
  const text = reactNativeFile(build, {
    typed: place.typed,
    keys: { test: keys.test.text, live: keys.live?.text },
    autoStart: options.autoStart !== false,
    assets: { folder: requirePath(dirname(place.file), assetsDir), ids },
    storage: dependsOn(projectRoot, STORAGE) ? STORAGE : undefined,
    version,
  });
  return { place, text, images, warnings };
}

/** Where `dart run skipupdate` writes the Dart file: skipupdate.json's "dart" (`config`), else lib/su.dart. */
export function dartFilePlace(dir, config = {}) {
  const full = resolve(dir, typeof config?.dart === "string" && config.dart.trim() ? config.dart.trim() : "lib/su.dart");
  return { file: full, shown: shownPath(dir, full) };
}

/**
 * Where the Xcode plugin writes SU.swift for the skipupdate.json in `dir`: its "swift" (`config`) from there, else
 * SU.swift next to it. `shown` is from `top`, the folder the plugin ran in.
 */
export function swiftFilePlace(dir, config = {}, top = dir) {
  const path = typeof config?.swift === "string" ? config.swift.trim() : "";
  const full = resolve(dir, path || "SU.swift");
  const base = resolve(top);
  return { file: full, shown: full.startsWith(base + sep) ? shownPath(base, full) : full };
}

const SWIFT_KEYS_WHERE = 'Copy them from the SkipUpdate panel (Settings → Keys for your apps) into skipupdate.json: {"testKey": "https://su_test_…", "liveKey": "https://su_live_…"}';

/**
 * What SkipUpdate's Xcode plugin makes for the skipupdate.json in `dir` (makeFile in
 * sdk-ios/Sources/SkipUpdatePluginCore/Project.swift), from its settings (`config`: testKey, liveKey, swift, version,
 * build, autoStart); `top` is the folder the plugin ran in (the Xcode project's). `{ place, text, warnings }`, or
 * `text` null when the values can't be had and the file made earlier stays. The SkipUpdate MCP server makes it this
 * way too.
 */
export async function makeSwiftFile({ dir, top = dir, config = {}, cacheDir, newKeys, offline = false, client = "xcode" }) {
  const warnings = [];
  const place = swiftFilePlace(dir, config, top);
  const keys = checkedFor(place, { options: config, where: SWIFT_KEYS_WHERE, needLive: false, warnings, other: '{"swift": "SkipUpdate.swift", …} in skipupdate.json' });
  const project = xcodeVersions(dir, top);
  const build = await loadOrKeep(place, warnings, {
    test: keys.test,
    live: keys.live,
    platforms: ["ios"],
    version: config.version ?? project.version,
    build: config.build ?? project.build,
    cacheDir,
    offline,
    newKeysDir: dir,
    newKeys,
    client,
  });
  if (!build) return { place, text: null, warnings };
  // One file for debug and release builds: the release warnings always apply.
  warnings.push(...build.warnings, ...build.releaseWarnings);
  const text = swiftFile(build, { keys: { test: keys.test.text, live: keys.live?.text }, autoStart: config.autoStart !== false });
  return { place, text, warnings };
}

/**
 * The first MARKETING_VERSION and CURRENT_PROJECT_VERSION in the nearest Xcode project at or above `dir`, but not
 * above `top`: the version and build the server's version rules see (projectVersions in Project.swift).
 */
function xcodeVersions(dir, top) {
  const stop = resolve(top);
  for (let folder = resolve(dir); ; folder = dirname(folder)) {
    let names = [];
    try { names = readdirSync(folder).sort(); } catch { /* not a folder */ }
    for (const name of names.filter((n) => n.endsWith(".xcodeproj"))) {
      let text;
      try { text = readFileSync(join(folder, name, "project.pbxproj"), "utf8"); } catch { continue; }
      return { version: pbxSetting("MARKETING_VERSION", text), build: pbxSetting("CURRENT_PROJECT_VERSION", text) };
    }
    if (folder === stop || dirname(folder) === folder || !folder.startsWith(stop)) return {};
  }
}

/** `NAME = value;` in a project.pbxproj, without quotes. */
function pbxSetting(name, text) {
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.replace(/^[ \t]+|[ \t]+$/g, "");
    if (!line.startsWith(`${name} = `) || !line.endsWith(";")) continue;
    let value = line.slice(name.length + 3, -1).replace(/^[ \t]+|[ \t]+$/g, "");
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    return value;
  }
  return undefined;
}

/** Where Flutter apps look for built-in images: SU.start's assetsFolder. */
const DART_ASSETS = "assets/su-assets";

/**
 * What `dart run skipupdate` makes in the Flutter app's folder `dir` (sdk-flutter/lib/src/cli/command.dart), from
 * skipupdate.json (`config`: testKey, liveKey, dart, assets, version, build): `{ place, text, images, warnings }`,
 * `images` being the image files to write (path → bytes), or `text` null when the values can't be had and the file
 * made earlier stays. The SkipUpdate MCP server makes it this way too.
 */
export async function makeDartFile({ dir, config = {}, newKeys, offline = false, client = "dart" }) {
  const warnings = [];
  const place = dartFilePlace(dir, config);
  const where = 'Run: dart run skipupdate --test-key "https://su_test_…" --live-key "https://su_live_…" (from the SkipUpdate panel: Settings → Keys for your apps).';
  const keys = checkedFor(place, { options: config, where, needLive: false, warnings, other: '"dart": "lib/skipupdate.dart" in skipupdate.json' });
  let pubspec = "";
  try { pubspec = readFileSync(join(dir, "pubspec.yaml"), "utf8"); } catch { /* no pubspec.yaml */ }
  const app = /^version:[ \t]*["']?([^\s"'#+]+)(?:\+([^\s"'#]+))?/m.exec(pubspec);
  const cacheDir = join(dir, ".dart_tool", "skipupdate");
  const build = await loadOrKeep(place, warnings, {
    test: keys.test,
    live: keys.live,
    platforms: ["ios", "android"],
    version: settingText(config.version) ?? app?.[1] ?? "0.0.0",
    build: settingText(config.build) ?? app?.[2] ?? "0",
    cacheDir,
    offline,
    newKeysDir: dir,
    newKeys,
    client,
  });
  if (!build) return { place, text: null, images: new Map(), warnings };
  // One file for debug and release builds: the release warnings always apply.
  warnings.push(...build.warnings, ...build.releaseWarnings);

  // The images, so they show offline and on the very first launch: Flutter builds in the folders pubspec.yaml lists.
  const ids = imageIds(build.test, build.live);
  const folder = assetFolder(config.assets) ?? (listsAssets(pubspec, DART_ASSETS) ? DART_ASSETS : null);
  const images = new Map();
  if (ids.length && (folder === null || !listsAssets(pubspec, folder))) {
    warnings.push(`Images aren't built in: add ${folder ?? DART_ASSETS}/ under flutter: assets: in pubspec.yaml, and they show offline too.`);
  }
  if (folder !== null) {
    for (const id of ids) {
      let bytes = null;
      for (const key of [keys.test, keys.live]) bytes ??= key ? await loadAsset(key.base, id, { cacheDir, offline }) : null;
      const target = resolve(dir, `${folder}/${id}`);
      if (bytes) images.set(target, bytes);
      else if (!ASSET_ID.test(id) || !existsSync(target)) warnings.push(`Couldn't download the image ${id}, so it isn't built in. It shows once the app downloads it.`);
    }
  }
  return { place, text: dartFile(build, { keys: { test: keys.test.text, live: keys.live?.text } }), images, warnings };
}

/**
 * True when `pubspec` (pubspec.yaml's text) lists `folder`/ under flutter: assets:, so Flutter builds the files in it
 * into the app. Read line by line, like `dart run skipupdate` (listsAssets in command.dart): YAML's block style (the
 * usual one), or a list like `assets: [a/, b/]`.
 */
export function listsAssets(pubspec, folder) {
  const wanted = `${assetFolder(folder)}/`;
  const isWanted = (entry) => {
    let text = entry.trim();
    if (text.startsWith("path:")) text = text.slice(5).trim(); // `- path: assets/su-assets/`, with flavors
    if (text.length >= 2 && (text[0] === '"' || text[0] === "'") && text.endsWith(text[0])) text = text.slice(1, -1);
    return (text.startsWith("./") ? text.slice(2) : text) === wanted;
  };
  let inFlutter = false;
  let keysIndent = null; // of the keys in flutter:
  let listIndent = null; // of flutter: assets:, while its list goes on
  for (const raw of String(pubspec).split(/\r\n|\r|\n/)) {
    const line = raw.replace(/(^|\s)#.*/, "").trimEnd();
    const text = line.trimStart();
    if (!text) continue;
    const indent = line.length - text.length;
    if (indent === 0) {
      inFlutter = text === "flutter:";
      keysIndent = listIndent = null;
      continue;
    }
    if (!inFlutter) continue;
    keysIndent ??= indent;
    if (listIndent !== null && (indent > listIndent || (indent === listIndent && text.startsWith("-")))) {
      if (text.startsWith("-") && isWanted(text.slice(1))) return true;
      continue;
    }
    listIndent = null;
    const assets = /^assets:(.*)$/.exec(text);
    if (!assets || indent !== keysIndent) continue; // deferred components have assets: lists of their own
    const rest = assets[1].trim();
    if (!rest) listIndent = indent;
    if (rest.startsWith("[") && rest.endsWith("]") && rest.slice(1, -1).split(",").some(isWanted)) return true;
  }
  return false;
}

/** A folder from skipupdate.json or for pubspec.yaml: with / between folders, without ./ in front or / at the end. */
function assetFolder(value) {
  if (typeof value !== "string") return null;
  let folder = value.trim().replace(/\\/g, "/");
  while (folder.startsWith("./")) folder = folder.slice(2);
  while (folder.endsWith("/")) folder = folder.slice(0, -1);
  return folder || null;
}

/** A setting from skipupdate.json as text: a string that isn't blank (trimmed), or a number; else undefined. */
function settingText(value) {
  if (typeof value === "string") return value.trim() || undefined;
  return typeof value === "number" && Number.isFinite(value) ? String(value) : undefined;
}

/** The app's version in its package.json (the closest one up from `dir`), or undefined. */
export function packageVersion(dir) {
  for (let folder = dir; ; folder = dirname(folder)) {
    const file = join(folder, "package.json");
    if (existsSync(file)) {
      const version = readJSON(file)?.version;
      return typeof version === "string" && version ? version : undefined;
    }
    if (dirname(folder) === folder) return undefined;
  }
}

/** The keys, checked, and `place.file`, checked to be missing or one SkipUpdate made: it never writes over yours. */
function checkedFor(place, { options, where, needLive, warnings, other }) {
  const keys = checkKeys({ testKey: options.testKey, liveKey: options.liveKey, where, needLive, warnings });
  if (existsSync(place.file) && !readFileSync(place.file, "utf8").startsWith(GENERATED)) {
    throw new BuildProblem(`${place.shown} is your own file, so SkipUpdate doesn't write over it. Delete it, or pick another file: ${other}.`);
  }
  return keys;
}

/** loadBuild, or null when the values can't be had but the file made earlier is there: it stays (`warnings` says so). */
async function loadOrKeep(place, warnings, request) {
  try {
    return await loadBuild(request);
  } catch (error) {
    if (!error?.noCopy || !existsSync(place.file)) throw error;
    warnings.push(`${error.reason[0].toUpperCase()}${error.reason.slice(1)}, so ${place.shown} stays as it is.`);
    return null;
  }
}

function cacheIn(dir) {
  return join(dir, "node_modules", ".cache", "skipupdate");
}

/** Expo's app version (app.json), for version rules. */
function expoVersion(projectRoot) {
  const version = readJSON(join(projectRoot, "app.json"))?.expo?.version;
  return typeof version === "string" && version ? version : undefined;
}

/** True when the app's package.json depends on `name`. */
function dependsOn(projectRoot, name) {
  const pkg = readJSON(join(projectRoot, "package.json"));
  return Boolean(pkg?.dependencies?.[name] ?? pkg?.devDependencies?.[name]);
}

function readJSON(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** `folder` as a path a file in `from` can require: "./su-assets", "../assets/su-assets". */
function requirePath(from, folder) {
  const path = relative(from, folder).split(sep).join("/");
  return path.startsWith(".") ? path : `./${path}`;
}

function shownPath(dir, file) {
  return relative(dir, file).split(sep).join("/");
}

/** Writes `data` to `file` only when it changed, so watchers and builds don't run again for nothing. True if written. */
export function writeIfChanged(file, data) {
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
  try {
    if (readFileSync(file).equals(bytes)) return false;
  } catch {
    // new file
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  return true;
}

export { sortedKeys };
