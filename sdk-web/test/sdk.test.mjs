// Unit tests for the web SDK (built dist/skipupdate.js) with fake browser APIs. Run: npm test
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { SU, parseClientKey } from "skipupdate";
import { CACHE, KEY, TOKEN, fakeDocument, fakeMedia, fakeServer, fakeStorage, fixture, install, settle } from "./helpers.mjs";

const LIGHT_BANNER = "3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png";
const DARK_BANNER = "6f4b645a41a1a099fb7f69ea15361b3999ffdfc0e02495c843f2760131a0a5c1.png";
const V2_BANNER = "c04965ceb96cfdb1ad54f6f2432d3a0ec79c7dc3ec077ed6db1178b1a9e2d0d0.png";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A fresh fake browser around the SU singleton. start() again behaves like a new launch. */
function setup({ payload = fixture("payload-v1"), languages = ["en-US"], dark = false, storage = fakeStorage() } = {}) {
  const server = fakeServer(payload);
  const document = fakeDocument();
  const media = fakeMedia(dark);
  install({ fetch: server.fetch, storage, document, media, languages });
  SU.language = null;
  SU.appearance = "auto";
  return { server, document, media, storage };
}

const start = (extra = {}) => SU.start({ key: KEY, defaults: fixture("defaults"), ...extra });

// ---------- client key and request ----------

test("client key: token, base URL and environment; bad keys give null", () => {
  assert.deepEqual(parseClientKey("https://su_live_k2j4h5g6f7d8s9a0q1w2e3r4t5@api.example.com"), {
    token: "su_live_k2j4h5g6f7d8s9a0q1w2e3r4t5",
    base: "https://api.example.com",
    environment: "live",
  });
  assert.deepEqual(parseClientKey("http://su_test_abc123@localhost:8788"), { token: "su_test_abc123", base: "http://localhost:8788", environment: "test" });
  assert.equal(parseClientKey(" https://su_live_abc@api.example.com/some/path?x=1 ").base, "https://api.example.com");
  const bad = ["", "nonsense", "https://api.example.com", "https://su_prod_abc@api.example.com", "https://su_test_@api.example.com",
    "https://su_test_ABC@api.example.com", "ftp://su_test_abc@example.com", "su_test_abc", undefined, null, 42];
  for (const key of bad) assert.equal(parseClientKey(key), null, String(key));
});

test("a bad key warns once (even without debugLogs), never requests and serves the defaults", async () => {
  const { server } = setup();
  const warn = mock.method(console, "warn", () => {});
  try {
    await SU.start({ key: "https://example.com", defaults: fixture("defaults") });
    await SU.refresh();
    assert.equal(warn.mock.callCount(), 1);
    assert.doesNotMatch(String(warn.mock.calls[0].arguments[0]), /example\.com/); // never echoes the key
    assert.equal(server.requests.length, 0);
    assert.equal(SU.string("HOME_TITLE"), "Welcome (bundled)");
    assert.equal(SU.release, 0);
    assert.equal(SU.image("HOME_BANNER"), ""); // no server to load images from
    assert.match(SU.installId, UUID_V4); // the install id doesn't need a valid key
  } finally {
    warn.mock.restore();
  }
});

