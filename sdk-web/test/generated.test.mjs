// The CLI's generated spec/generated/su.js, used unchanged, running on the SDK. Run: npm test
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { KEY, fakeDocument, fakeMedia, fakeServer, fakeStorage, fixture, install } from "./helpers.mjs";

// su.js imports the bare specifier "skipupdate". Outside this package Node can't find it, so point it at our
// build, like the sample's import map does. Same URL as the self-reference below: one SU instance.
const sdk = new URL("../dist/skipupdate.js", import.meta.url).href;
registerHooks({ resolve: (specifier, context, next) => (specifier === "skipupdate" ? { url: sdk, shortCircuit: true } : next(specifier, context)) });
const { SU } = await import("skipupdate");
const { SU_DEFAULTS, SUString, SUConst, SUURL, SUBool, SUInt, SUFloat, SUColor, SUSize, SUScale, SUEnum, SUImage } =
  await import("../../spec/generated/su.js");

function setup(payload, languages = ["en-US"]) {
  const server = fakeServer(payload);
  install({ fetch: server.fetch, storage: fakeStorage(), document: fakeDocument(), media: fakeMedia(false), languages });
  SU.language = null;
  SU.appearance = "auto";
  return server;
}

test("every generated constant reads its value through SU (bundled SU_DEFAULTS, offline)", async () => {
  const server = setup(fixture("payload-v1"));
  server.failures.push("network");
  await SU.start({ key: KEY, defaults: SU_DEFAULTS });
  assert.equal(SU.release, 0); // only defaults
  assert.equal(SUString.HOME_TITLE, "Welcome");
  assert.equal(SUString.WELCOME("Sam"), "Hi Sam!");
  assert.equal(SUString.CART_COUNT(1), "1 item");
  assert.equal(SUString.CART_COUNT(3), "3 items");
  assert.equal(SUString.CHECKOUT_BUTTON, "Checkout");
  assert.equal(SUString.PROMO_TEXT, "Free shipping today");
  assert.equal(SUConst.SUPPORT_EMAIL, "help@example.com");
  assert.equal(SUConst.OLD_PROMO, "Old promo");
  assert.equal(SUURL.TERMS_URL, "https://example.com/terms");
  assert.equal(SUBool.NEW_CHECKOUT, false);
  assert.equal(SUInt.MAX_ITEMS, 5);
  assert.equal(SUFloat.PRICE_FACTOR, 1);
  assert.equal(SUColor.PRIMARY, "#0A66FF");
  assert.equal(SUColor.CARD_BACKGROUND, "#F2F4F8");
  assert.equal(SUSize.CARD_PADDING, "16px");
  assert.equal(SUSize.BANNER_WIDTH, "100%");
  assert.equal(SUScale.BANNER_SCALE, "cover");
  assert.equal(SUEnum.CHECKOUT_STYLE, "classic");
  assert.equal(SUImage.HOME_BANNER, "http://localhost:8793/v1/assets/3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png");
});

test("generated constants follow downloads, language and appearance", async () => {
  const server = setup(fixture("payload-v1"), ["ru-RU", "en"]);
  await SU.start({ key: KEY, defaults: SU_DEFAULTS });
  assert.equal(SUString.HOME_TITLE, "Добро пожаловать");
  assert.deepEqual([1, 3, 5].map((n) => SUString.CART_COUNT(n)), ["1 товар", "3 товара", "5 товаров"]);
  server.payload = fixture("payload-v2");
  await SU.refresh();
  SU.language = "de";
  assert.equal(SUString.HOME_TITLE, "Willkommen zurück");
  assert.equal(SUString.PROMO_TEXT, "Heute versandkostenfrei"); // next_launch
  assert.equal(SUBool.NEW_CHECKOUT, true);
  assert.equal(SUInt.MAX_ITEMS, 9);
  assert.equal(SUFloat.PRICE_FACTOR, 0.8);
  assert.equal(SUSize.CARD_PADDING, "24px");
  assert.equal(SUScale.BANNER_SCALE, "contain");
  SU.appearance = "dark";
  assert.equal(SUColor.PRIMARY, "#FF8A65");
});

test("enum fallback: an option the generated code doesn't know gives the generation-time value", async () => {
  const payload = fixture("payload-v2");
  const server = setup(payload);
  await SU.start({ key: KEY, defaults: SU_DEFAULTS });
  assert.equal(SUEnum.CHECKOUT_STYLE, "bold"); // a known option from the server
  server.payload = structuredClone(payload);
  server.payload.keys.CHECKOUT_STYLE = { type: "enum", options: ["classic", "compact", "bold", "fancy"], value: "fancy" };
  await SU.refresh();
  assert.equal(SU.enumValue("CHECKOUT_STYLE"), "fancy"); // the SDK returns the raw option…
  assert.equal(SUEnum.CHECKOUT_STYLE, "classic"); // …the generated code falls back to its generation-time value
  setup(payload).failures.push("network"); // offline, nothing cached, no defaults: the SDK's fallback ""
  await SU.start({ key: KEY, defaults: { keys: {} } });
  assert.equal(SU.enumValue("CHECKOUT_STYLE"), "");
  assert.equal(SUEnum.CHECKOUT_STYLE, "classic");
});
