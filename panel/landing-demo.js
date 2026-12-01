// The landing page's hero demo: a few keys of a sample Shop (texts in three languages, a flag, a number with a
// rule, and a color) next to a phone that shows them. Change something and press Publish, and the phone changes,
// like an app on its next check. It follows the SDKs' rules: the phone's language, else the main language; plural
// forms from Intl.PluralRules; a rule for the phone's country wins over the value for everyone; light and dark
// colors; and the same placeholder checks as the panel's Translations tab. Nothing in it reaches the server.

const MAIN = "en";
const LANGUAGES = ["en", "de", "ru"];
const NAMES = { en: "English", de: "Deutsch", ru: "Русский" };
const COUNTRIES = { US: "United States", DE: "Germany", RU: "Russia" };
const FORMS = ["zero", "one", "two", "few", "many", "other"];
const PERSON = "Sam";

// Texts and the MAX_ITEMS rule as in the demo's sample Shop (spec/fixtures/payload-v1-meta.json and
// backend/src/demo.ts), in the order the phone shows them.
const KEYS = {
  WELCOME: { type: "text", value: { en: "Hi {name}!", de: "Hallo {name}!", ru: "Привет, {name}!" } },
  SHOW_PROMO: { type: "bool", value: true },
  PROMO_TEXT: { type: "text", value: { en: "Free shipping today", de: "Heute versandkostenfrei", ru: "Бесплатная доставка сегодня" } },
  CART_COUNT: {
    type: "text",
    plural: true,
    value: {
      en: { one: "{count} item", other: "{count} items" },
      de: { one: "{count} Artikel", other: "{count} Artikel" },
      ru: { one: "{count} товар", few: "{count} товара", many: "{count} товаров", other: "{count} товара" },
    },
  },
  MAX_ITEMS: { type: "int", value: 5, rules: [{ countries: ["DE"], value: 3 }] },
  CHECKOUT_BUTTON: { type: "text", value: { en: "Checkout", de: "Zur Kasse", ru: "Оформить заказ" } },
  PRIMARY: { type: "color", value: { light: "#0A66FF", dark: "#4C8DFF" } },
};

// The panel's type icons and names.
const TYPES = {
  text: { name: "Text", icon: "M4 4.5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9.5L6 20v-3.5H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1zM9 14l3-7 3 7M10.1 11.6h3.8" },
  bool: { name: "Flag", icon: "M8 7h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 7zM16 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5" },
  int: { name: "Whole number", icon: "M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" },
  color: { name: "Color", icon: "M12 3a9 9 0 1 0 0 18c1 0 1.5-.7 1.5-1.5 0-1.2-1-1.5-1-2.5s.8-1.5 2-1.5H17a4 4 0 0 0 4-4c0-4.4-4-8.5-9-8.5zM7.5 11h.01M10 7.5h.01M15 7.5h.01" },
};
const GLOBE = "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.5 9h17M3.5 15h17M12 3c2.3 2.4 3.4 5.4 3.4 9s-1.1 6.6-3.4 9c-2.3-2.4-3.4-5.4-3.4-9S9.7 5.4 12 3z";

const root = document.getElementById("live");
if (root) start(root);