test("start() requests /v1/config with token, SDK header, platform, version, build and install id, bypassing the HTTP cache", async () => {
  const { server } = setup();
  await start();
  const [first] = server.requests;
  assert.equal(`${first.url.origin}${first.url.pathname}`, "http://localhost:8793/v1/config");
  assert.deepEqual(Object.fromEntries(first.url.searchParams), { platform: "web", version: "0.0.0", build: "0", id: SU.installId });
  assert.equal(first.headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(first.headers["x-su-sdk"], "web/0.1.1");
  assert.equal(first.headers["if-none-match"], undefined); // nothing cached yet
  assert.equal(first.cache, "no-store");
  await SU.start(KEY, { defaults: fixture("defaults"), version: "1.2.3", build: 45 }); // the start(key, options) form
  assert.deepEqual(Object.fromEntries(server.requests[1].url.searchParams), { platform: "web", version: "1.2.3", build: "45", id: SU.installId });
});

// ---------- install id and country (SPEC 4) ----------

const sentIds = (server) => server.requests.map((request) => request.url.searchParams.get("id"));
let loads = 0;
/** Another copy of the SDK with nothing in memory, like the next page load. */
const loadSDK = async () => (await import(`../dist/skipupdate.js?load=${++loads}`)).SU;
const startCopy = (sdk, extra = {}) => sdk.start({ key: KEY, defaults: fixture("defaults"), ...extra });

test("install id: a lower-case UUID v4, made once on the first start, saved as skipupdate:id and reused after restarts", async (t) => {
  const randomUUID = t.mock.method(globalThis.crypto, "randomUUID");
  const { storage } = setup();
  const page = await loadSDK(); // the very first page load: nothing saved, nothing in memory
  assert.equal(page.installId, ""); // before start()
  const started = startCopy(page);
  const id = page.installId; // available right after start(), before the download
  assert.match(id, UUID_V4);
  assert.equal(storage.getItem("skipupdate:id"), id);
  await started;
  await startCopy(page, { key: "http://su_live_abcdefgh12345678@localhost:8793" }); // a restart, with the Live key: same id
  const nextPage = await loadSDK(); // the next page load, same storage
  await startCopy(nextPage);
  assert.equal(page.installId, id);
  assert.equal(nextPage.installId, id);
  assert.equal(randomUUID.mock.callCount(), 1);

  const { storage: cleared } = setup(); // cleared site data: a new id on the next page load
  const afterClearing = await loadSDK();
  await startCopy(afterClearing);
  assert.match(afterClearing.installId, UUID_V4);
  assert.notEqual(afterClearing.installId, id);
  assert.equal(cleared.getItem("skipupdate:id"), afterClearing.installId);
});

test("install id: built from crypto.getRandomValues() without crypto.randomUUID() (http:// pages), and without Web Crypto", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  const useCrypto = (value) => Object.defineProperty(globalThis, "crypto", { value, configurable: true, writable: true });
  const idWith = async (crypto) => {
    useCrypto(crypto);
    setup();
    const page = await loadSDK();
    await startCopy(page);
    return page.installId;
  };
  try {
    // Version 4 and variant bits are set over the random ones.
    assert.equal(await idWith({ getRandomValues: (bytes) => bytes.fill(0xff) }), "ffffffff-ffff-4fff-bfff-ffffffffffff");
    assert.equal(await idWith({ getRandomValues: (bytes) => bytes.fill(0) }), "00000000-0000-4000-8000-000000000000");
    assert.match(await idWith(undefined), UUID_V4);
  } finally {
    Object.defineProperty(globalThis, "crypto", original);
  }
});

test("install id: sent as id with every config request (start, refresh, back in the foreground, restart)", async () => {
  const { server, document } = setup();
  await start();
  await SU.refresh();
  document.setVisibility("hidden");
  document.setVisibility("visible"); // requests right away
  await SU.refresh(); // joins that request
  await start();
  assert.match(SU.installId, UUID_V4);
  assert.deepEqual(sentIds(server), Array(4).fill(SU.installId));
});

test("install id: when localStorage throws or is missing, one id is kept in memory for this run", async () => {
  const boom = () => { throw new Error("blocked"); };
  const { server } = setup({ storage: { getItem: boom, setItem: boom, removeItem: boom } });
  const page = await loadSDK(); // a new page load in a private window
  await startCopy(page);
  const id = page.installId;
  assert.match(id, UUID_V4);
  await page.refresh();
  await startCopy(page); // a restart in the same run
  Object.defineProperty(globalThis, "localStorage", { get: boom, configurable: true }); // touching it throws
  await startCopy(page);
  install({ fetch: server.fetch, document: fakeDocument(), media: fakeMedia() }); // no localStorage at all
  await startCopy(page);
  assert.equal(page.installId, id);
  assert.deepEqual(sentIds(server), Array(5).fill(id));
});

test("country: two letters in any case are sent upper case as country, with every request", async () => {
  const { server } = setup();
  await start({ country: "de" });
  await SU.refresh();
  await SU.start(KEY, { defaults: fixture("defaults"), country: "Fr" }); // the start(key, options) form
  await start({ country: "US" });
  assert.deepEqual(server.requests.map((request) => request.url.searchParams.get("country")), ["DE", "DE", "FR", "US"]);
  assert.deepEqual(Object.fromEntries(server.requests[0].url.searchParams), { platform: "web", version: "0.0.0", build: "0", id: SU.installId, country: "DE" });
});

