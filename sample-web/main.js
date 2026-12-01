// SkipUpdate web sample: the "Shop" page. Every value comes from the generated constants in su.js
// (spec/generated/su.js, copied unchanged), which read them through the SDK.
//
// URL parameters:
//   key=<client key>        for example http://su_test_abcdefgh12345678@localhost:8793 (none: bundled defaults only)
//   version=1.2.3, build=45 sent to the server (SDK defaults: 0.0.0 and 0)
//   country=DE              the user's country, sent to the server (none: the server uses the IP address's country)
//   debug=1                 SDK logs in the console
//   defaults=fixture        use spec/fixtures/defaults.json ("… (bundled)" texts) instead of SU_DEFAULTS,
//                           so the bundled defaults are easy to tell apart from published values
import { SU, parseClientKey } from "skipupdate";
import { SU_DEFAULTS, SUString, SUConst, SUURL, SUBool, SUInt, SUFloat, SUColor, SUSize, SUScale, SUEnum, SUImage } from "./su.js";

const params = new URLSearchParams(location.search);
const $ = (selector) => document.querySelector(selector);
const byKey = (key) => document.querySelector(`[data-key="${key}"]`);
const BASE_PRICE = 10;
let count = 1;
// Images are not bundled on the web (SPEC 6): while the server is down the banner can't load.
// Hide it instead of showing a broken image, and try again on Refresh.
let failedBanner = "";
const banner = byKey("HOME_BANNER");

/** The page follows the same appearance as the SkipUpdate colors and images. */
function isDark() {
  if (SU.appearance !== "auto") return SU.appearance === "dark";
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

function languageName(tag) {
  try {
    return new Intl.DisplayNames([tag], { type: "language" }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

function render() {
  document.documentElement.dataset.theme = isDark() ? "dark" : "light";
  SU.applyCSSVariables(); // --su-card-background and --su-card-padding style the cards (style.css)

  byKey("HOME_TITLE").textContent = SUString.HOME_TITLE;
  byKey("WELCOME").textContent = SUString.WELCOME("Sam");
  byKey("PROMO_TEXT").textContent = SUString.PROMO_TEXT;

  const src = SUImage.HOME_BANNER; // "" without a server (no key)
  banner.hidden = !src || src === failedBanner;
  if (src && banner.getAttribute("src") !== src) banner.src = src;
  banner.style.width = SUSize.BANNER_WIDTH;
  banner.style.objectFit = SUScale.BANNER_SCALE;

  const max = SUInt.MAX_ITEMS;
  count = Math.min(Math.max(count, 0), max);
  byKey("CART_COUNT").textContent = SUString.CART_COUNT(count);
  byKey("MAX_ITEMS").textContent = String(max);
  $("#minus").disabled = count <= 0;
  $("#plus").disabled = count >= max;

  const factor = SUFloat.PRICE_FACTOR;
  byKey("PRICE_FACTOR").textContent = String(factor);
  $("#price").textContent = (BASE_PRICE * factor).toFixed(2);

  const checkout = byKey("CHECKOUT_BUTTON");
  const style = SUEnum.CHECKOUT_STYLE; // "classic" | "compact" | "bold"
  checkout.textContent = SUString.CHECKOUT_BUTTON;
  checkout.className = `checkout checkout--${style}`;
  checkout.dataset.style = style;
  checkout.style.backgroundColor = SUColor.PRIMARY;
  byKey("NEW_CHECKOUT").hidden = !SUBool.NEW_CHECKOUT;

  const email = byKey("SUPPORT_EMAIL");
  email.textContent = SUConst.SUPPORT_EMAIL;
  email.href = `mailto:${SUConst.SUPPORT_EMAIL}`;
  byKey("TERMS_URL").href = SUURL.TERMS_URL;

  // Raw values, for people and tests.
  const values = {
    PRIMARY: SUColor.PRIMARY,
    CARD_BACKGROUND: SUColor.CARD_BACKGROUND,
    CARD_PADDING: SUSize.CARD_PADDING,
    BANNER_WIDTH: SUSize.BANNER_WIDTH,
    BANNER_SCALE: SUScale.BANNER_SCALE,
    CHECKOUT_STYLE: style,
    OLD_PROMO: SUConst.OLD_PROMO, // deprecated in SkipUpdate, still delivered
  };
  for (const [key, value] of Object.entries(values)) byKey(key).textContent = value;
  for (const swatch of document.querySelectorAll("[data-swatch]")) swatch.style.background = values[swatch.dataset.swatch];

  $("#release").textContent = String(SU.release);
  $("#environment").textContent = SU.environment || "–";
  $("#source").textContent = SU.release ? "published values" : "bundled defaults";

  const select = $("#language");
  const tags = SU.languages;
  if (select.dataset.tags !== tags.join()) {
    select.replaceChildren(...tags.map((tag) => new Option(languageName(tag), tag)));
    select.dataset.tags = tags.join();
  }
  select.value = SU.language;
  $("#appearance").value = SU.appearance;
}

banner.addEventListener("error", () => {
  failedBanner = banner.getAttribute("src");
  banner.hidden = true;
});
banner.addEventListener("load", () => (failedBanner = ""));

$("#minus").addEventListener("click", () => {
  count -= 1;
  render();
});
$("#plus").addEventListener("click", () => {
  count += 1;
  render();
});
// Both setters notify onChange listeners, which renders the page.
$("#language").addEventListener("change", (event) => (SU.language = event.target.value));
$("#appearance").addEventListener("change", (event) => (SU.appearance = event.target.value));
$("#refresh").addEventListener("click", async () => {
  const button = $("#refresh");
  button.disabled = true;
  $("#status").textContent = "Refreshing…";
  await SU.refresh(); // never rejects; a failed request keeps the current values
  if (failedBanner) {
    failedBanner = "";
    banner.removeAttribute("src"); // render() sets it again, which retries the download
    render();
  }
  button.disabled = false;
  $("#status").textContent = `Checked at ${new Date().toLocaleTimeString()}`;
});

const key = params.get("key") ?? "";
const country = params.get("country") ?? "";
$("#notice").hidden = key !== "";
$("#server").textContent = parseClientKey(key)?.base ?? "none (bundled defaults only)";

// What the SDK sends: two letters, in upper case. It ignores anything else, and then the server uses the IP address.
let countryText = "from the IP address";
if (/^[a-z]{2}$/i.test(country)) countryText = country.toUpperCase();
else if (country) countryText += ` ("${country}" isn't a two-letter code)`;
$("#country").textContent = countryText;

let defaults = SU_DEFAULTS;
if (params.get("defaults") === "fixture") {
  defaults = await fetch("../spec/fixtures/defaults.json")
    .then((response) => response.json())
    .catch(() => SU_DEFAULTS);
}

SU.onChange(render);
SU.start({
  key,
  defaults,
  version: params.get("version") || undefined,
  build: params.get("build") || undefined,
  country: country || undefined,
  debugLogs: params.has("debug"),
});
$("#install-id").textContent = SU.installId; // available right after start()
render();
