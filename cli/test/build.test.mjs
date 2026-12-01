// node --test cli/test   (WRITE_GOLDENS=1 rewrites spec/generated/build from the fixtures)
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  BuildProblem, checkKeys, combineBuild, dartFile, imageIds, liveVersion, loadBuild, reactNativeFile, readKey, swiftFile,
  swiftRawString, webFile, withNewKeys,
} from "../build.mjs";

const spec = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "spec");
const fixture = (name) => JSON.parse(readFileSync(join(spec, "fixtures", "build", name), "utf8"));
const testPayload = fixture("test.json");
const testAndroid = fixture("test-android.json");
const livePayload = fixture("live.json");
const newKeys = fixture("su-new-keys.json");
const keys = { test: "https://su_test_abcdefgh12345678@api.example.com", live: "https://su_live_abcdefgh12345678@api.example.com" };

/** What every platform's build file is made from in spec/generated/build: the Xcode plugin and Dart must match it. */
export function goldenFiles() {
  const single = combineBuild({ platforms: ["ios"], testPayloads: [testPayload], livePayloads: [livePayload], newKeys });
  const web = combineBuild({ platforms: ["web"], testPayloads: [testPayload], livePayloads: [livePayload], newKeys });
  const both = combineBuild({ platforms: ["ios", "android"], testPayloads: [testPayload, testAndroid], livePayloads: [livePayload, livePayload], newKeys });
  const assets = { folder: "../assets/su-assets", ids: imageIds(both.test, both.live) };
  const rn = { keys, assets, storage: "@react-native-async-storage/async-storage", version: "1.0.0" };
  return {
    "su.ts": webFile(web, { typed: true, keys }),
    "su.js": webFile(web, { typed: false, keys }),
    "su.react-native.ts": reactNativeFile(both, { ...rn, typed: true }),
    "SU.swift": swiftFile(single, { keys }),
    "su.dart": dartFile(both, { keys }),
  };
}

test("build files match the golden files in spec/generated/build", () => {
  for (const [name, text] of Object.entries(goldenFiles())) {
    const file = join(spec, "generated", "build", name);
    if (process.env.WRITE_GOLDENS) writeFileSync(file, text);
    assert.equal(text, readFileSync(file, "utf8"), name);
  }
});

test("combining: code from Test plus new keys; release values from Live, Test for keys not on Live, new keys", () => {
  const build = combineBuild({ platforms: ["ios"], testPayloads: [testPayload], livePayloads: [livePayload], newKeys });
  assert.ok(build.code.keys.CHECKOUT_THANKS, "new key in the code");
  assert.equal(build.code.keys.HOME_TITLE.value.en, "Welcome", "Test's key wins over the new-keys file");
  assert.equal(build.test.keys.HOME_TITLE.value.en, "Welcome");
  assert.equal(build.live.keys.HOME_TITLE.value.en, "Welcome back");
  assert.equal(build.live.release, 4);
  assert.ok(build.live.keys.NEW_CHECKOUT, "not on Live: Test's value");
  assert.equal(build.test.keys.HOME_TITLE.description, undefined, "no CLI-only metadata in built-in values");
  assert.deepEqual(build.warnings, []);
  assert.deepEqual(build.releaseWarnings, [
    "NEW_CHECKOUT, PROMO_TEXT aren't on Live yet, so release builds have the Test value built in. Publish to Live before you ship.",
    "CHECKOUT_THANKS isn't published yet (from su-new-keys.json), so release builds have its current value built in. Publish it to Test and Live before you ship.",
  ]);
});

test("combining: nothing on Live, nothing on Test, no live key", () => {
  const noLive = combineBuild({ platforms: ["web"], testPayloads: [testPayload], livePayloads: [null], newKeys: null });
  assert.equal(noLive.live.environment, "test");
  assert.match(noLive.releaseWarnings[0], /^Nothing is published to Live yet/);
  const noKey = combineBuild({ platforms: ["web"], testPayloads: [testPayload], livePayloads: null, newKeys: null });
  assert.deepEqual(noKey.releaseWarnings, []);
  const empty = combineBuild({ platforms: ["web"], testPayloads: [null], livePayloads: [null], newKeys: null });
  assert.deepEqual(empty.code, { schema: 1, keys: {} });
  assert.match(empty.warnings[0], /^Nothing is published to Test yet/);
  const onlyNew = withNewKeys(null, newKeys);
  assert.deepEqual(Object.keys(onlyNew.keys), ["CHECKOUT_THANKS", "HOME_TITLE"]);
  assert.equal(onlyNew.defaultLanguage, "en");
});

