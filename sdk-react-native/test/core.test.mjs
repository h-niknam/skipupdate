// The engine with a fake platform. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { createSkipUpdate, parseClientKey } from "../dist/core.js";
import { resetPluralRules, tableCategory } from "../dist/plurals.js";
import { CACHE, KEY, TOKEN, captureWarnings, failingStorage, fakeHost, fakeServer, fakeStorage, fixture, settle } from "./helpers.mjs";

/** A fresh SDK, a fake server for `payload` and an empty storage. */
function setup(payload = fixture("payload-v1"), hostOptions) {
  const host = fakeHost(hostOptions);
  const SU = createSkipUpdate(host);
  const server = fakeServer(payload);
  const storage = fakeStorage();
  return { SU, host, server, storage };
}

const withKeys = (keys, base = fixture("payload-v1"), release = 3) => ({ ...base, release, keys: { ...base.keys, ...keys } });

test("client key: token, base URL and environment; bad keys give null (no URL parsing: React Native's URL can't)", () => {
  assert.deepEqual(parseClientKey("http://su_test_abc123@localhost:8788"), { token: "su_test_abc123", base: "http://localhost:8788", environment: "test" });
  assert.deepEqual(parseClientKey(" https://su_live_k2j4@API.example.com/ "), { token: "su_live_k2j4", base: "https://api.example.com", environment: "live" });
  assert.equal(parseClientKey("http://su_test_abc@[::1]:8788")?.base, "http://[::1]:8788");
  for (const bad of ["", "https://example.com", "https://su_prod_abc@x.com", "ftp://su_test_abc@x.com", "su_test_abc", "http://su_test_ABC@x.com", "http://su_test_a@", null, 42]) {
    assert.equal(parseClientKey(bad), null, String(bad));
  }
});

test("a bad key warns once (even without debugLogs), never requests and serves the built-in values", async () => {
  const { SU, server, storage } = setup();
  const warnings = await captureWarnings(() => SU.start({ key: "nope", defaults: fixture("defaults"), storage }));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /client key isn't valid/);
  await SU.refresh();
  assert.equal(server.requests.length, 0);
  assert.equal(SU.string("HOME_TITLE"), "Welcome (bundled)");
  assert.equal(SU.release, 0);
  assert.equal(SU.isReady, true);
});

