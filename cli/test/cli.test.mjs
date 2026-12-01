// node --test cli/test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { dartString, defaultsFile, generateDart, generateKotlin, generateReactNative, generateScript, generateSwift, parseKey, placeholders, platformDefaults } from "../skipupdate.mjs";

const spec = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "spec");
const payload = JSON.parse(readFileSync(join(spec, "fixtures", "payload-v1-meta.json"), "utf8"));
const golden = (name) => readFileSync(join(spec, "generated", name), "utf8");

test("generated code matches the golden files in spec/generated", () => {
  assert.equal(generateSwift(payload), golden("SU.swift"));
  assert.equal(generateKotlin(payload, "com.skipupdate.sample"), golden("SU.kt"));
  assert.equal(generateScript(payload, { typed: true, importFrom: "skipupdate" }), golden("su.ts"));
  assert.equal(generateScript(payload, { typed: false, importFrom: "skipupdate" }), golden("su.js"));
  assert.equal(generateDart(payload), golden("su.dart"));
  assert.equal(generateReactNative(payload), golden("su.react-native.ts"));
  assert.equal(defaultsFile(payload), golden("su-defaults.json"));
});

test("Dart: strings never interpolate, reserved words get a trailing _, enum names avoid Dart's types", () => {
  assert.equal(dartString("It's $5 \\ {x}\n"), "'It\\'s \\$5 \\\\ {x}\\n'");
  const dart = generateDart({
    ...payload,
    keys: {
      GREETING: { type: "text", value: { en: "{class} in {city} at {in}" } },
      STRING: { type: "enum", options: ["values", "extra_bold", "default"], value: "extra_bold" },
      PRICE: { type: "string", value: "$9 'cheap'" },
    },
  });
  assert.match(dart, /static String GREETING\(\{required String class_, required String city, required String in_\}\) => _su\.string\('GREETING', \{'class': class_, 'city': city, 'in': in_\}\);/);
  assert.match(dart, /enum StringValue \{\n  values_\('values'\),\n  extraBold\('extra_bold'\),\n  default_\('default'\);/);
  assert.match(dart, /orElse: \(\) => StringValue\.extraBold\);/);
  assert.match(dart, /'value': '\\\$9 \\'cheap\\'',/);
});