function start(root) {
  const $ = (selector) => root.querySelector(selector);
  const $$ = (selector) => [...root.querySelectorAll(selector)];
  const rules = Object.fromEntries(LANGUAGES.map((tag) => [tag, new Intl.PluralRules(tag)]));
  const formsOf = (tag) => FORMS.filter((form) => rules[tag].resolvedOptions().pluralCategories.includes(form));
  const texts = Object.keys(KEYS).filter((key) => KEYS[key].type === "text");
  const isDark = () => document.documentElement.dataset.theme === "dark";

  // What's published (live) and what's being edited (draft): each key's value, and each key's rules.
  const initial = Object.fromEntries(Object.entries(KEYS).map(([key, { value, rules: keyRules = [] }]) => [key, { value, rules: keyRules }]));
  let live = structuredClone(initial);
  const draft = structuredClone(initial);
  let language = MAIN;
  let country = "US";
  let count = 4;
  let release = 12;

  const rows = $("#live-rows");
  const phone = $("#phone");
  const publish = $("#live-publish");
  const publishLabel = $("#live-publish-label");
  const changes = $("#live-changes");
  const hint = $("#live-hint");
  const startHint = hint.textContent;
  const notPublished = "Not published yet, so the phone still shows what's live.";
  const isLive = () => `Release ${release} is live. Apps get it the next time they open.`;

  // ---------- the keys table ----------
  for (const [key, { type, plural, rules: keyRules = [] }] of Object.entries(KEYS)) {
    const row = element("tr", { "data-key": key, class: keyRules.length ? "has-rules" : "" });
    row.append(element("th", { scope: "row", class: "l-key" },
      element("span", { class: "l-key-inner" },
        element("span", { class: "type-icon", "data-type": type }, icon(TYPES[type].icon)),
        element("span", { class: "l-key-name" }, key, element("small", {}, plural ? "Text · plural" : TYPES[type].name)))));
    if (type === "text") {
      for (const tag of LANGUAGES) {
        const cell = element("td", { "data-lang": tag });
        if (plural) {
          for (const form of formsOf(tag)) cell.append(element("label", { class: "l-form", "data-form": form }, element("span", {}, form), textField(key, tag, form)));
        } else {
          cell.append(textField(key, tag));
        }
        cell.append(element("small", { class: "l-cell-warn", hidden: "" }));
        row.append(cell);
      }
    } else {
      // Not a text: one value for every language.
      row.append(element("td", { colspan: String(LANGUAGES.length), class: "l-any" },
        element("div", { class: "l-any-row" }, ...valueControls(key, type), element("span", { class: "l-every" }, "Every language"))));
    }
    rows.append(row);

    // Its rules, as a small list under it, like the panel's key list.
    keyRules.forEach((rule, index) => {
      const names = rule.countries.map((code) => COUNTRIES[code]).join(", ");
      const ruleRow = element("tr", { class: "l-rule-row", "data-key": key, "data-rule": String(index), title: `Phones in ${names} get this` });
      ruleRow.append(element("th", { scope: "row", class: "l-rule-who" },
        element("span", { class: "l-rule-who-inner" }, element("span", { class: "cond", "data-kind": "country" }, icon(GLOBE), names))));
      ruleRow.append(element("td", { colspan: String(LANGUAGES.length), class: "l-rule-cell" },
        element("div", { class: "l-any-row" }, numberField(`${key} in ${names}`, () => draft[key].rules[index].value, (n) => { draft[key].rules[index].value = n; }),
          element("span", { class: "l-hit" }, "This phone gets it"))));
      rows.append(ruleRow);
    });
  }

  // Narrow screens show only the phone's language (landing.css, max-width 960px). A value that's the same in every
  // language then spans that one column; spanning three would add columns that squeeze the texts.
  const narrow = window.matchMedia("(max-width: 960px)");
  const span = () => { for (const cell of $$("#live-rows td.l-any, #live-rows td.l-rule-cell")) cell.colSpan = narrow.matches ? 1 : LANGUAGES.length; };
  narrow.addEventListener("change", span);
  span();

  function textField(key, tag, form) {
    const input = element("input", {
      value: read(draft[key].value, tag, form),
      lang: tag,
      spellcheck: "false",
      autocomplete: "off",
      "aria-label": `${key}, ${NAMES[tag]}${form ? `, ${form}` : ""}`,
      "data-key": key,
      "data-tag": tag,
      ...(form ? { "data-form": form } : {}),
      ...(tag === MAIN ? {} : { placeholder: "Missing: shows English" }),
    });
    input.addEventListener("input", () => {
      write(draft[key], tag, form, input.value);
      refresh();
    });
    return input;
  }

  function numberField(label, get, set) {
    const input = element("input", { type: "number", min: "1", max: "99", step: "1", inputmode: "numeric", class: "l-number", "aria-label": label, value: String(get()) });
    input.addEventListener("input", () => {
      const number = Math.round(Number(input.value));
      if (input.value !== "" && Number.isFinite(number)) set(Math.min(99, Math.max(1, number)));
      refresh();
    });
    input.addEventListener("change", () => { input.value = String(get()); });
    return input;
  }

  function valueControls(key, type) {
    if (type === "bool") {
      const box = element("input", { type: "checkbox", class: "switch", "aria-label": `${key}, on or off` });
      box.checked = draft[key].value;
      const state = element("span", {}, box.checked ? "On" : "Off");
      box.addEventListener("change", () => {
        draft[key].value = box.checked;
        state.textContent = box.checked ? "On" : "Off";
        refresh();
      });
      return [element("label", { class: "switch-row l-switch" }, box, state)];
    }
    if (type === "int") return [numberField(key, () => draft[key].value, (n) => { draft[key].value = n; })];
    // A color: light and dark.
    return ["light", "dark"].map((mode) => {
      const swatch = element("span", { class: "swatch" });
      const picker = element("input", { type: "color", "aria-label": `${key}, ${mode} color`, value: draft[key].value[mode].toLowerCase() });
      const hex = element("code", { class: "l-hex" }, draft[key].value[mode]);
      swatch.style.background = draft[key].value[mode];
      picker.addEventListener("input", () => {
        draft[key].value[mode] = picker.value.toUpperCase();
        hex.textContent = draft[key].value[mode];
        swatch.style.background = picker.value;
        refresh();
      });
      return element("label", { class: "l-color" }, element("span", { class: "swatch-wrap" }, swatch, picker), element("span", {}, mode === "light" ? "Light" : "Dark"), hex);
    });
  }

  /** Marks what changed, placeholder problems and translation progress, and counts what Publish would send. */
  function refresh() {
    let changed = 0;
    const mark = (node, differs) => {
      node.classList.toggle("changed", differs);
      if (differs) changed += 1;
    };
    for (const input of $$("#live-rows input[data-tag]")) {
      const { key, tag, form } = input.dataset;
      mark(input, read(draft[key].value, tag, form) !== read(live[key].value, tag, form));
    }
    for (const cell of $$("#live-rows td.l-any")) {
      const key = cell.parentElement.dataset.key;
      mark(cell, JSON.stringify(draft[key].value) !== JSON.stringify(live[key].value));
    }
    for (const cell of $$("#live-rows td.l-rule-cell")) {
      const { key, rule } = cell.parentElement.dataset;
      mark(cell, JSON.stringify(draft[key].rules[rule]) !== JSON.stringify(live[key].rules[rule]));
    }
    for (const cell of $$("#live-rows td[data-lang]")) {
      const problem = problemOf(cell.parentElement.dataset.key, cell.dataset.lang);
      const warn = cell.querySelector(".l-cell-warn");
      warn.textContent = problem ?? "";
      warn.hidden = !problem;
    }
    for (const tag of LANGUAGES) {
      const done = texts.filter((key) => hasText(draft[key].value, tag)).length;
      const progress = $(`#live-head [data-lang="${tag}"] .l-progress`);
      progress.textContent = `${Math.round((done / texts.length) * 100)}%`;
      progress.classList.toggle("partial", done < texts.length);
    }
    publish.disabled = changed === 0 || publishLabel.textContent !== "Publish";
    changes.textContent = String(changed);
    changes.hidden = changed === 0;
    if (changed) say(notPublished);
    else if (hint.textContent === notPublished) say(startHint);
  }

  /** The panel's checks: the main language is required; a translation keeps the main language's placeholders. */
  function problemOf(key, tag) {
    const value = draft[key].value;
    if (!hasText(value, tag)) return tag === MAIN ? "Required" : null;
    if (tag === MAIN) return null;
    const main = placeholders(flat(value[MAIN]));
    const here = placeholders(flat(value[tag]));
    const missing = [...main].filter((p) => !here.has(p) && !(KEYS[key].plural && p === "count"));
    const extra = [...here].filter((p) => !main.has(p));
    const list = (names) => names.map((p) => `{${p}}`).join(", ");
    return [missing.length ? `Missing ${list(missing)}` : null, extra.length ? `Extra ${list(extra)}` : null].filter(Boolean).join(" · ") || null;
  }

  function say(text, kind) {
    hint.textContent = text;
    if (kind) hint.dataset.kind = kind;
    else delete hint.dataset.kind;
  }

  // ---------- the phone ----------
  /** A key's value for this phone: the first rule for its country, else the value for everyone. */
  function valueFor(key) {
    const rule = live[key].rules.find((r) => r.countries.includes(country));
    return rule ? rule.value : live[key].value;
  }

  /** What the app shows for a text: the phone's language, else the main language (like the SDKs). */
  function textFor(key) {
    const value = valueFor(key);
    const tag = hasText(value, language) ? language : hasText(value, MAIN) ? MAIN : null;
    if (!tag) return "";
    const text = KEYS[key].plural ? value[tag][rules[tag].select(count)] || value[tag].other : value[tag];
    return text.replace(/\{(\w+)\}/g, (all, name) => (name === "name" ? PERSON : name === "count" ? String(count) : all));
  }

  function render(flash = []) {
    phone.lang = language;
    const max = valueFor("MAX_ITEMS");
    count = Math.min(count, max);
    for (const node of phone.querySelectorAll("[data-key]")) {
      const text = textFor(node.dataset.key);
      if (node.textContent === text) continue;
      node.textContent = text;
      if (flash.length) pulse(node);
    }
    const promo = $("#phone-promo");
    const showPromo = valueFor("SHOW_PROMO");
    if (promo.hidden === showPromo) {
      promo.hidden = !showPromo;
      if (showPromo && flash.includes("SHOW_PROMO")) pulse(promo);
    }
    const cta = $("#phone-cta");
    const color = valueFor("PRIMARY")[isDark() ? "dark" : "light"];
    if (cta.dataset.color !== color) {
      cta.dataset.color = color;
      cta.style.backgroundColor = color;
      cta.style.color = readableOn(color);
      if (flash.includes("PRIMARY")) pulse(cta);
    }
    $("#phone-count").textContent = String(count);
    $("#phone-badge").textContent = String(count);
    $("#phone-badge").hidden = count === 0;
    $("#phone-less").disabled = count === 0;
    $("#phone-more").disabled = count >= max;
    if ($(".l-stepper").dataset.max !== String(max)) {
      if ($(".l-stepper").dataset.max) pulse($(".l-stepper"));
      $(".l-stepper").dataset.max = String(max);
    }
    // The rule this phone gets, and the plural form each language uses for this number.
    for (const ruleRow of $$("#live-rows .l-rule-row")) {
      const { key, rule } = ruleRow.dataset;
      ruleRow.classList.toggle("hit", live[key].rules[rule].countries.includes(country));
    }
    for (const label of $$("#live-rows .l-form")) {
      label.classList.toggle("used", label.dataset.form === rules[label.parentElement.dataset.lang].select(count));
    }
  }

  function pulse(node) {
    node.classList.remove("l-flash");
    void node.offsetWidth; // restarts the animation
    node.classList.add("l-flash");
  }

  /** What the phone shows, to tell whether a publish changed anything you can see. */
  function snapshot() {
    return JSON.stringify([...phone.querySelectorAll("[data-key]")].map((node) => node.textContent)
      .concat([$("#phone-promo").hidden, $("#phone-cta").dataset.color, $(".l-stepper").dataset.max]));
  }

  function setLanguage(tag) {
    language = tag;
    if (hint.dataset.kind === "switch") say(isLive());
    for (const button of $$("#live-langs button")) {
      button.classList.toggle("on", button.dataset.lang === tag);
      button.setAttribute("aria-pressed", String(button.dataset.lang === tag));
    }
    for (const cell of $$(".l-live-table [data-lang]")) cell.classList.toggle("active", cell.dataset.lang === tag);
    render();
  }

  for (const button of $$("#live-langs button")) button.addEventListener("click", () => setLanguage(button.dataset.lang));
  $("#live-country").addEventListener("change", (event) => {
    country = event.target.value;
    if (hint.dataset.kind === "country") say(isLive());
    render();
  });
  $("#phone-less").addEventListener("click", () => { count = Math.max(0, count - 1); render(); });
  $("#phone-more").addEventListener("click", () => { count = Math.min(valueFor("MAX_ITEMS"), count + 1); render(); });
  // The page's light/dark button: the phone follows, with PRIMARY's light or dark color.
  new MutationObserver(() => {
    if (hint.dataset.kind === "theme") say(isLive());
    render();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  publish.addEventListener("click", async () => {
    const changedKeys = Object.keys(KEYS).filter((key) => JSON.stringify(draft[key]) !== JSON.stringify(live[key]));
    if (!changedKeys.length) return;
    const changedLanguages = LANGUAGES.filter((tag) => texts.some((key) => JSON.stringify(draft[key].value[tag]) !== JSON.stringify(live[key].value[tag])));
    const changedModes = ["light", "dark"].filter((mode) => draft.PRIMARY.value[mode] !== live.PRIMARY.value[mode]);
    const changedRules = changedKeys.flatMap((key) => draft[key].rules.filter((rule, index) => JSON.stringify(rule) !== JSON.stringify(live[key].rules[index])));
    const changedValues = changedKeys.filter((key) => JSON.stringify(draft[key].value) !== JSON.stringify(live[key].value));
    const before = snapshot();
    publishLabel.textContent = "Publishing…";
    publish.disabled = true;
    changes.hidden = true;
    await new Promise((resolve) => setTimeout(resolve, 700));
    live = structuredClone(draft);
    release += 1;
    $("#live-release").textContent = `Live · release ${release}`;
    pulse($("#live-release"));
    publishLabel.textContent = "Publish";
    refresh();
    render(changedKeys);

    // When the change isn't on this phone, say how to see it.
    const done = `Release ${release} is live.`;
    const otherLanguage = changedLanguages.find((tag) => tag !== language);
    const ruleCountry = changedRules.flatMap((rule) => rule.countries).find((code) => code !== country);
    const mode = isDark() ? "dark" : "light";
    if (snapshot() !== before) say(isLive());
    else if (otherLanguage && !changedLanguages.includes(language)) say(`${done} Switch the phone to ${NAMES[otherLanguage]} to see it.`, "switch");
    else if (changedLanguages.includes(language)) say(`${done} Change the number of items to see that plural form.`);
    else if (ruleCountry) say(`${done} Put the phone in ${COUNTRIES[ruleCountry]} to see it.`, "country");
    else if (changedValues.some((key) => live[key].rules.some((rule) => rule.countries.includes(country)))) {
      say(`${done} This phone is in ${COUNTRIES[country]}, so its rule still wins. Pick another country to see it.`, "country");
    }
    else if (changedModes.length && !changedModes.includes(mode)) say(`${done} Switch the page to ${mode === "dark" ? "light" : "dark"} (top right) to see that color.`, "theme");
    else say(isLive());
  });

  setLanguage(MAIN);
  refresh();
}

// ---------- helpers ----------
function read(value, tag, form) {
  const entry = value[tag];
  return (form ? entry?.[form] : entry) ?? "";
}

function write(key, tag, form, text) {
  if (form) (key.value[tag] ??= {})[form] = text;
  else key.value[tag] = text;
}

/** Like the panel: a plain text must not be empty; a plural text needs its "other" form. */
function hasText(value, tag) {
  const entry = value[tag];
  if (typeof entry === "string") return entry.trim() !== "";
  return !!entry && typeof entry.other === "string" && entry.other.trim() !== "";
}

function flat(entry) {
  return typeof entry === "string" ? entry : Object.values(entry ?? {}).join(" ");
}

function placeholders(text) {
  return new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]));
}

/** White or near-black text, whichever reads better on this color. */
function readableOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#0B1120" : "#FFFFFF";
}

function icon(path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [name, value] of Object.entries({ class: "icon", viewBox: "0 0 24 24", width: "14", height: "14", "aria-hidden": "true" })) svg.setAttribute(name, value);
  const line = document.createElementNS(svg.namespaceURI, "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}

function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "value") node.value = value;
    else if (value !== "") node.setAttribute(name, value);
    else if (name === "hidden") node.setAttribute(name, "");
  }
  node.append(...children);
  return node;
}