test("start() requests /v1/config with token, SDK header, platform, version, build and install id", async () => {
  const { SU, server, storage } = setup();
  await SU.start(KEY, { defaults: fixture("defaults"), storage, version: "1.2.0", build: 45 });
  await SU.refresh();
  const [request] = server.requests;
  assert.equal(server.requests.length, 1);
  assert.equal(`${request.url.origin}${request.url.pathname}`, "http://localhost:8793/v1/config");
  assert.equal(request.headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(request.headers["x-su-sdk"], "react-native/0.1.1");
  assert.equal(request.headers["if-none-match"], undefined);
  assert.equal(request.init.cache, undefined); // React Native's fetch would add a cache-busting parameter
  assert.deepEqual(Object.fromEntries(request.url.searchParams), { platform: "ios", version: "1.2.0", build: "45", id: SU.installId });
  assert.deepEqual([SU.release, SU.environment, SU.string("HOME_TITLE")], [1, "test", "Welcome"]);
});

test("start() shows the built-in values at once and resolves once the saved values are loaded, before the network", async () => {
  const { SU, server } = setup();
  const storage = fakeStorage({ [CACHE]: JSON.stringify({ etag: '"old"', payload: fixture("payload-v2") }) });
  let open;
  server.gate = new Promise((resolve) => (open = resolve));
  const started = SU.start({ key: KEY, defaults: fixture("defaults"), storage });
  assert.equal(SU.string("HOME_TITLE"), "Welcome (bundled)"); // synchronously: the built-in values
  assert.equal(SU.isReady, false);
  await started;
  assert.equal(SU.isReady, true);
  assert.equal(SU.string("HOME_TITLE"), "Welcome back"); // the saved release 2; the request still waits
  open();
  await SU.refresh();
  assert.equal(SU.release, 1);
  assert.equal(server.requests[0].headers["if-none-match"], '"old"');
});

test("install id: a lower-case UUID v4, made on the first start, saved as skipupdate:id and reused", async () => {
  const { SU, server, storage } = setup();
  await SU.start({ key: KEY, storage });
  const id = SU.installId;
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(storage.map.get("skipupdate:id"), id);
  await SU.refresh();
  const other = createSkipUpdate(fakeHost()); // a new launch with the same storage
  await other.start({ key: KEY, storage });
  assert.equal(other.installId, id);
  await other.refresh();
  assert.deepEqual(server.requests.map((r) => r.url.searchParams.get("id")), [id, id]);
});

test("install id: without Web Crypto (Hermes) it's made with Math.random; failing storage keeps one id in memory", async () => {
  const crypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
  try {
    const { SU } = setup();
    await SU.start({ key: KEY, storage: failingStorage() });
    assert.match(SU.installId, /^[0-9a-f-]{36}$/);
    const id = SU.installId;
    await SU.start({ key: KEY, storage: failingStorage() });
    assert.equal(SU.installId, id);
  } finally {
    Object.defineProperty(globalThis, "crypto", crypto);
  }
});

test("no storage: one warning in development; values are kept in memory for this run", async () => {
  const { SU } = setup(fixture("payload-v1"), { dev: true });
  const warnings = await captureWarnings(async () => {
    await SU.start({ key: KEY });
    await SU.start({ key: KEY });
  });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /storage: AsyncStorage/);
  await SU.refresh();
  assert.equal(SU.release, 1);
  const quiet = setup(fixture("payload-v1"), { dev: false }).SU;
  assert.equal((await captureWarnings(() => quiet.start({ key: KEY }))).length, 0); // release builds stay quiet
});

test("country: two letters in any case are sent upper case; anything else isn't sent", async () => {
  const { SU, server, storage } = setup();
  for (const [country, sent] of [["de", "DE"], ["Germany", null], [undefined, null]]) {
    await SU.start({ key: KEY, storage, country });
    await SU.refresh();
    assert.equal(server.requests.at(-1).url.searchParams.get("country"), sent, String(country));
  }
});

test("platform: Platform.OS for ios, android and web, else web; the option picks another", async () => {
  for (const [os, option, sent] of [["ios", undefined, "ios"], ["android", undefined, "android"], ["windows", undefined, "web"], ["ios", "android", "android"], ["ios", "tv", "ios"]]) {
    const { SU, server, storage } = setup(fixture("payload-v1"), { platform: os });
    await SU.start({ key: KEY, storage, platform: option });
    await SU.refresh();
    assert.equal(server.requests[0].url.searchParams.get("platform"), sent, `${os} ${option}`);
  }
});

test("lookup: active payload → built-in values → the type's fallback", async () => {
  const published = fixture("payload-v1");
  delete published.keys.SUPPORT_EMAIL;
  const defaults = fixture("defaults");
  delete defaults.keys.MAX_ITEMS;
  const { SU, storage } = setup(published);
  await SU.start({ key: KEY, defaults, storage });
  await SU.refresh();
  assert.equal(SU.string("HOME_TITLE"), "Welcome");
  assert.equal(SU.constant("SUPPORT_EMAIL"), "help@example.com");
  assert.equal(SU.int("MAX_ITEMS"), 5);
  assert.deepEqual(
    [SU.string("NOPE"), SU.int("NOPE"), SU.bool("NOPE"), SU.float("NOPE"), SU.url("NOPE"), SU.color("NOPE"), SU.size("NOPE"), SU.sizeValue("NOPE"), SU.scale("NOPE"), SU.enumValue("NOPE"), SU.image("NOPE"), SU.imageURL("NOPE")],
    ["", 0, false, 0, "", "transparent", "auto", "wrap", "contain", "", {}, ""],
  );
});