test("per-platform defaults: one payload when the platforms agree, else one per platform (Dart and React Native)", () => {
  const ios = payload;
  const android = { ...payload, keys: { ...payload.keys, SUPPORT_EMAIL: { ...payload.keys.SUPPORT_EMAIL, value: "android@example.com" } } };
  assert.equal(platformDefaults([{ platform: "ios", payload: ios }, { platform: "android", payload: ios }]).keys.SUPPORT_EMAIL.value, "help@example.com");
  const both = platformDefaults([{ platform: "ios", payload: ios }, { platform: "android", payload: android }]);
  assert.deepEqual(Object.keys(both), ["ios", "android"]);
  assert.equal(both.android.keys.SUPPORT_EMAIL.value, "android@example.com");
  assert.equal(both.ios.keys.HOME_TITLE.description, undefined); // CLI-only metadata stays out
  const dart = generateDart(ios, { defaults: both });
  assert.match(dart, /per platform \(some differ\)/);
  assert.match(dart, /const Map<String, Object\?> suDefaults = \{\n  'ios': \{\n    'schema': 1,/);
  const rn = generateReactNative(ios, { defaults: both });
  assert.match(rn, /export const SU_DEFAULTS: SUDefaults = \{\n  "ios": \{/);
});

test("React Native: bundled images as SU_ASSETS with fixed require paths; .js output without types", () => {
  const id = payload.keys.HOME_BANNER.value.light;
  const rn = generateReactNative(payload, { assets: { folder: "../assets/su-assets", ids: [id] } });
  assert.match(rn, new RegExp(`export const SU_ASSETS: Record<string, number> = \\{\\n  "${id}": require\\("\\.\\./assets/su-assets/${id}"\\),\\n\\};`));
  const js = generateReactNative(payload, { typed: false });
  assert.match(js, /^import \{ SU \} from "skipupdate-react-native";$/m);
  assert.doesNotMatch(js, /: SUDimension|: string \{/);
  assert.match(js, /get BANNER_WIDTH\(\) \{ return SU\.size\("BANNER_WIDTH"\); \},/);
});

test("pull --platform ios,android: fetches both and builds in each platform's values when they differ", async () => {
  const android = { ...payload, keys: { ...payload.keys, HOME_TITLE: { ...payload.keys.HOME_TITLE, value: { en: "Welcome, Android" } } } };
  const seen = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    seen.push({ path: url.pathname, platform: url.searchParams.get("platform"), meta: url.searchParams.get("meta"), sdk: req.headers["x-su-sdk"] });
    if (url.pathname.startsWith("/v1/assets/")) {
      res.writeHead(200, { "Content-Type": "image/png" });
      return res.end(readFileSync(join(spec, "fixtures", "assets", url.pathname.split("/").pop())));
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(url.searchParams.get("platform") === "android" ? android : payload));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const out = mkdtempSync(join(tmpdir(), "su-cli-test-"));
    const key = `http://su_test_abcdefgh12345678@127.0.0.1:${server.address().port}`;
    const su = join(dirname(fileURLToPath(import.meta.url)), "..", "skipupdate.mjs");
    const { stdout } = await promisify(execFile)("node", [su, "pull", "--key", key, "--dart", join(out, "lib", "su.dart"),
      "--react-native", join(out, "src", "su.ts"), "--assets", join(out, "assets", "su-assets")]);
    assert.match(stdout, /values differ by platform: built in per platform \(ios, android\)/);
    const config = seen.filter((r) => r.path === "/v1/config");
    assert.deepEqual(config.map((r) => r.platform).sort(), ["android", "ios"]);
    assert.ok(config.every((r) => r.meta === "1" && r.sdk === "cli/0.2.0"));
    const dart = readFileSync(join(out, "lib", "su.dart"), "utf8");
    assert.match(dart, /'android': \{[\s\S]*'Welcome, Android'/);
    const rn = readFileSync(join(out, "src", "su.ts"), "utf8");
    assert.match(rn, /require\("\.\.\/assets\/su-assets\/3cd135f2[0-9a-f]+\.png"\)/);
    assert.equal(seen.filter((r) => r.path.startsWith("/v1/assets/")).length, 2); // the banner, light and dark
    await assert.rejects(promisify(execFile)("node", [su, "pull", "--key", key, "--platform", "ios,android", "--swift", join(out, "SU.swift")]), /Several platforms only work with --dart or --react-native/);
  } finally {
    server.close();
  }
});

test("placeholders: order of first appearance, count left out of plurals, {{ }} ignored", () => {
  assert.deepEqual(placeholders({ value: { en: "Hi {name}, {city}", de: "{city} {extra}" } }, "en"), ["name", "city", "extra"]);
  assert.deepEqual(placeholders({ plural: true, value: { en: { one: "{count} in {place}", other: "{count}" } } }, "en"), ["place"]);
  assert.deepEqual(placeholders({ value: { en: "Use {{braces}} literally" } }, "en"), []);
});

test("client key: token and base URL", () => {
  assert.deepEqual(parseKey("http://su_test_abc123@localhost:8788"), { token: "su_test_abc123", base: "http://localhost:8788" });
  assert.throws(() => parseKey("https://example.com"));
});

test("defaults file drops CLI-only metadata", () => {
  const defaults = JSON.parse(defaultsFile(payload));
  assert.equal(defaults.keys.HOME_TITLE.description, undefined);
  assert.equal(defaults.keys.HOME_TITLE.tags, undefined);
  assert.deepEqual(defaults.keys.HOME_TITLE.value, payload.keys.HOME_TITLE.value);
});

test("enum options with underscores become camelCase in Swift and keep the raw value", () => {
  const swift = generateSwift({ ...payload, keys: { STYLE: { type: "enum", options: ["extra_bold", "plain"], value: "plain" } } });
  assert.match(swift, /case extraBold = "extra_bold"/);
  assert.match(swift, /\?\? \.plain/);
});
