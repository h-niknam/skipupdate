// The Vite plugin (vite.mjs), driven the way Vite drives it: configResolved, buildStart, transform and the dev
// server's file watcher, against a local server with the build fixtures (spec/fixtures/build). Run: npm test
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { combineBuild, webFile } from "../bin/build.mjs";
import skipupdate from "../vite.mjs";

const fixture = (name) => JSON.parse(readFileSync(new URL(`../../spec/fixtures/build/${name}`, import.meta.url), "utf8"));
const testPayload = fixture("test.json");
const livePayload = fixture("live.json");

let server;
let down = false;
const requests = [];
const keys = {};

before(async () => {
  server = createServer((req, res) => {
    if (down) return req.socket.destroy();
    const token = req.headers.authorization?.slice(7) ?? "";
    const query = new URL(req.url, "http://x").searchParams;
    requests.push({ token, platform: query.get("platform"), version: query.get("version"), sdk: req.headers["x-su-sdk"], etag: req.headers["if-none-match"] });
    if (token === "su_test_nope") return res.writeHead(401).end();
    const payload = token.startsWith("su_live_") ? livePayload : testPayload;
    const etag = `"${token}"`;
    if (req.headers["if-none-match"] === etag) return res.writeHead(304).end();
    res.writeHead(200, { "content-type": "application/json", etag }).end(JSON.stringify(payload));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const host = `127.0.0.1:${server.address().port}`;
  keys.test = `http://su_test_abcdefgh12345678@${host}`;
  keys.live = `http://su_live_abcdefgh12345678@${host}`;
  keys.wrong = `http://su_test_nope@${host}`;
});
after(() => server.close());

/** A project folder: vite.config.ts (or .js), tsconfig.json for TypeScript, package.json with a version. */
function project({ typescript = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "su-vite-"));
  writeFileSync(join(root, typescript ? "vite.config.ts" : "vite.config.js"), "// the plugin reads nothing from here\n");
  if (typescript) writeFileSync(join(root, "tsconfig.json"), "{}\n");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "shop", version: "2.1.0" }));
  return root;
}

/** The plugin with Vite's config for `command`; `logs` gets what it prints. */
function vite(options, root, { command = "serve", watch = null, typescript = true } = {}) {
  const plugin = skipupdate(options);
  const logs = [];
  const logger = { info: (m) => logs.push(m), warn: (m) => logs.push(`warn: ${m}`), error: (m) => logs.push(`error: ${m}`) };
  plugin.configResolved({ root, configFile: join(root, typescript ? "vite.config.ts" : "vite.config.js"), command, logger, build: { watch } });
  const context = { error: (message) => { throw new Error(message); } };
  return {
    logs,
    start: () => plugin.buildStart.call(context),
    transform: (code, id) => plugin.transform.call(context, code, id),
    configureServer: (s) => plugin.configureServer(s),
  };
}

const expected = (typed, options = {}) => webFile(
  combineBuild({ platforms: ["web"], testPayloads: [testPayload], livePayloads: [livePayload], newKeys: options.newKeys ?? null }),
  { typed, keys: { test: keys.test, live: keys.live }, autoStart: options.autoStart, version: "2.1.0" },
);

async function waitFor(check) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(check(), "waited 2 s");
}

test("vite: writes src/su.ts with Test's and Live's values and both keys; the file stays as it is in dev", async () => {
  const root = project();
  requests.length = 0;
  const dev = vite({ testKey: keys.test, liveKey: keys.live }, root);
  await dev.start();
  const file = join(root, "src", "su.ts");
  const text = readFileSync(file, "utf8");
  assert.equal(text, expected(true));
  assert.match(text, /^const LIVE: boolean = false;$/m);
  assert.match(text, /, defaults: SU_DEFAULTS, version: "2\.1\.0" \}\);$/m, "the page asks for the version the values are for");
  assert.deepEqual(dev.logs, ["SkipUpdate: updated src/su.ts"], "no release warnings while you work");
  assert.deepEqual(requests.map((r) => `${r.token} ${r.platform} ${r.version} ${r.sdk}`).sort(), [
    "su_live_abcdefgh12345678 web 2.1.0 vite/0.2.0",
    "su_test_abcdefgh12345678 web 2.1.0 vite/0.2.0",
  ]);
  assert.equal(dev.transform(text, file), null, "dev uses the file as it is");

  // The next start asks with the ETags and writes nothing: the values didn't change.
  requests.length = 0;
  const again = vite({ testKey: keys.test, liveKey: keys.live }, root);
  await again.start();
  assert.deepEqual(requests.map((r) => r.etag).sort(), ['"su_live_abcdefgh12345678"', '"su_test_abcdefgh12345678"']);
  assert.deepEqual(again.logs, []);
});

