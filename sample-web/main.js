// SkipUpdate web sample: the "Shop" page, one example of each kind of value. Every value comes from the generated
// constants in su.js (spec/generated/su.js, copied unchanged), which read them through the SDK.
//
// URL parameters:
//   key=<client key>        for example http://su_test_abcdefgh12345678@localhost:8793 (none: bundled defaults only)
//   version=1.2.3, build=45 sent to the server (SDK defaults: 0.0.0 and 0)
//   country=DE              the user's country, sent to the server (none: the server uses the IP address's country)
//   debug=1                 SDK logs in the console
//   defaults=fixture        use spec/fixtures/defaults.json ("… (bundled)" texts) instead of SU_DEFAULTS,
//                           so the bundled defaults are easy to tell apart from published values
//
// For automated runs, like the iOS sample's hooks: sample.refresh(), sample.language("de"), sample.count(3).
import { SU } from "skipupdate";
import { SU_DEFAULTS, SUString, SUConst, SUURL, SUBool, SUInt, SUFloat, SUColor, SUEnum, SUImage, SUScale } from "./su.js";

const params = new URLSearchParams(location.search);
const $ = (selector) => document.querySelector(selector);
const byKey = (key) => document.querySelector(`[data-key="${key}"]`);
const PRICE = 10; // one item, before PRICE_FACTOR
let count = 3;

function isDark() {
  if (SU.appearance !== "auto") return SU.appearance === "dark";
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

function money(amount) {
  return new Intl.NumberFormat(SU.language || "en", { style: "currency", currency: "USD" }).format(amount);
}

function render() {
  document.documentElement.dataset.theme = isDark() ? "dark" : "light";
  document.documentElement.lang = SU.language || "en";
  SU.applyCSSVariables(); // --su-card-background and --su-card-padding style the cards (style.css)
  document.documentElement.style.setProperty("--accent", SUColor.PRIMARY);

  // Image: shown once it loads (images aren't bundled on the web, SPEC 6).
  const banner = byKey("HOME_BANNER");
  const src = SUImage.HOME_BANNER;
  if (src && banner.getAttribute("src") !== src) banner.src = src;
  banner.hidden = !src;
  banner.style.objectFit = SUScale.BANNER_SCALE;

  // Texts: one plain, one with a value from the app.
  byKey("HOME_TITLE").textContent = SUString.HOME_TITLE;
  byKey("WELCOME").textContent = SUString.WELCOME($("#name").value.trim() || "…");

  // Plural text, a whole number (the cart's limit) and a decimal one (the price factor).
  const max = SUInt.MAX_ITEMS;
  count = Math.min(Math.max(count, 0), max);
  byKey("CART_COUNT").textContent = SUString.CART_COUNT(count);
  $("#minus").disabled = count <= 0;
  $("#plus").disabled = count >= max;
  const dots = byKey("MAX_ITEMS");
  dots.replaceChildren(...Array.from({ length: max }, (_, i) => Object.assign(document.createElement("i"), { className: i < count ? "on" : "" })));
  const factor = SUFloat.PRICE_FACTOR;
  $("#was").hidden = factor >= 1;
  $("#was").textContent = money(count * PRICE);
  $("#total").textContent = money(count * PRICE * factor);

  // A color, a choice of three styles and a flag.
  const checkout = $(".checkout");
  checkout.dataset.style = SUEnum.CHECKOUT_STYLE; // "classic" | "compact" | "bold"
  byKey("CHECKOUT_BUTTON").textContent = SUString.CHECKOUT_BUTTON;
  byKey("NEW_CHECKOUT").toggleAttribute("hidden", !SUBool.NEW_CHECKOUT); // an <svg>: no .hidden property

  // A constant text and a link.
  const email = byKey("SUPPORT_EMAIL");
  email.textContent = SUConst.SUPPORT_EMAIL;
  email.href = `mailto:${SUConst.SUPPORT_EMAIL}`;
  const terms = byKey("TERMS_URL");
  terms.href = SUURL.TERMS_URL;
  terms.textContent = SUURL.TERMS_URL.replace(/^https?:\/\//, "");

  // The languages the app has, from the panel.
  const nav = $("#languages");
  if (nav.dataset.tags !== SU.languages.join()) {
    nav.replaceChildren(...SU.languages.map((tag) => {
      const button = Object.assign(document.createElement("button"), { type: "button", textContent: tag.toUpperCase() });
      button.dataset.tag = tag;
      button.addEventListener("click", () => (SU.language = tag)); // notifies onChange, which renders
      return button;
    }));
    nav.dataset.tags = SU.languages.join();
  }
  for (const button of nav.children) button.setAttribute("aria-pressed", String(button.dataset.tag === SU.language));
}

$("#name").addEventListener("input", render);
$("#minus").addEventListener("click", () => window.sample.count(count - 1));
$("#plus").addEventListener("click", () => window.sample.count(count + 1));

window.sample = {
  refresh: () => SU.refresh(),
  language: (tag) => (SU.language = tag),
  count: (n) => {
    count = n;
    render();
  },
};

let defaults = SU_DEFAULTS;
if (params.get("defaults") === "fixture") {
  defaults = await fetch("../spec/fixtures/defaults.json")
    .then((response) => response.json())
    .catch(() => SU_DEFAULTS);
}

SU.onChange(render);
SU.start({
  key: params.get("key") ?? "",
  defaults,
  version: params.get("version") || undefined,
  build: params.get("build") || undefined,
  country: params.get("country") || undefined,
  debugLogs: params.has("debug"),
});
console.info(`SkipUpdate install id: ${SU.installId}`); // for "10% of users" rules
render();