test("country: anything but two letters isn't sent and warns once with debugLogs; without the option there's no country", async () => {
  const { server } = setup();
  const warn = mock.method(console, "warn", () => {});
  const info = mock.method(console, "info", () => {});
  try {
    await start(); // no country option
    await start({ country: undefined, debugLogs: true });
    await start({ country: null, debugLogs: true });
    assert.equal(warn.mock.callCount(), 0);
    const bad = ["DEU", "D", "", " de", "d3", "ÄB", "12", 49, {}];
    for (const country of bad) await start({ country, debugLogs: true });
    await SU.refresh(); // later requests don't warn again
    assert.equal(warn.mock.callCount(), bad.length); // one per start()
    assert.match(warn.mock.calls[0].arguments[0], /options\.country must be two letters/);
    await start({ country: "Germany" }); // without debugLogs: no warning
    assert.equal(warn.mock.callCount(), bad.length);
    assert.equal(server.requests.length, 3 + bad.length + 2);
    for (const request of server.requests) assert.equal(request.url.searchParams.has("country"), false, request.url.search);
  } finally {
    warn.mock.restore();
    info.mock.restore();
  }
});

// ---------- lookup ----------

test("lookup: active payload → bundled defaults → the type's fallback", async () => {
  const defaults = fixture("defaults");
  defaults.keys.ONLY_IN_DEFAULTS = { type: "string", value: "from the defaults" };
  setup();
  const started = SU.start({ key: KEY, defaults });
  assert.equal(SU.string("HOME_TITLE"), "Welcome (bundled)"); // no cache: defaults until the download arrives
  assert.equal(SU.release, 0);
  await started;
  assert.equal(SU.string("HOME_TITLE"), "Welcome");
  assert.equal(SU.release, 1);
  assert.equal(SU.environment, "test");
  assert.equal(SU.constant("ONLY_IN_DEFAULTS"), "from the defaults");
  const fallbacks = {
    string: "", plural: "", constant: "", url: "", bool: false, int: 0, float: 0, color: "transparent",
    size: "auto", sizeValue: "wrap", scale: "contain", enumValue: "", image: "",
  };
  for (const [method, fallback] of Object.entries(fallbacks)) {
    assert.equal(method === "plural" ? SU.plural("MISSING", 2) : SU[method]("MISSING"), fallback, method);
  }
});

test("type mismatch or invalid value: falls back to the defaults, then to the type's fallback", async () => {
  const payload = fixture("payload-v1");
  payload.keys.MAX_ITEMS = { type: "string", value: "9" }; // the type changed on the server
  payload.keys.PRICE_FACTOR = { type: "float", value: "cheap" }; // right type, invalid value
  payload.keys.CARD_BACKGROUND = { type: "color", value: { light: "red" } };
  payload.keys.EXTRA_FLAG = { type: "bool", value: true };
  // Values of the right type that can't be used (SPEC 8): a negative size, an option the key's own options don't list.
  payload.keys.CARD_PADDING = { type: "size", value: -4 };
  payload.keys.CHECKOUT_STYLE = { type: "enum", options: ["classic", "bold"], value: "neon" };
  payload.keys.OPEN_CHOICE = { type: "enum", value: "anything" }; // no options listed: nothing to check against
  payload.keys.EMPTY_CHOICE = { type: "enum", options: [], value: "anything" };
  payload.keys.NO_DEFAULT_SIZE = { type: "size", value: -1 };
  // Values that would fit the requested type: only the type check rejects them.
  payload.keys.SUPPORT_EMAIL = { type: "url", value: "mailto:sales@example.com" };
  payload.keys.EXTRA_NUMBER = { type: "float", value: 7 };
  setup({ payload });
  await start();
  assert.equal(SU.int("MAX_ITEMS"), 5); // bundled default
  assert.equal(SU.constant("MAX_ITEMS"), "9"); // read as the type it has now
  assert.equal(SU.float("PRICE_FACTOR"), 1);
  assert.equal(SU.color("CARD_BACKGROUND"), "#F2F4F8");
  assert.equal(SU.size("CARD_PADDING"), "16px"); // the bundled default, not "-4px"
  assert.equal(SU.sizeValue("NO_DEFAULT_SIZE"), "wrap"); // not in the defaults: the type's fallback
  assert.equal(SU.enumValue("CHECKOUT_STYLE"), "classic");
  assert.equal(SU.enumValue("OPEN_CHOICE"), "anything");
  assert.equal(SU.enumValue("EMPTY_CHOICE"), "anything");
  assert.equal(SU.constant("SUPPORT_EMAIL"), "help@example.com");
  assert.equal(SU.url("SUPPORT_EMAIL"), "mailto:sales@example.com");
  assert.equal(SU.int("EXTRA_NUMBER"), 0);
  assert.equal(SU.float("EXTRA_NUMBER"), 7);
  assert.equal(SU.int("EXTRA_FLAG"), 0); // wrong type and not in the defaults
  assert.equal(SU.color("HOME_TITLE"), "transparent");
  assert.equal(SU.string("PRIMARY"), "");
});