test("a wrong type or a value the SDK can't use counts as missing there: next the built-in values, then the fallback", async () => {
  const { SU, storage } = setup(withKeys({
    MAX_ITEMS: { type: "string", value: "7" },
    PRIMARY: { type: "color", value: { light: "blue" } },
    CARD_PADDING: { type: "size", value: -4 },
    CHECKOUT_STYLE: { type: "enum", options: ["classic", "bold"], value: "neon" },
    BANNER_SCALE: { type: "scale", value: "zoom" },
    OPEN_CHOICE: { type: "enum", value: "anything" }, // no options listed: nothing to check against
    EMPTY_CHOICE: { type: "enum", options: [], value: "anything" },
  }));
  await SU.start({ key: KEY, defaults: fixture("defaults"), storage });
  await SU.refresh();
  assert.equal(SU.int("MAX_ITEMS"), 5);
  assert.equal(SU.constant("MAX_ITEMS"), "7"); // each layer counts by its own type
  assert.equal(SU.color("PRIMARY"), "#666666");
  assert.equal(SU.size("CARD_PADDING"), 16);
  assert.equal(SU.enumValue("CHECKOUT_STYLE"), "classic");
  assert.deepEqual([SU.enumValue("OPEN_CHOICE"), SU.enumValue("EMPTY_CHOICE")], ["anything", "anything"]);
  assert.equal(SU.scale("BANNER_SCALE"), "cover");
});

test("language: the first device language available (full tag, then base), else defaultLanguage; the languages option", async () => {
  const { SU, host, storage } = setup(fixture("payload-v1"), { languages: ["fr-FR", "de-AT", "en-US"] });
  await SU.start({ key: KEY, storage });
  await SU.refresh();
  assert.equal(SU.language, "de");
  host.state.languages = ["pt-BR"];
  assert.equal(SU.language, "en");
  assert.deepEqual(SU.languages, ["en", "de", "ru"]);
  await SU.start({ key: KEY, storage, languages: ["ru_RU"] });
  assert.equal(SU.language, "ru");
  await SU.start({ key: KEY, storage, languages: () => ["de"] });
  assert.equal(SU.string("HOME_TITLE"), "Willkommen");
});

test("SU.language overrides the device, is saved for the next launch and notifies listeners", async () => {
  const { SU, storage } = setup();
  await SU.start({ key: KEY, storage });
  await SU.refresh();
  let calls = 0;
  const stop = SU.onChange(() => calls++);
  SU.language = "ru";
  SU.language = "ru";
  assert.deepEqual([SU.language, SU.string("HOME_TITLE"), calls], ["ru", "Добро пожаловать", 1]);
  await settle();
  assert.equal(storage.map.get("skipupdate:language"), "ru");
  stop();
  const next = createSkipUpdate(fakeHost());
  await next.start({ key: KEY, storage });
  assert.equal(next.language, "ru");
  next.language = null;
  await settle();
  assert.equal(storage.map.has("skipupdate:language"), false);
  assert.equal(next.language, "en");
});

test("text lookup: current language → its base language → defaultLanguage → empty; placeholders", async () => {
  const { SU, storage } = setup(withKeys({
    ONLY_EN: { type: "text", value: { en: "English" } },
    REGIONAL: { type: "text", value: { de: "Deutsch" } },
    NONE: { type: "text", value: { fr: "Français" } },
    BRACES: { type: "text", value: { en: "{{name}} is {name}, {city} stays" } },
  }, { ...fixture("payload-v1"), languages: ["en", "de", "de-AT"] }), { languages: ["de-AT"] });
  await SU.start({ key: KEY, storage });
  await SU.refresh();
  assert.equal(SU.language, "de-AT");
  assert.deepEqual([SU.string("REGIONAL"), SU.string("ONLY_EN"), SU.string("NONE")], ["Deutsch", "English", ""]);
  SU.language = "en";
  assert.equal(SU.string("BRACES", { name: "Sam" }), "{name} is Sam, {city} stays");
  assert.equal(SU.string("WELCOME", { name: 7 }), "Hi 7!");
});

