// Rules ("overrides"): a different value for some people, by platform, app version, build, country or a share of
// users. The server checks everything again; this file only helps people make and read rules.
import { COUNTRY_CODES, countryFlag, countryName, h, icon } from "./dom.js";
import { languageName, previewValue, valueEditor } from "./editors.js";

export const PLATFORM_NAMES = { ios: "iOS", android: "Android", web: "Web" };

/** "2.10" > "2.9". Missing parts are 0; anything after "-" or "+" is ignored (same as the server). */
export function compareVersions(a, b) {
  const parts = (v) => String(v).split(/[-+]/)[0].split(".").map((p) => Number.parseInt(p, 10) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/** Does this rule apply to this app? `inRollout` decides share-of-users rules (we don't know a real install). */
export function ruleMatches(rule, { platform, version, build, country, inRollout }) {
  if (rule.platforms.length && !rule.platforms.includes(platform)) return false;
  if (rule.minVersion && compareVersions(version, rule.minVersion) < 0) return false;
  if (rule.maxVersion && compareVersions(version, rule.maxVersion) > 0) return false;
  if (rule.minBuild && compareVersions(build, rule.minBuild) < 0) return false;
  if (rule.maxBuild && compareVersions(build, rule.maxBuild) > 0) return false;
  if ((rule.countries ?? []).length && !(country && rule.countries.includes(country))) return false;
  if (rule.rollout != null && !inRollout) return false;
  return true;
}

/** One point each for platforms, versions, builds, countries and a share of users (same as the server). */
function specificity(rule) {
  return (rule.platforms.length ? 1 : 0) + (rule.minVersion || rule.maxVersion ? 1 : 0) + (rule.minBuild || rule.maxBuild ? 1 : 0)
    + ((rule.countries ?? []).length ? 1 : 0) + (rule.rollout != null ? 1 : 0);
}

/** The order the server checks rules in: most specific first, then the newest. */
export function sortRules(rules) {
  return [...rules].sort((a, b) => specificity(b) - specificity(a) || (b.createdAt ?? 0) - (a.createdAt ?? 0) || String(a.id).localeCompare(String(b.id)));
}

const joinWords = (items, word) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} ${word} ${items[items.length - 1]}`);

function rangeWords(min, max, what) {
  if (min && max) return min === max ? `${what} ${min}` : `${what} ${min} to ${max}`;
  if (min) return `${what} ${min} or later`;
  if (max) return `${what} ${max} or earlier`;
  return null;
}

/** A rule as the start of a sentence: "50% of the people on iOS in Germany or Austria with app version 2.0 or later get". */
export function whoGets(rule) {
  const countries = rule.countries ?? [];
  let text = rule.rollout != null ? `${rule.rollout}% of the people` : "People";
  if (rule.platforms.length) text += ` on ${joinWords(rule.platforms.map((p) => PLATFORM_NAMES[p]), "or")}`;
  if (countries.length) {
    text += countries.length > 4
      ? ` in ${countries.slice(0, 3).map(countryName).join(", ")} or ${countries.length - 3} more countries`
      : ` in ${joinWords(countries.map(countryName), "or")}`;
  }
  const versions = rangeWords(rule.minVersion, rule.maxVersion, "app version");
  const builds = rangeWords(rule.minBuild, rule.maxBuild, "build");
  if (versions || builds) text += ` with ${[versions, builds].filter(Boolean).join(" and ")}`;
  if (!rule.platforms.length && !countries.length && !versions && !builds && rule.rollout == null) text = "Everyone";
  return `${text} get${text === "Everyone" ? "s" : ""}`;
}

/** Does the rule's version range include `version`? Rules without a version range don't count. */
export function ruleCoversVersion(rule, version) {
  if (!rule.minVersion && !rule.maxVersion) return false;
  if (rule.minVersion && compareVersions(version, rule.minVersion) < 0) return false;
  if (rule.maxVersion && compareVersions(version, rule.maxVersion) > 0) return false;
  return true;
}

function range(min, max, what) {
  if (min && max) return min === max ? `${what} ${min}` : `${what} ${min} – ${max}`;
  if (min) return `${what} ${min} and later`;
  if (max) return `${what} ${max} and earlier`;
  return null;
}

function countriesText(codes, max = 3) {
  const shown = codes.slice(0, max).map((c) => `${countryFlag(c)} ${c}`).join(", ");
  return codes.length > max ? `${shown} +${codes.length - max}` : shown;
}

/** Plain words, for lists and confirmations: "iOS · version 2.0 and later · 🇩🇪 DE · 50% of users". */
export function ruleText(rule) {
  const parts = [];
  if (rule.platforms.length) parts.push(rule.platforms.map((p) => PLATFORM_NAMES[p]).join(", "));
  const versions = range(rule.minVersion, rule.maxVersion, "version");
  if (versions) parts.push(versions);
  const builds = range(rule.minBuild, rule.maxBuild, "build");
  if (builds) parts.push(builds);
  if ((rule.countries ?? []).length) parts.push(countriesText(rule.countries));
  if (rule.rollout != null) parts.push(`${rule.rollout}% of users`);
  return parts.join(" · ") || "Everyone";
}

/** The same, as small colored chips. */
export function ruleChips(rule) {
  const chips = [];
  if (rule.platforms.length) chips.push(h("span", { class: "cond", dataset: { kind: "platform" } }, icon("phone", 12), rule.platforms.map((p) => PLATFORM_NAMES[p]).join(", ")));
  const versions = range(rule.minVersion, rule.maxVersion, "v");
  if (versions) chips.push(h("span", { class: "cond", dataset: { kind: "version" } }, icon("layers", 12), versions.replace("v ", "")));
  const builds = range(rule.minBuild, rule.maxBuild, "build");
  if (builds) chips.push(h("span", { class: "cond", dataset: { kind: "build" } }, icon("hash", 12), builds));
  if ((rule.countries ?? []).length) {
    chips.push(h("span", { class: "cond", dataset: { kind: "country" }, title: rule.countries.map(countryName).join(", ") }, icon("globe", 12), countriesText(rule.countries)));
  }
  if (rule.rollout != null) chips.push(h("span", { class: "cond", dataset: { kind: "rollout" } }, icon("users", 12), `${rule.rollout}% of users`));
  return chips.length ? chips : [h("span", { class: "cond" }, "Everyone")];
}

/** Text, colors and images: a rule may set only part (one language, only dark). The rest comes from the value for everyone. */
export function mergedValue(type, base, value) {
  if ((type === "text" || type === "color" || type === "image") && base && value && typeof base === "object" && typeof value === "object") return { ...base, ...value };
  return value;
}

/**
 * What a rule gives, small, for the key list. When a rule sets only part of a value (German only, dark only),
 * this shows that part, so the rule doesn't look like it gives the same as everyone else.
 */
export function rulePreview(key, rule, app) {
  const value = rule.value;
  const context = { language: app.defaultLanguage, defaultLanguage: app.defaultLanguage, appearance: "light" };
  const partial = value && typeof value === "object";
  if (key.type === "text" && partial) {
    const languages = [...app.languages.filter((l) => l in value), ...Object.keys(value).filter((l) => !app.languages.includes(l))];
    if (!languages.length || languages.includes(app.defaultLanguage)) return previewValue("text", value, context);
    const [first, ...rest] = languages;
    return [
      h("span", { class: "lang-code", title: languageName(first) }, first),
      previewValue("text", value, { ...context, language: first }),
      rest.length ? h("span", { class: "muted small", title: rest.map(languageName).join(", ") }, `+${rest.length}`) : null,
    ];
  }
  if (key.type === "color" && partial) {
    const { light, dark = light } = mergedValue("color", key.value, value);
    return h("span", { class: "color-preview" },
      h("span", { class: "swatch small", style: { background: light }, title: `Light ${light}` }),
      h("span", { class: "swatch small", style: { background: dark }, title: `Dark ${dark}` }),
      h("span", { class: "mono muted" }, value.light ?? `dark ${value.dark}`));
  }
  if (key.type === "image" && partial) {
    const onlyDark = !value.light && value.dark;
    return [previewValue("image", mergedValue("image", key.value, value), { ...context, appearance: onlyDark ? "dark" : "light" }),
      onlyDark ? h("span", { class: "muted small" }, "dark") : null];
  }
  return previewValue(key.type, value, context);
}

// ---------- country picker ----------

/** Chips for the chosen countries plus a search box. Returns { el, get() }. */
export function countryPicker(initial = [], { readOnly = false } = {}) {
  let chosen = [...initial];
  const chips = h("span", { class: "country-chips" });
  const input = h("input", { class: "country-search", placeholder: chosen.length ? "Add a country…" : "Any country. Type to pick some…", "aria-label": "Add a country", autocomplete: "off", disabled: readOnly });
  const list = h("div", { class: "suggestions", role: "listbox", hidden: true });
  let options = [];
  let active = 0;
  const all = COUNTRY_CODES.map((code) => ({ code, name: countryName(code) })).sort((a, b) => a.name.localeCompare(b.name));

  const drawChips = () => {
    chips.replaceChildren(...chosen.map((code) => h("span", { class: "country-chip", title: countryName(code) }, `${countryFlag(code)} ${countryName(code)}`,
      readOnly ? null : h("button", { type: "button", class: "chip-x", "aria-label": `Remove ${countryName(code)}`, onclick: () => { chosen = chosen.filter((c) => c !== code); drawChips(); } }, icon("close", 11)))));
    input.placeholder = chosen.length ? "Add a country…" : "Any country. Type to pick some…";
  };
  const drawList = () => {
    const text = input.value.trim().toLowerCase();
    options = text ? all.filter((c) => !chosen.includes(c.code) && (c.name.toLowerCase().includes(text) || c.code.toLowerCase() === text)).slice(0, 8) : [];
    active = Math.min(active, Math.max(0, options.length - 1));
    list.hidden = !options.length;
    list.replaceChildren(...options.map((c, i) => h("button", {
      type: "button", role: "option", class: i === active ? "on" : "", "aria-selected": String(i === active),
      onmousedown: (e) => { e.preventDefault(); pick(c.code); },
    }, h("span", { class: "flag-emoji" }, countryFlag(c.code)), c.name, h("span", { class: "muted mono small" }, c.code))));
  };
  const pick = (code) => {
    if (!chosen.includes(code)) chosen.push(code);
    input.value = "";
    drawChips();
    drawList();
    input.focus();
  };
  input.addEventListener("input", () => { active = 0; drawList(); });
  input.addEventListener("blur", () => setTimeout(() => { list.hidden = true; }, 100));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && options.length) { e.preventDefault(); active = (active + 1) % options.length; drawList(); }
    else if (e.key === "ArrowUp" && options.length) { e.preventDefault(); active = (active - 1 + options.length) % options.length; drawList(); }
    else if (e.key === "Enter") { e.preventDefault(); if (options[active]) pick(options[active].code); }
    else if (e.key === "Backspace" && input.value === "" && chosen.length) { chosen.pop(); drawChips(); }
  });
  drawChips();
  return { el: h("div", { class: "country-picker" }, chips, h("div", { class: "suggest-wrap" }, input, list)), get: () => [...chosen] };
}

// ---------- one rule ----------

/**
 * The editor for one rule: who gets it, and the value they get. Returns { el, get(), summary }.
 * get() returns the body the API takes, or throws an Error with a friendly message.
 */
export function ruleEditor(key, rule, valueContext) {
  const r = rule ?? { platforms: [], minVersion: null, maxVersion: null, minBuild: null, maxBuild: null, countries: [], rollout: null, value: undefined };
  let platforms = [...r.platforms];
  const platformButtons = Object.entries(PLATFORM_NAMES).map(([id, name]) => {
    const button = h("button", { type: "button", class: `toggle${platforms.includes(id) ? " on" : ""}`, "aria-pressed": String(platforms.includes(id)), onclick: () => {
      platforms = platforms.includes(id) ? platforms.filter((p) => p !== id) : [...platforms, id];
      button.classList.toggle("on", platforms.includes(id));
      button.setAttribute("aria-pressed", String(platforms.includes(id)));
    } }, name);
    return button;
  });
  const text = (value, placeholder, label) => h("input", { class: "short", value: value ?? "", placeholder, "aria-label": label, inputmode: "decimal" });
  const minVersion = text(r.minVersion, "any", "From app version");
  const maxVersion = text(r.maxVersion, "any", "To app version");
  const minBuild = text(r.minBuild, "any", "From build");
  const maxBuild = text(r.maxBuild, "any", "To build");
  const countries = countryPicker(r.countries ?? []);

  // Share of users: everyone, or a slider.
  let limited = r.rollout != null;
  const percent = h("input", { type: "number", class: "short", min: "0.01", max: "100", step: "any", value: r.rollout ?? 10, "aria-label": "Share of users in percent" });
  const slider = h("input", { type: "range", min: "1", max: "100", step: "1", value: Math.round(r.rollout ?? 10), "aria-label": "Share of users" });
  slider.addEventListener("input", () => { percent.value = slider.value; });
  percent.addEventListener("input", () => { slider.value = String(Math.round(Number(percent.value) || 0)); });
  const shareRow = h("div", { class: "share-row" }, slider, h("span", { class: "unit-field" }, percent, h("span", { class: "unit" }, "%")));
  const everyone = h("button", { type: "button", class: `toggle${limited ? "" : " on"}`, onclick: () => setLimited(false) }, "Everyone");
  const some = h("button", { type: "button", class: `toggle${limited ? " on" : ""}`, onclick: () => setLimited(true) }, "Only some");
  const setLimited = (value) => {
    limited = value;
    everyone.classList.toggle("on", !limited);
    some.classList.toggle("on", limited);
    shareRow.hidden = !limited;
  };
  setLimited(limited);

  const editor = valueEditor(key.type, r.value ?? (key.type === "enum" ? key.value : undefined), valueContext);
  const field = (label, hint, ...content) => h("div", { class: "cond-row" }, h("span", { class: "cond-label" }, label), h("div", { class: "cond-body" }, ...content, hint ? h("span", { class: "hint" }, hint) : null));

  const el = h("div", { class: "rule-editor" },
    h("div", { class: "rule-who" },
      h("h4", {}, "Who gets it"),
      field("Platforms", "None picked = all platforms.", h("div", { class: "toggles" }, platformButtons)),
      field("App version", null, h("div", { class: "inline" }, minVersion, h("span", { class: "muted" }, "to"), maxVersion)),
      field("Build", null, h("div", { class: "inline" }, minBuild, h("span", { class: "muted" }, "to"), maxBuild)),
      field("Countries", "Found from the user's internet address. Empty = all countries.", countries.el),
      field("Users", limited ? "The same people stay in when you raise it, so you can start small and grow." : "A share of users tries it first. Raise it step by step.",
        h("div", { class: "toggles" }, everyone, some), shareRow)),
    h("div", { class: "rule-gets" }, h("h4", {}, "What they get"), editor.el));

  return {
    el,
    get() {
      const value = editor.get();
      const body = {
        platforms,
        minVersion: minVersion.value.trim() || null, maxVersion: maxVersion.value.trim() || null,
        minBuild: minBuild.value.trim() || null, maxBuild: maxBuild.value.trim() || null,
        countries: countries.get(),
        rollout: limited ? Number(percent.value) : null,
        value,
      };
      if (limited && !(body.rollout > 0 && body.rollout <= 100)) throw new Error("Pick a share of users from 0.01% to 100%.");
      if (!body.platforms.length && !body.minVersion && !body.maxVersion && !body.minBuild && !body.maxBuild && !body.countries.length && (body.rollout == null || body.rollout >= 100)) {
        throw new Error("Choose who gets this value: platforms, versions, builds, countries or a share of users.");
      }
      return body;
    },
  };
}