test("missing keys warn once per key, and only with debugLogs", async () => {
  setup();
  const warn = mock.method(console, "warn", () => {});
  const info = mock.method(console, "info", () => {});
  try {
    await start();
    SU.string("NOPE");
    SU.int("NOPE");
    assert.equal(warn.mock.callCount(), 0);
    await start({ debugLogs: true });
    SU.string("NOPE");
    SU.string("NOPE");
    SU.bool("NOPE");
    SU.int("OTHER");
    assert.equal(warn.mock.callCount(), 2);
    assert.match(warn.mock.calls[0].arguments[0], /NOPE is missing/);
    assert.ok(info.mock.callCount() > 0); // debugLogs also logs downloads
    for (const call of [...warn.mock.calls, ...info.mock.calls]) assert.doesNotMatch(call.arguments.join(" "), new RegExp(TOKEN));
  } finally {
    warn.mock.restore();
    info.mock.restore();
  }
});

// ---------- language and texts ----------

test("language: first device language available, full tag then base language, else defaultLanguage", async () => {
  const payload = { ...fixture("payload-v1"), languages: ["en", "de", "ru", "pt-BR", "pt"] };
  const cases = [
    [["de-AT", "en-US"], "de"], // base language
    [["fr-FR", "ru-RU", "en"], "ru"], // the first one that matches
    [["pt-BR", "pt"], "pt-BR"], // full tag first
    [["pt-PT"], "pt"], // then the base language
    [["ja-JP", "fr"], "en"], // nothing matches: defaultLanguage
    [["DE_de"], "de"], // case and underscore tolerant
  ];
  for (const [languages, expected] of cases) {
    setup({ payload, languages });
    await start();
    assert.equal(SU.language, expected, languages.join(","));
  }
  assert.deepEqual(SU.languages, ["en", "de", "ru", "pt-BR", "pt"]);
});

test("SU.language overrides the device, is saved for the next launch and notifies listeners", async () => {
  const { storage } = setup({ languages: ["en-US"] });
  await start();
  let calls = 0;
  const off = SU.onChange(() => calls++);
  SU.language = "de";
  assert.equal(SU.language, "de");
  assert.equal(SU.string("HOME_TITLE"), "Willkommen");
  assert.equal(calls, 1);
  assert.equal(storage.getItem("skipupdate:language"), "de");
  SU.language = "de";
  assert.equal(calls, 1); // unchanged: no notification
  storage.setItem("skipupdate:language", "ru"); // as saved by an earlier launch
  await start();
  assert.equal(SU.language, "ru");
  SU.language = null; // follow the device again
  assert.equal(SU.language, "en");
  assert.equal(storage.getItem("skipupdate:language"), null);
  off();
});

test("text lookup: current language → its base language → defaultLanguage → empty", async () => {
  const payload = fixture("payload-v1");
  payload.languages = ["en", "de", "pt-BR"];
  payload.keys.GREETING = { type: "text", value: { en: "Hello", de: "Hallo", pt: "Olá" } };
  payload.keys.ONLY_FRENCH = { type: "text", value: { fr: "Bonjour" } };
  setup({ payload, languages: ["pt-BR"] });
  await start();
  assert.equal(SU.language, "pt-BR");
  assert.equal(SU.string("GREETING"), "Olá"); // base language of pt-BR
  assert.equal(SU.string("HOME_TITLE"), "Welcome"); // no Portuguese: defaultLanguage
  assert.equal(SU.string("ONLY_FRENCH"), ""); // no text in any of them
  SU.language = "de";
  assert.equal(SU.string("GREETING"), "Hallo");
});

test("placeholders: {name} is filled, {{ and }} are literal braces, unknown ones stay as written", async () => {
  const payload = fixture("payload-v1");
  payload.keys.BRACES = { type: "text", value: { en: "{{name}} is {name}, {{ {a}{b} }}" } };
  payload.keys.ODD = { type: "text", value: { en: "Hi {name}, {missing} {not one} {1x} {_ok}" } };
  setup({ payload });
  await start();
  assert.equal(SU.string("WELCOME", { name: "Sam" }), "Hi Sam!");
  assert.equal(SU.string("WELCOME"), "Hi {name}!");
  assert.equal(SU.string("BRACES", { name: "Sam", a: 1, b: "2" }), "{name} is Sam, { 12 }");
  assert.equal(SU.string("ODD", { name: "Sam", _ok: "yes" }), "Hi Sam, {missing} {not one} {1x} yes");
});