test("plurals: Intl.PluralRules when the engine has it, else the table of SPEC section 7 (Hermes)", async (t) => {
  const { SU, storage } = setup(fixture("payload-v1"), { languages: ["ru"] });
  await SU.start({ key: KEY, storage });
  await SU.refresh();
  const russian = () => [1, 2, 5, 21, 1.5].map((n) => SU.plural("CART_COUNT", n));
  assert.deepEqual(russian(), ["1 товар", "2 товара", "5 товаров", "21 товар", "1.5 товара"]);
  const intl = globalThis.Intl.PluralRules;
  delete globalThis.Intl.PluralRules;
  resetPluralRules();
  t.after(() => {
    globalThis.Intl.PluralRules = intl;
    resetPluralRules();
  });
  assert.deepEqual(russian(), ["1 товар", "2 товара", "5 товаров", "21 товар", "1.5 товара"]); // the table agrees
  const categories = (language, counts) => counts.map((n) => tableCategory(language, n)).join(" ");
  assert.equal(categories("ru", [1, 2, 5, 11, 21, 22, 25, 112]), "one few many many one few many many");
  assert.equal(categories("pl", [1, 2, 5, 22, 25]), "one few many few many");
  assert.equal(categories("ar", [0, 1, 2, 3, 11, 100]), "zero one two few many other");
  assert.equal(categories("cs", [1, 3, 5]), "one few other");
  assert.equal(categories("fr-CA", [0, 1, 2]), "one one other");
  assert.equal(categories("ja", [1]), "other");
  assert.equal(categories("en", [1, 1.5]), "one other");
  SU.language = "en";
  assert.equal(SU.plural("CART_COUNT", 1), "1 item");
  assert.equal(SU.string("CART_COUNT"), "{count} items"); // string() on a plural key: "other", nothing filled
});

test("next_launch: instant keys change right away, next_launch keys at the next start() from the saved values", async () => {
  const { SU, server, storage } = setup();
  await SU.start({ key: KEY, storage });
  await SU.refresh();
  server.payload = fixture("payload-v2");
  await SU.refresh();
  assert.equal(SU.string("HOME_TITLE"), "Welcome back");
  assert.equal(SU.string("PROMO_TEXT"), "Free shipping today");
  server.failures.push("network");
  const next = createSkipUpdate(fakeHost());
  await next.start({ key: KEY, storage });
  await next.refresh();
  assert.equal(next.string("PROMO_TEXT"), "Sale ends Sunday");
});

test("new keys are added right away even when next_launch; keys dropped by a download stay until the next launch", async () => {
  const { SU, server, storage } = setup();
  await SU.start({ key: KEY, storage });
  await SU.refresh();
  server.payload = withKeys({ FRESH: { type: "text", apply: "next_launch", value: { en: "New" } } });
  delete server.payload.keys.TERMS_URL;
  await SU.refresh();
  assert.equal(SU.string("FRESH"), "New");
  assert.equal(SU.url("TERMS_URL"), "https://example.com/terms");
  server.failures.push("network");
  await SU.start({ key: KEY, storage: fakeStorage(Object.fromEntries(storage.map)) });
  assert.equal(SU.url("TERMS_URL"), "");
});

test("ETag: saved with the payload and sent as If-None-Match; 304 changes nothing and doesn't notify", async () => {
  const { SU, server, storage } = setup();
  await SU.start({ key: KEY, storage });
  await SU.refresh();
  assert.equal(JSON.parse(storage.map.get(CACHE)).etag, server.etag());
  let calls = 0;
  SU.onChange(() => calls++);
  await SU.refresh();
  assert.equal(server.requests.at(-1).headers["if-none-match"], server.etag());
  assert.equal(server.requests.at(-1).status, 304);
  assert.equal(calls, 0);
});

