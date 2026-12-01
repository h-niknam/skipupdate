// The Metro plugin (metro/index.cjs and metro/make.mjs): withSkipUpdate in a project folder, against a local server
// with the build fixtures (spec/fixtures/build). The server runs in a worker thread, because withSkipUpdate makes the
// file before it returns (Metro needs its config at once) and this thread waits meanwhile. Run: npm test
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { Worker } from "node:worker_threads";
import { combineBuild, imageIds, reactNativeFile } from "../metro/cli/build.mjs";

const { withSkipUpdate, isReleaseBundle } = createRequire(import.meta.url)("../metro/index.cjs");
const fixture = (name) => JSON.parse(readFileSync(new URL(`../../spec/fixtures/build/${name}`, import.meta.url), "utf8"));
const payloads = { test: fixture("test.json"), testAndroid: fixture("test-android.json"), live: fixture("live.json") };
const BANNER = "3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png";
const BANNER_DARK = "6f4b645a41a1a099fb7f69ea15361b3999ffdfc0e02495c843f2760131a0a5c1.png";

const SERVER = `
const { parentPort, workerData: payloads } = require("node:worker_threads");
const { createServer } = require("node:http");
let down = false;
let missing = [];
let requests = [];
const server = createServer((req, res) => {
  if (down) return req.socket.destroy();
  const url = new URL(req.url, "http://x");
  if (url.pathname.startsWith("/v1/assets/")) {
    const id = decodeURIComponent(url.pathname.slice("/v1/assets/".length));
    if (missing.includes(id)) return res.writeHead(404).end();
    return res.writeHead(200, { "content-type": "image/png" }).end("png " + id);
  }
  const token = (req.headers.authorization || "").slice(7);
  const platform = url.searchParams.get("platform");
  requests.push(token + " " + platform + " " + url.searchParams.get("version") + " " + req.headers["x-su-sdk"]);
  if (token === "su_test_nope") return res.writeHead(401).end();
  const payload = token.startsWith("su_live_") ? payloads.live : platform === "android" ? payloads.testAndroid : payloads.test;
  res.writeHead(200, { "content-type": "application/json", etag: '"' + token + platform + '"' }).end(JSON.stringify(payload));
});
server.listen(0, "127.0.0.1", () => parentPort.postMessage({ port: server.address().port }));
parentPort.on("message", (message) => {
  if ("down" in message) down = message.down;
  if ("missing" in message) missing = message.missing;
  parentPort.postMessage({ requests });
  if (message.clear) requests = [];
});
`;

let worker;
const keys = {};

/** Changes the server (`down`, `missing` images) and gives back its requests so far (`clear` empties them). */
function server(message = {}) {
  return new Promise((resolve) => {
    worker.once("message", (answer) => resolve(answer.requests));
    worker.postMessage(message);
  });
}

before(async () => {
  worker = new Worker(SERVER, { eval: true, workerData: payloads });
  const { port } = await new Promise((resolve) => worker.once("message", resolve));
  keys.test = `http://su_test_abcdefgh12345678@127.0.0.1:${port}`;
  keys.live = `http://su_live_abcdefgh12345678@127.0.0.1:${port}`;
  keys.wrong = `http://su_test_nope@127.0.0.1:${port}`;
});
after(() => worker.terminate());

/** An Expo-like project: tsconfig.json, AsyncStorage in package.json, app.json with a version. */
function project({ typescript = true, storage = true, version = "3.0.0" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "su-metro-"));
  if (typescript) writeFileSync(join(root, "tsconfig.json"), "{}\n");
  const dependencies = { "react-native": "0.88.1", ...(storage ? { "@react-native-async-storage/async-storage": "2.2.0" } : {}) };
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "shop", version: "0.0.1", dependencies }));
  if (version) writeFileSync(join(root, "app.json"), JSON.stringify({ expo: { name: "Shop", version } }));
  return root;
}

/** withSkipUpdate with Metro's config for `root`; what it prints. `argv`: extra arguments, like a bundle command's. */
function metro(options, root, { argv = [], assetExts = ["png", "jpg", "webp"] } = {}) {
  const config = { projectRoot: root, resolver: { assetExts } };
  const logs = [];
  const original = { log: console.log, warn: console.warn, argv: process.argv };
  console.log = (message) => logs.push(message);
  console.warn = (message) => logs.push(`warn: ${message}`);
  process.argv = [...process.argv, ...argv];
  try {
    assert.equal(withSkipUpdate(config, options), config, "gives back the config");
    return logs;
  } finally {
    Object.assign(console, { log: original.log, warn: original.warn });
    process.argv = original.argv;
  }
}