test("plurals: Intl.PluralRules of the text's language, incl. Russian one/few/many", async () => {
  setup({ languages: ["ru-RU"] });
  await start();
  const russian = [1, 3, 5, 11, 21, 22, 25, 0].map((n) => SU.plural("CART_COUNT", n));
  assert.deepEqual(russian, ["1 товар", "3 товара", "5 товаров", "11 товаров", "21 товар", "22 товара", "25 товаров", "0 товаров"]);
  SU.language = "en";
  assert.deepEqual([0, 1, 2].map((n) => SU.plural("CART_COUNT", n)), ["0 items", "1 item", "2 items"]);
  SU.language = "de";
  assert.deepEqual([1, 7].map((n) => SU.plural("CART_COUNT", n)), ["1 Artikel", "7 Artikel"]);
});

test("plurals: a missing category uses other, extra args, English rules for an English fallback text", async () => {
  const payload = fixture("payload-v1");
  payload.keys.FILES = { type: "text", plural: true, value: { en: { one: "{count} file in {folder}", other: "{count} files in {folder}" }, ru: { one: "{count} файл", other: "{count} файла" } } };
  payload.keys.LIKES = { type: "text", plural: true, value: { en: { one: "{count} like", other: "{count} likes" } } };
  setup({ payload, languages: ["ru"] });
  await start();
  assert.equal(SU.plural("FILES", 5), "5 файла"); // ru "many" is missing: other
  assert.equal(SU.plural("LIKES", 1), "1 like"); // no Russian text: English text with English rules
  assert.equal(SU.plural("LIKES", 3), "3 likes");
  SU.language = "en";
  assert.equal(SU.plural("FILES", 1, { folder: "Docs" }), "1 file in Docs");
  assert.equal(SU.string("CART_COUNT"), "{count} items"); // string() on a plural key shows "other"
  assert.equal(SU.plural("HOME_TITLE", 3), "Welcome"); // plural() on a plain text
});

// ---------- applying downloads ----------

test("next_launch: instant keys change right away, next_launch keys at the next start() from the cache", async () => {
  const { server } = setup({ payload: fixture("payload-v2") });
  await start(); // first launch, nothing cached: v2 arrives while the defaults are active
  assert.equal(SU.release, 2);
  assert.equal(SU.string("HOME_TITLE"), "Welcome back"); // instant
  assert.equal(SU.string("PROMO_TEXT"), "Free shipping today"); // next_launch: keeps the value from launch (defaults)

  const second = start(); // the next launch, with the same storage
  assert.equal(SU.string("PROMO_TEXT"), "Sale ends Sunday"); // from the cache, before any download
  assert.equal(SU.release, 2);
  await second;
  assert.equal(server.requests.at(-1).status, 304);

  server.payload = fixture("payload-v1");
  await SU.refresh(); // back to v1 during the session
  assert.equal(SU.string("HOME_TITLE"), "Welcome");
  assert.equal(SU.string("PROMO_TEXT"), "Sale ends Sunday"); // still the value from launch
  await start();
  assert.equal(SU.string("PROMO_TEXT"), "Free shipping today");
});

test("new keys are added right away even when next_launch; keys dropped by a download stay until the next launch", async () => {
  const v1 = fixture("payload-v1");
  v1.keys.SERVER_ONLY = { type: "string", value: "only on the server" };
  const { server } = setup({ payload: v1 });
  await start();
  const v2 = fixture("payload-v2");
  v2.keys.BRAND_NEW = { type: "text", apply: "next_launch", value: { en: "New!" } };
  server.payload = v2; // SERVER_ONLY is gone
  await SU.refresh();
  assert.equal(SU.string("BRAND_NEW"), "New!");
  assert.equal(SU.constant("SERVER_ONLY"), "only on the server");
  await start();
  assert.equal(SU.constant("SERVER_ONLY"), "");
});

