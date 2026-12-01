// The CLI's generated spec/generated/su.react-native.ts, unchanged (Node strips its types), running on the SDK.
// Run: npm test
import "./stubs/register.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { KEY, fakeServer, fakeStorage, fixture } from "./helpers.mjs";

const { SU } = await import("skipupdate-react-native");
const { SU_DEFAULTS, SUString, SUConst, SUURL, SUBool, SUInt, SUFloat, SUColor, SUSize, SUScale, SUEnum, SUImage } =
  await import("../../spec/generated/su.react-native.ts");

test("every generated constant reads its value through SU (the built-in SU_DEFAULTS, offline)", async () => {
  const server = fakeServer(fixture("payload-v1"));
  server.failures.push("network");
  SU.language = null;
  SU.appearance = "auto";
  await SU.start({ key: KEY, defaults: SU_DEFAULTS, storage: fakeStorage() });
  await SU.refresh();
  assert.equal(SU.release, 0);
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
  assert.equal(SUSize.CARD_PADDING, 16);
  assert.equal(SUSize.BANNER_WIDTH, "100%");
  assert.equal(SUScale.BANNER_SCALE, "cover");
  assert.equal(SUEnum.CHECKOUT_STYLE, "classic");
  assert.match(SUImage.HOME_BANNER.uri, /\/v1\/assets\/3cd135f2/);
});

test("published values replace them; an unknown option falls back to the generation-time value", async () => {
  const server = fakeServer(fixture("payload-v2"));
  await SU.start({ key: KEY, defaults: SU_DEFAULTS, storage: fakeStorage() });
  await SU.refresh();
  SU.language = "ru";
  assert.equal(SUString.HOME_TITLE, "С возвращением");
  assert.equal(SUString.CART_COUNT(5), "5 товаров");
  assert.deepEqual([SUBool.NEW_CHECKOUT, SUInt.MAX_ITEMS, SUFloat.PRICE_FACTOR, SUColor.PRIMARY], [true, 9, 0.8, "#E4572E"]);
  assert.deepEqual([SUSize.CARD_PADDING, SUScale.BANNER_SCALE, SUEnum.CHECKOUT_STYLE], [24, "contain", "bold"]);
  server.payload = { ...fixture("payload-v2"), release: 3 };
  server.payload.keys.CHECKOUT_STYLE = { type: "enum", options: ["classic", "compact", "bold", "neon"], value: "neon" };
  await SU.refresh();
  assert.equal(SUEnum.CHECKOUT_STYLE, "classic");
  SU.language = null;
});