test("vite build: the bundle gets LIVE = true (the Live key and values), release warnings, and needs the liveKey", async () => {
  const root = project();
  const build = vite({ testKey: keys.test, liveKey: keys.live }, root, { command: "build" });
  await build.start();
  const file = join(root, "src", "su.ts");
  const text = readFileSync(file, "utf8");
  assert.equal(text, expected(true), "the file on disk keeps LIVE = false");
  assert.deepEqual(build.logs, [
    "warn: SkipUpdate: NEW_CHECKOUT, PROMO_TEXT aren't on Live yet, so release builds have the Test value built in. Publish to Live before you ship.",
    "SkipUpdate: updated src/su.ts",
  ]);
  const bundled = build.transform(text, `${file}?used`).code;
  assert.match(bundled, /^const LIVE: boolean = true;$/m);
  assert.equal(bundled.replace("const LIVE: boolean = true;", "const LIVE: boolean = false;"), text, "nothing else changes");
  assert.equal(build.transform("const LIVE: boolean = false;", join(root, "src", "main.ts")), null, "only su.ts");

  await assert.rejects(vite({ testKey: keys.test }, root, { command: "build" }).start(), {
    message: "SkipUpdate: Release builds need your liveKey. Put them in skipupdate({ testKey, liveKey }) in vite.config.ts.",
  });
  const staging = vite({ testKey: keys.test, live: false }, root, { command: "build" });
  await staging.start();
  assert.equal(staging.transform(text, file), null, "live: false builds with the Test key");
  assert.match(staging.logs[0], /^warn: SkipUpdate: There's no liveKey yet/);
});

test("JavaScript projects get src/su.js; `file` and `autoStart` options", async () => {
  const root = project({ typescript: false });
  await vite({ testKey: keys.test, liveKey: keys.live }, root, { typescript: false }).start();
  assert.equal(readFileSync(join(root, "src", "su.js"), "utf8"), expected(false));
  assert.equal(existsSync(join(root, "src", "su.ts")), false);

  const own = vite({ testKey: keys.test, liveKey: keys.live, file: "app/values.ts", autoStart: false }, root, { typescript: false });
  await own.start();
  const text = readFileSync(join(root, "app", "values.ts"), "utf8");
  assert.equal(text, expected(true, { autoStart: false }));
  assert.doesNotMatch(text, /^startSkipUpdate\(\);$/m);
  assert.deepEqual(own.logs, ["SkipUpdate: updated app/values.ts"]);
});

test("keys are checked; a file you wrote isn't written over; a changed file can't build", async () => {
  const root = project();
  await assert.rejects(vite({ testKey: keys.live, liveKey: keys.test }, root).start(), /^Error: SkipUpdate: testKey is your Live key/);
  await assert.rejects(vite({}, root).start(), { message: "SkipUpdate: Add your testKey. Put them in skipupdate({ testKey, liveKey }) in vite.config.ts." });
  await assert.rejects(vite({ testKey: keys.wrong, liveKey: keys.live }, root).start(), /doesn't know your testKey/);

  const file = join(root, "src", "su.ts");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "export const mine = 1;\n");
  await assert.rejects(vite({ testKey: keys.test, liveKey: keys.live }, root).start(), /^Error: SkipUpdate: src\/su\.ts is your own file/);
  assert.equal(readFileSync(file, "utf8"), "export const mine = 1;\n");

  const build = vite({ testKey: keys.test, liveKey: keys.live }, root, { command: "build" });
  assert.throws(() => build.transform("// Generated by SkipUpdate's Vite plugin\nconst LIVE = maybe;", file), /src\/su\.ts was changed by hand/);
});

test("server down: the saved copy, then the file made earlier; with neither, a clear problem", async () => {
  const root = project();
  const file = join(root, "src", "su.ts");
  const options = { testKey: keys.test, liveKey: keys.live };
  try {
    down = true;
    await assert.rejects(vite(options, root).start(), /^Error: SkipUpdate: Couldn't reach http:\/\/127\.0\.0\.1:\d+ \(.+\), and there's no saved copy of your (Test|Live) keys yet/);
    assert.equal(existsSync(file), false);

    down = false;
    await vite(options, root).start();
    down = true;
    const saved = vite(options, root);
    await saved.start();
    assert.match(saved.logs[0], /^warn: SkipUpdate: Couldn't reach .+, so this uses your Test keys from the last download\.$/);
    assert.equal(readFileSync(file, "utf8"), expected(true));

    rmSync(join(root, "node_modules"), { recursive: true });
    const kept = vite(options, root);
    await kept.start();
    assert.match(kept.logs[0], /^warn: SkipUpdate: Couldn't reach http:\/\/127\.0\.0\.1:\d+ \(.+\), so src\/su\.ts stays as it is\.$/);
    assert.equal(readFileSync(file, "utf8"), expected(true));

    const offline = vite({ ...options, offline: true }, root);
    await offline.start();
    assert.match(offline.logs[0], /^warn: SkipUpdate: This runs offline, so src\/su\.ts stays as it is\.$/);
  } finally {
    down = false;
  }
});

test("vite: su-new-keys.json from AI tools updates the file while the app runs; build --watch downloads once", async () => {
  const root = project();
  const dev = vite({ testKey: keys.test, liveKey: keys.live }, root);
  await dev.start();
  const watcher = Object.assign(new EventEmitter(), { added: [], add(path) { this.added.push(path); } });
  dev.configureServer({ watcher });
  const newKeysFile = join(root, "su-new-keys.json");
  assert.deepEqual(watcher.added, [newKeysFile]);

  const newKeys = fixture("su-new-keys.json");
  writeFileSync(newKeysFile, JSON.stringify(newKeys));
  watcher.emit("change", join(root, "src", "main.ts"));
  watcher.emit("add", newKeysFile);
  const file = join(root, "src", "su.ts");
  await waitFor(() => readFileSync(file, "utf8") === expected(true, { newKeys }));
  assert.match(readFileSync(file, "utf8"), /CHECKOUT_THANKS/);

  writeFileSync(newKeysFile, "not json");
  watcher.emit("change", newKeysFile);
  await waitFor(() => dev.logs.some((m) => m.includes("isn't what the SkipUpdate MCP server writes")));
  await waitFor(() => readFileSync(file, "utf8") === expected(true));

  requests.length = 0;
  const watching = vite({ testKey: keys.test, liveKey: keys.live }, root, { command: "build", watch: {} });
  await watching.start();
  await watching.start();
  assert.equal(requests.length, 2, "Test and Live, for the first build only");
});