test("ETag: saved with the payload and sent as If-None-Match; 304 changes nothing and doesn't notify", async () => {
  const { server, storage } = setup();
  await start();
  const saved = JSON.parse(storage.getItem(CACHE));
  assert.equal(saved.payload.release, 1);
  assert.equal(saved.etag, server.etag());
  let calls = 0;
  const off = SU.onChange(() => calls++);
  await SU.refresh();
  assert.equal(server.requests[1].headers["if-none-match"], saved.etag);
  assert.equal(server.requests[1].status, 304);
  assert.equal(calls, 0);
  assert.equal(SU.release, 1);
  off();
});

test("failures (5xx, 401, network, bad JSON, not a payload) keep the values; the next trigger tries again", async () => {
  const { server, storage } = setup();
  await start();
  server.payload = fixture("payload-v2");
  server.failures.push(503, 401, "network", "garbage");
  for (let i = 0; i < 4; i++) await SU.refresh(); // never rejects
  assert.equal(server.requests.length, 5);
  assert.equal(SU.release, 1);
  assert.equal(SU.string("HOME_TITLE"), "Welcome");
  assert.equal(JSON.parse(storage.getItem(CACHE)).payload.release, 1); // the cache is untouched
  await SU.refresh();
  assert.equal(SU.release, 2);

  install({ fetch: async () => new Response("{}", { status: 200 }), storage, document: fakeDocument(), media: fakeMedia() });
  await SU.refresh(); // 200 but not a payload
  assert.equal(SU.release, 2);
  install({ fetch: () => { throw new Error("sync throw"); }, storage, document: fakeDocument(), media: fakeMedia() });
  await SU.refresh();
  assert.equal(SU.release, 2);
});

test("a failed first launch keeps the bundled defaults", async () => {
  const { server } = setup();
  server.failures.push("network");
  await start();
  assert.equal(SU.release, 0);
  assert.equal(SU.string("HOME_TITLE"), "Welcome (bundled)");
  assert.equal(SU.color("PRIMARY"), "#666666");
});

test("never more than one request at a time: refresh() joins the running request", async () => {
  const { server } = setup();
  let open;
  const gate = new Promise((resolve) => (open = resolve));
  let calls = 0;
  install({ fetch: async (...args) => (calls++, await gate, server.fetch(...args)), storage: fakeStorage(), document: fakeDocument(), media: fakeMedia() });
  const started = start();
  const again = SU.refresh();
  assert.equal(again, SU.refresh());
  open();
  await Promise.all([started, again]);
  assert.equal(calls, 1);
  await SU.refresh(); // done: a new request
  assert.equal(calls, 2);
});

test("triggers: visible again fetches now; the interval only runs while visible (minimum 30 s)", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { server, document } = setup();
  await start({ refreshInterval: 5 }); // below the minimum: 30 s
  assert.equal(server.requests.length, 1);
  t.mock.timers.tick(29_000);
  assert.equal(server.requests.length, 1);
  t.mock.timers.tick(1_000);
  assert.equal(server.requests.length, 2);
  await SU.refresh(); // joins the interval's request
  document.setVisibility("hidden");
  t.mock.timers.tick(120_000);
  assert.equal(server.requests.length, 2); // nothing while hidden
  document.setVisibility("visible");
  assert.equal(server.requests.length, 3); // back in the foreground: right away
  await SU.refresh();
  t.mock.timers.tick(30_000);
  assert.equal(server.requests.length, 4);
  await SU.refresh();
  await start({ refreshInterval: 60 }); // starting again replaces listeners and the timer
  assert.equal(document.listenerCount("visibilitychange"), 1);
  t.mock.timers.tick(30_000);
  assert.equal(server.requests.length, 5);
  t.mock.timers.tick(30_000);
  assert.equal(server.requests.length, 6);
  await settle();
});

// ---------- colors, sizes, scale, images ----------