test("keys: checked, swapped ones explained, a missing live key is a warning unless release builds need it", () => {
  assert.deepEqual(readKey(" https://su_live_abc@API.Example.com:8443/ "), { token: "su_live_abc", base: "https://api.example.com:8443", live: true, environment: "Live" });
  assert.equal(readKey("ftp://su_test_a@x"), null);
  assert.equal(readKey("https://nope@x"), null);
  const where = "Put them in vite.config.ts.";
  assert.throws(() => checkKeys({ testKey: keys.live, liveKey: keys.test, where }), (e) => e instanceof BuildProblem && /testKey is your Live key/.test(e.message));
  assert.throws(() => checkKeys({ testKey: "", where }), /Add your testKey\. Put them in vite\.config\.ts\./);
  assert.throws(() => checkKeys({ testKey: keys.test, where, needLive: true }), /Release builds need your liveKey/);
  const warnings = [];
  assert.equal(checkKeys({ testKey: keys.test, where, warnings }).live, null);
  assert.match(warnings[0], /no liveKey yet/);
});

test("web: builds swap LIVE to true; Swift raw strings can't be ended or escaped by what's inside", () => {
  const web = goldenFiles()["su.ts"];
  assert.match(web, /^const LIVE: boolean = false;$/m);
  assert.match(liveVersion(web), /^const LIVE: boolean = true;$/m);
  assert.match(liveVersion(goldenFiles()["su.js"]), /^const LIVE = true;$/m);
  assert.equal(swiftRawString(`{"a":"#2563EB"}`), `##"{"a":"#2563EB"}"##`);
  assert.equal(swiftRawString(`{"a":"x\\\\#(y)"}`), `##"{"a":"x\\\\#(y)"}"##`);
  assert.equal(swiftRawString(`{}`), `#"{}"#`);
});

test("downloads: ETag and 304, a saved copy when the server is down, 404 is nothing published, 401 explained", async () => {
  const seen = [];
  let down = false;
  const server = createServer((req, res) => {
    if (down) return req.socket.destroy();
    const token = req.headers.authorization?.slice(7);
    seen.push(`${token} ${new URL(req.url, "http://x").searchParams.get("platform")} ${req.headers["if-none-match"] ?? "-"}`);
    if (token === "su_live_nope") return res.writeHead(401).end();
    if (token === "su_live_none") return res.writeHead(404).end();
    if (req.headers["if-none-match"] === '"v1"') return res.writeHead(304).end();
    res.writeHead(200, { "content-type": "application/json", etag: '"v1"' }).end(JSON.stringify(testPayload));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const host = `127.0.0.1:${server.address().port}`;
  const key = (token) => readKey(`http://${token}@${host}`);
  const cacheDir = mkdtempSync(join(tmpdir(), "su-build-"));
  try {
    const options = { test: key("su_test_abc"), live: key("su_live_none"), platforms: ["web"], cacheDir };
    const first = await loadBuild(options);
    assert.equal(first.code.app, "Shop");
    assert.match(first.releaseWarnings[0], /^Nothing is published to Live yet/);
    await loadBuild(options);
    assert.deepEqual(seen.slice(0, 4).sort(), ["su_live_none web -", "su_live_none web -", "su_test_abc web \"v1\"", "su_test_abc web -"]);
    down = true;
    const offline = await loadBuild({ ...options, live: null });
    assert.equal(offline.code.app, "Shop");
    assert.match(offline.warnings[0], /^Couldn't reach http:\/\/127\.0\.0\.1:\d+ \(.+\), so this uses your Test keys from the last download\.$/);
    const fresh = mkdtempSync(join(tmpdir(), "su-build-"));
    await assert.rejects(loadBuild({ ...options, live: null, cacheDir: fresh }), /no saved copy of your Test keys yet/);
    down = false;
    await assert.rejects(loadBuild({ ...options, live: key("su_live_nope") }), /doesn't know your liveKey/);
    const saved = await loadBuild({ ...options, live: null, offline: true });
    assert.equal(saved.code.app, "Shop");
    assert.match(saved.warnings[0], /^This runs offline/);
  } finally {
    server.close();
  }
});