test("failures (5xx, 401, network, bad JSON, not a payload) keep the values; the next trigger tries again", async () => {
  const { SU, server, storage } = setup();
  await SU.start({ key: KEY, storage });
  await SU.refresh();
  server.payload = fixture("payload-v2");
  for (const failure of [500, 401, "network", "garbage"]) {
    server.failures.push(failure);
    await SU.refresh();
    assert.equal(SU.release, 1, String(failure));
  }
  await SU.refresh();
  assert.equal(SU.release, 2);
  server.payload = { not: "a payload" };
  await SU.refresh();
  assert.equal(SU.release, 2);
});

test("never more than one request at a time: refresh() joins the running request", async () => {
  const { SU, server, storage } = setup();
  let open;
  server.gate = new Promise((resolve) => (open = resolve));
  await SU.start({ key: KEY, storage });
  const first = SU.refresh();
  const second = SU.refresh();
  await settle();
  assert.equal(server.requests.length, 1);
  open();
  await Promise.all([first, second]);
  server.gate = null;
  await SU.refresh();
  assert.equal(server.requests.length, 2);
});

test("foreground: back in the foreground fetches right away; the interval runs only in the foreground (minimum 30 s)", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { SU, host, server, storage } = setup();
  await SU.start({ key: KEY, storage, refreshInterval: 5 });
  await SU.refresh();
  assert.equal(server.requests.length, 1);
  t.mock.timers.tick(29_000);
  await settle();
  assert.equal(server.requests.length, 1);
  t.mock.timers.tick(1_000);
  await settle();
  assert.equal(server.requests.length, 2);
  host.setForeground(false);
  t.mock.timers.tick(600_000);
  await settle();
  assert.equal(server.requests.length, 2);
  host.setForeground(true);
  await settle();
  assert.equal(server.requests.length, 3);
  t.mock.timers.tick(30_000);
  await settle();
  assert.equal(server.requests.length, 4);
  await captureWarnings(() => SU.start({ key: "nope" }));
  assert.equal(host.listeners().foreground, 0); // a restart removes the old listeners
});

test("colors: #RRGGBB, #RRGGBBAA as rgba(), missing dark uses light; the system and SU.appearance decide", async () => {
  const { SU, host, storage } = setup(withKeys({ GLASS: { type: "color", value: { light: "#11223380" } } }));
  await SU.start({ key: KEY, storage });
  await SU.refresh();
  assert.equal(SU.color("PRIMARY"), "#0A66FF");
  assert.equal(SU.color("GLASS"), "rgba(17, 34, 51, 0.502)");
  let calls = 0;
  SU.onChange(() => calls++);
  host.setDark(true);
  assert.deepEqual([calls, SU.isDark, SU.color("PRIMARY"), SU.color("GLASS")], [1, true, "#4C8DFF", "rgba(17, 34, 51, 0.502)"]);
  SU.appearance = "light";
  host.setDark(false); // not "auto": the system doesn't matter
  assert.deepEqual([calls, SU.color("PRIMARY")], [2, "#0A66FF"]);
  SU.appearance = "nonsense";
  assert.equal(SU.appearance, "auto");
});

test("sizes for styles, raw sizes and resize modes", async () => {
  const { SU, storage } = setup(withKeys({ HALF: { type: "float", value: 0.5 }, WHOLE: { type: "int", value: 7.9 } }));
  await SU.start({ key: KEY, storage });
  await SU.refresh();
  assert.deepEqual([SU.size("CARD_PADDING"), SU.size("BANNER_WIDTH"), SU.sizeValue("BANNER_WIDTH")], [16, "100%", "fill"]);
  assert.equal(SU.scale("BANNER_SCALE"), "cover");
  assert.deepEqual([SU.float("HALF"), SU.int("WHOLE"), SU.bool("NEW_CHECKOUT"), SU.enumValue("CHECKOUT_STYLE")], [0.5, 7, false, "classic"]);
});