test("colors: #RRGGBB as is, #RRGGBBAA as rgba(), missing dark uses light, SU.appearance overrides", async () => {
  const payload = fixture("payload-v1");
  payload.keys.OVERLAY = { type: "color", value: { light: "#00000080", dark: "#FFFFFF33" } };
  payload.keys.LIGHT_ONLY = { type: "color", value: { light: "#112233" } };
  payload.keys.OPAQUE = { type: "color", value: { light: "#a1b2c3ff" } };
  payload.keys.BROKEN = { type: "color", value: { light: "blue", dark: "#000000" } };
  const { media } = setup({ payload });
  await start();
  assert.equal(SU.color("PRIMARY"), "#0A66FF");
  assert.equal(SU.color("OVERLAY"), "rgba(0, 0, 0, 0.502)");
  assert.equal(SU.color("OPAQUE"), "#A1B2C3");
  assert.equal(SU.color("BROKEN"), "transparent");
  media.setDark(true); // the system switches to dark
  assert.equal(SU.color("PRIMARY"), "#4C8DFF");
  assert.equal(SU.color("OVERLAY"), "rgba(255, 255, 255, 0.2)");
  assert.equal(SU.color("LIGHT_ONLY"), "#112233"); // no dark: light
  SU.appearance = "light";
  assert.equal(SU.color("PRIMARY"), "#0A66FF");
  media.setDark(false);
  SU.appearance = "dark";
  assert.equal(SU.appearance, "dark");
  assert.equal(SU.color("PRIMARY"), "#4C8DFF");
  SU.appearance = "sepia"; // unknown: auto
  assert.equal(SU.appearance, "auto");
  assert.equal(SU.color("PRIMARY"), "#0A66FF");
});

test("size → CSS strings and sizeValue → raw; scale → object-fit", async () => {
  const payload = fixture("payload-v1");
  Object.assign(payload.keys, {
    HALF: { type: "size", value: 12.5 },
    WRAP: { type: "size", value: "wrap" },
    BAD_SIZE: { type: "size", value: "huge" },
    FIT: { type: "scale", value: "fit" },
    STRETCH: { type: "scale", value: "stretch" },
    CENTER: { type: "scale", value: "center" },
    BAD_SCALE: { type: "scale", value: "zoom" },
  });
  setup({ payload });
  await start();
  assert.equal(SU.size("CARD_PADDING"), "16px");
  assert.equal(SU.sizeValue("CARD_PADDING"), 16);
  assert.equal(SU.size("BANNER_WIDTH"), "100%");
  assert.equal(SU.sizeValue("BANNER_WIDTH"), "fill");
  assert.equal(SU.size("HALF"), "12.5px");
  assert.equal(SU.size("WRAP"), "auto");
  assert.equal(SU.sizeValue("WRAP"), "wrap");
  assert.equal(SU.size("BAD_SIZE"), "auto");
  assert.deepEqual(["BANNER_SCALE", "FIT", "STRETCH", "CENTER", "BAD_SCALE"].map((k) => SU.scale(k)), ["cover", "contain", "fill", "none", "contain"]);
});

test("images: {base}/v1/assets/<id> for the current appearance, light when there is no dark", async () => {
  const { server, media } = setup();
  await start();
  assert.equal(SU.image("HOME_BANNER"), `http://localhost:8793/v1/assets/${LIGHT_BANNER}`);
  media.setDark(true);
  assert.equal(SU.image("HOME_BANNER"), `http://localhost:8793/v1/assets/${DARK_BANNER}`);
  server.payload = fixture("payload-v2"); // light only
  await SU.refresh();
  assert.equal(SU.image("HOME_BANNER"), `http://localhost:8793/v1/assets/${V2_BANNER}`);
  setup();
  const started = SU.start({ key: "https://su_live_abc123@api.example.com", defaults: fixture("defaults") });
  assert.equal(SU.image("HOME_BANNER"), `https://api.example.com/v1/assets/${LIGHT_BANNER}`);
  assert.equal(SU.environment, "live"); // only defaults so far: from the client key
  await started;
  assert.equal(SU.environment, "test"); // then from the downloaded payload (the fake server serves a test payload)
});

test("applyCSSVariables: --su-<kebab-case key> for every color and size key, documentElement by default", async () => {
  const { document } = setup();
  await start();
  SU.applyCSSVariables();
  assert.deepEqual(Object.fromEntries([...document.cssVariables].sort()), {
    "--su-banner-width": "100%",
    "--su-card-background": "#F2F4F8",
    "--su-card-padding": "16px",
    "--su-primary": "#0A66FF",
  });
  const element = { style: { set: {}, setProperty(name, value) { this.set[name] = value; } } };
  SU.appearance = "dark";
  SU.applyCSSVariables(element);
  assert.equal(element.style.set["--su-primary"], "#4C8DFF");
  assert.equal(element.style.set["--su-card-background"], "#1C1F26");
  install({}); // no document at all
  assert.doesNotThrow(() => SU.applyCSSVariables());
  assert.doesNotThrow(() => SU.applyCSSVariables({}));
});

// ---------- change notifications ----------