function expected({ typed = true, storage = true, version = "3.0.0", ids, newKeys = null, autoStart } = {}) {
  const build = combineBuild({ platforms: ["ios", "android"], testPayloads: [payloads.test, payloads.testAndroid], livePayloads: [payloads.live, payloads.live], newKeys });
  return reactNativeFile(build, {
    typed, keys: { test: keys.test, live: keys.live }, autoStart, version,
    assets: { folder: "../assets/su-assets", ids: ids ?? imageIds(build.test, build.live) },
    storage: storage ? "@react-native-async-storage/async-storage" : undefined,
  });
}

async function waitFor(check) {
  for (let i = 0; i < 500 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(check(), "waited 5 s");
}

test("withSkipUpdate writes src/su.ts and the images built in, before Metro starts", async () => {
  const root = project();
  await server({ clear: true });
  const logs = metro({ testKey: keys.test, liveKey: keys.live }, root);
  assert.equal(readFileSync(join(root, "src", "su.ts"), "utf8"), expected());
  assert.equal(readFileSync(join(root, "assets", "su-assets", BANNER), "utf8"), `png ${BANNER}`);
  assert.equal(readFileSync(join(root, "assets", "su-assets", BANNER_DARK), "utf8"), `png ${BANNER_DARK}`);
  assert.deepEqual(logs, ["SkipUpdate: updated src/su.ts"], "no warnings about Live while you work");
  assert.deepEqual((await server({ clear: true })).sort(), [
    "su_live_abcdefgh12345678 android 3.0.0 metro/0.2.0",
    "su_live_abcdefgh12345678 ios 3.0.0 metro/0.2.0",
    "su_test_abcdefgh12345678 android 3.0.0 metro/0.2.0",
    "su_test_abcdefgh12345678 ios 3.0.0 metro/0.2.0",
  ]);
  assert.deepEqual(metro({ testKey: keys.test, liveKey: keys.live }, root), [], "nothing changed: nothing written");
});

test("store builds' bundles (--dev false, expo export) need the liveKey and get the warnings about Live", () => {
  assert.equal(isReleaseBundle(["node", "cli.js", "export:embed", "--platform", "android", "--dev", "false"], {}), true);
  assert.equal(isReleaseBundle(["node", "cli.js", "bundle", "--dev=false"], {}), true);
  assert.equal(isReleaseBundle(["node", "expo", "export", "--platform", "ios"], {}), true);
  assert.equal(isReleaseBundle(["node", "expo", "start", "--no-dev"], {}), true);
  assert.equal(isReleaseBundle(["node", "expo", "start"], { NODE_ENV: "production" }), true);
  assert.equal(isReleaseBundle(["node", "expo", "start"], {}), false);
  assert.equal(isReleaseBundle(["node", "expo", "export", "--dev"], {}), false);
  assert.equal(isReleaseBundle(["node", "cli.js", "export:embed", "--dev", "true"], {}), false);

  const root = project();
  assert.throws(() => metro({ testKey: keys.test }, root, { argv: ["--dev", "false"] }), {
    message: "SkipUpdate: Release builds need your liveKey. Put them in withSkipUpdate(config, { testKey, liveKey }) in metro.config.js.",
  });
  const logs = metro({ testKey: keys.test, liveKey: keys.live }, root, { argv: ["--dev", "false"] });
  assert.deepEqual(logs, [
    "warn: SkipUpdate: NEW_CHECKOUT, PROMO_TEXT aren't on Live yet, so release builds have the Test value built in. Publish to Live before you ship.",
    "SkipUpdate: updated src/su.ts",
  ]);
  assert.equal(readFileSync(join(root, "src", "su.ts"), "utf8"), expected(), "the same file: __DEV__ picks");
});

test("JavaScript projects get src/su.js; no AsyncStorage, no storage; `file`, `assets`, `autoStart`, `version`", () => {
  const root = project({ typescript: false, storage: false, version: null });
  metro({ testKey: keys.test, liveKey: keys.live }, root);
  assert.equal(readFileSync(join(root, "src", "su.js"), "utf8"), expected({ typed: false, storage: false, version: null }));

  metro({ testKey: keys.test, liveKey: keys.live, file: "app/values.ts", assets: "app/images", autoStart: false, version: "9.9.9" }, root);
  const text = readFileSync(join(root, "app", "values.ts"), "utf8");
  assert.match(text, /^ {2}"3cd135f2[0-9a-f]+\.png": require\("\.\/images\/3cd135f2[0-9a-f]+\.png"\),$/m);
  assert.match(text, /^ {4}version: "9\.9\.9",$/m);
  assert.doesNotMatch(text, /^startSkipUpdate\(\);$/m);
  assert.doesNotMatch(text, /AsyncStorage/);
  assert.ok(existsSync(join(root, "app", "images", BANNER)));
});

test("keys are checked; a file you wrote isn't written over; server down: saved copies, then the file made earlier", async () => {
  const root = project();
  assert.throws(() => metro({ testKey: keys.live }, root), /^Error: SkipUpdate: testKey is your Live key/);
  assert.throws(() => metro({ testKey: keys.wrong, liveKey: keys.live }, root), /doesn't know your testKey/);
  const file = join(root, "src", "su.ts");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "export const mine = 1;\n");
  assert.throws(() => metro({ testKey: keys.test, liveKey: keys.live }, root), /^Error: SkipUpdate: src\/su\.ts is your own file/);
  rmSync(file);

  try {
    await server({ down: true });
    assert.throws(() => metro({ testKey: keys.test, liveKey: keys.live }, root), /Couldn't reach http:\/\/127\.0\.0\.1:\d+ .+no saved copy/);
    await server({ down: false });
    metro({ testKey: keys.test, liveKey: keys.live }, root);
    await server({ down: true });
    const saved = metro({ testKey: keys.test, liveKey: keys.live }, root);
    assert.match(saved[0], /^warn: SkipUpdate: Couldn't reach .+, so this uses your Test keys from the last download\.$/);
    assert.equal(readFileSync(file, "utf8"), expected(), "the images were saved too");
    rmSync(join(root, "node_modules"), { recursive: true });
    const kept = metro({ testKey: keys.test, liveKey: keys.live }, root);
    assert.match(kept[0], /^warn: SkipUpdate: Couldn't reach .+, so src\/su\.ts stays as it is\.$/);
    assert.equal(readFileSync(file, "utf8"), expected());
  } finally {
    await server({ down: false });
  }
});

test("images: one that can't be downloaded, or of a type Metro doesn't bundle, isn't built in", async () => {
  const root = project();
  await server({ missing: [BANNER_DARK] });
  try {
    const logs = metro({ testKey: keys.test, liveKey: keys.live }, root);
    assert.deepEqual(logs, [`warn: SkipUpdate: Couldn't download the image ${BANNER_DARK}, so it isn't built in. It shows once the app downloads it.`, "SkipUpdate: updated src/su.ts"]);
    assert.equal(readFileSync(join(root, "src", "su.ts"), "utf8"), expected({ ids: [BANNER] }));
  } finally {
    await server({ missing: [] });
  }
  const other = project();
  const logs = metro({ testKey: keys.test, liveKey: keys.live }, other, { assetExts: ["jpg"] });
  assert.match(logs[0], /^warn: SkipUpdate: The image 3cd135f2[0-9a-f]+\.png isn't built in, because Metro doesn't bundle \.png files \(resolver\.assetExts in metro\.config\.js\)\./);
  assert.equal(readFileSync(join(other, "src", "su.ts"), "utf8"), expected({ ids: [] }));
});

test("su-new-keys.json from AI tools updates the file while Metro runs", async () => {
  const root = project();
  const ci = process.env.CI;
  delete process.env.CI;
  try {
    metro({ testKey: keys.test, liveKey: keys.live }, root);
  } finally {
    if (ci !== undefined) process.env.CI = ci;
  }
  const newKeys = fixture("su-new-keys.json");
  writeFileSync(join(root, "su-new-keys.json"), JSON.stringify(newKeys));
  const file = join(root, "src", "su.ts");
  await waitFor(() => readFileSync(file, "utf8") === expected({ newKeys }));
  assert.match(readFileSync(file, "utf8"), /CHECKOUT_THANKS/);
});