test("images: { uri } for the current appearance, the bundled image when SU_ASSETS has it, {} without a server", async () => {
  const { SU, host, server, storage } = setup();
  const light = "3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png";
  await SU.start({ key: KEY, storage, assets: { [light]: 7 } });
  await SU.refresh();
  assert.equal(SU.image("HOME_BANNER"), 7); // Metro's module number for the bundled file
  assert.equal(SU.imageURL("HOME_BANNER"), `http://localhost:8793/v1/assets/${light}`);
  host.setDark(true);
  assert.deepEqual(SU.image("HOME_BANNER"), { uri: "http://localhost:8793/v1/assets/6f4b645a41a1a099fb7f69ea15361b3999ffdfc0e02495c843f2760131a0a5c1.png" });
  server.payload = fixture("payload-v2");
  await SU.refresh();
  assert.match(SU.image("HOME_BANNER").uri, /c04965ce/); // no dark: the light one
  await captureWarnings(() => SU.start({ key: "nope", defaults: fixture("defaults"), storage, assets: { [light]: 7 } }));
  assert.deepEqual(SU.image("HOME_BANNER"), {}); // dark: not bundled, and no server to download from
  assert.equal(SU.imageURL("HOME_BANNER"), "");
  host.setDark(false);
  assert.equal(SU.image("HOME_BANNER"), 7); // light: bundled
});

test("getState(): the same object until something changes; ready turns true when the saved values are loaded", async () => {
  const { SU, host, storage } = setup();
  const started = SU.start({ key: KEY, storage });
  const before = SU.getState();
  assert.equal(before.ready, false);
  assert.equal(SU.getState(), before);
  await started;
  const loaded = SU.getState();
  assert.notEqual(loaded, before);
  assert.deepEqual({ ...loaded }, { ready: true, release: 0, environment: "test", language: "", languages: [], appearance: "auto", isDark: false });
  await SU.refresh();
  assert.equal(SU.getState().release, 1);
  host.setDark(true);
  assert.equal(SU.getState().isDark, true);
});

test("onChange: a throwing listener doesn't stop the others; unsubscribe stops it", async () => {
  const { SU, storage } = setup();
  await SU.start({ key: KEY, storage });
  await SU.refresh();
  const reported = [];
  const original = globalThis.reportError;
  globalThis.reportError = (error) => reported.push(error);
  let called = 0;
  const stopBroken = SU.onChange(() => { throw new Error("broken"); });
  const stop = SU.onChange(() => called++);
  SU.language = "de";
  stop();
  SU.language = "ru";
  stopBroken();
  globalThis.reportError = original;
  assert.deepEqual([called, reported.length], [1, 2]);
});

test("defaults per platform: this platform's payload, else any", async () => {
  const ios = fixture("defaults");
  const android = withKeys({ SUPPORT_EMAIL: { type: "string", value: "android@example.com" } }, fixture("defaults"), 0);
  for (const [platform, email] of [["android", "android@example.com"], ["ios", "help@example.com"], ["web", "android@example.com"]]) {
    const { SU, server, storage } = setup(fixture("payload-v1"), { platform });
    server.failures.push("network");
    await SU.start({ key: KEY, storage, defaults: platform === "web" ? { android } : { ios, android } });
    assert.equal(SU.constant("SUPPORT_EMAIL"), email, platform);
  }
});

test("junk never throws: no fetch, broken storage and payloads, odd options", async () => {
  const { SU, storage } = setup();
  const fetch = globalThis.fetch;
  globalThis.fetch = undefined;
  try {
    await SU.start({ key: KEY, storage: fakeStorage({ [CACHE]: "{not json" }), defaults: { keys: "nope" } });
    await SU.refresh();
    assert.deepEqual([SU.string("X"), SU.languages, SU.language, SU.release], ["", [], "", 0]);
  } finally {
    globalThis.fetch = fetch;
  }
  await captureWarnings(async () => {
    await SU.start({ key: "", defaults: { keys: { X: "not a key", Y: { type: "text", value: { en: 42 } } } }, refreshInterval: "soon", version: {}, storage });
    await SU.start(undefined);
    await SU.start(null);
  });
  assert.deepEqual([SU.string("X"), SU.string("Y"), SU.onChange("not a function")()], ["", "", undefined]);
});