test("onChange: called for downloads that change values, language and appearance; unsubscribe stops it", async () => {
  const { server, media } = setup();
  server.failures.push("network");
  await start(); // a known starting point: only the defaults
  const calls = [];
  const off = SU.onChange(() => calls.push(SU.string("HOME_TITLE")));
  await SU.refresh();
  assert.deepEqual(calls, ["Welcome"]);
  await SU.refresh(); // 304
  assert.equal(calls.length, 1);
  server.payload = fixture("payload-v2");
  await SU.refresh();
  assert.deepEqual(calls, ["Welcome", "Welcome back"]);
  SU.language = "de";
  assert.equal(calls.at(-1), "Willkommen zurück");
  SU.appearance = "dark";
  assert.equal(calls.length, 4);
  SU.appearance = "dark";
  media.setDark(true); // ignored while overridden
  assert.equal(calls.length, 4);
  SU.appearance = "auto";
  assert.equal(calls.length, 5);
  media.setDark(false); // followed while auto
  assert.equal(calls.length, 6);
  off();
  SU.language = "en";
  media.setDark(true);
  assert.equal(calls.length, 6);
});

test("onChange: start() notifies when it changes values; a throwing listener doesn't stop the others", async () => {
  const { storage } = setup();
  await start(); // caches v1
  const v2 = fixture("payload-v2");
  storage.setItem(CACHE, JSON.stringify({ etag: null, payload: v2 }));
  // A download that only ends when the SDK aborts it (the next start() does).
  const hang = (_, init) => new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  install({ fetch: hang, storage, document: fakeDocument(), media: fakeMedia() });
  const error = mock.method(console, "error", () => {});
  const seen = [];
  const offBroken = SU.onChange(() => { throw new Error("bug in the app"); });
  const callback = () => seen.push(SU.release);
  const offA = SU.onChange(callback);
  const offB = SU.onChange(callback); // same callback twice: two subscriptions
  try {
    void start();
    assert.deepEqual(seen, [2, 2]);
    assert.equal(error.mock.callCount(), 1);
    offA();
    SU.language = "ru";
    assert.deepEqual(seen, [2, 2, 2]);
  } finally {
    offB();
    offBroken();
    error.mock.restore();
  }
  assert.doesNotThrow(() => SU.onChange(null)());
});

// ---------- robustness ----------

test("no browser APIs at all (plain Node): nothing throws, the defaults are served", async () => {
  SU.language = null; // earlier tests' choice would otherwise stay in memory (there's no storage here)
  install({});
  await start();
  await SU.refresh();
  assert.equal(SU.string("HOME_TITLE"), "Welcome (bundled)");
  assert.equal(SU.language, "en");
  SU.language = "de";
  assert.equal(SU.string("HOME_TITLE"), "Willkommen (eingebaut)");
  SU.appearance = "dark";
  assert.equal(SU.color("PRIMARY"), "#999999");
  SU.applyCSSVariables();
  SU.language = null;
});

test("broken browser APIs and junk input never throw", async () => {
  const boom = () => { throw new Error("blocked"); };
  const storage = { getItem: boom, setItem: boom, removeItem: boom };
  SU.language = null;
  install({ fetch: boom, storage, document: { get visibilityState() { return boom(); }, addEventListener: boom }, media: { matchMedia: boom }, languages: ["de"] });
  await start({ debugLogs: false });
  assert.equal(SU.string("HOME_TITLE"), "Willkommen (eingebaut)");
  SU.language = "ru";
  assert.equal(SU.string("HOME_TITLE"), "Добро пожаловать (встроено)");
  SU.appearance = "dark";
  assert.equal(SU.color("PRIMARY"), "#999999");
  SU.appearance = "auto";
  SU.language = null;

  Object.defineProperty(globalThis, "localStorage", { get: boom, configurable: true }); // throws on access
  await start();
  install({ fetch: fakeServer(fixture("payload-v1")).fetch, storage: fakeStorage({ [CACHE]: "{not json" }), document: fakeDocument(), media: fakeMedia() });
  await start(); // a corrupt cache entry is ignored
  assert.equal(SU.release, 1);

  const warn = mock.method(console, "warn", () => {}); // SU.start() without a key warns
  try {
    for (const call of [() => SU.string(undefined), () => SU.plural("CART_COUNT", "3"), () => SU.start(), () => SU.start(null),
      () => SU.start({ key: KEY, defaults: "nope" }), () => SU.string("__proto__"), () => SU.color("constructor")]) {
      assert.doesNotThrow(call);
    }
  } finally {
    warn.mock.restore();
  }
  assert.equal(SU.string("constructor"), "");
  await settle();
});
