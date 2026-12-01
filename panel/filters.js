// The filter bar over the key list: search, then menus with checkboxes for types, tags, versions and the rest.
// Inside one menu any checked item matches; different menus all have to match.
import { TYPE_INFO, TYPE_ORDER, h, icon, popover, closePopover, tagLabel, typeIcon } from "./dom.js";
import { languageName } from "./editors.js";
import { compareVersions, ruleCoversVersion } from "./rules.js";

export function emptyFilters() {
  return { query: "", types: [], tags: [], version: "", status: [], rules: [], apply: [], missing: [] };
}

const STATUS = [
  ["unpublished-test", "Not on Test yet", "Changed since the last publish to Test"],
  ["unpublished-live", "Not on Live yet", "Changed since the last publish to Live"],
  ["new", "Never been Live", "No app version uses it yet, so it can still be renamed or deleted"],
  ["deprecated", "Deprecated", "Kept for older app versions"],
  ["ai", "Changed by AI", "Added or changed by an AI tool, and nobody has saved or published it since"],
];
const RULES = [
  ["any", "Has rules"], ["none", "No rules"], ["platform", "A platform rule"], ["version", "An app version rule"],
  ["build", "A build rule"], ["country", "A country rule"], ["rollout", "A share-of-users rule"],
];
const APPLY = [["instant", "Right away"], ["next_launch", "On the next launch"]];

/** Does the key's text miss a translation in `language`? */
function missingIn(key, language) {
  if (key.type !== "text") return false;
  const entry = key.value?.[language];
  return entry == null || entry === "" || (typeof entry === "object" && !entry.other);
}

function hasRuleKind(key, kind) {
  const rules = key.overrides;
  switch (kind) {
    case "any": return rules.length > 0;
    case "none": return rules.length === 0;
    case "platform": return rules.some((r) => r.platforms.length);
    case "version": return rules.some((r) => r.minVersion || r.maxVersion);
    case "build": return rules.some((r) => r.minBuild || r.maxBuild);
    case "country": return rules.some((r) => (r.countries ?? []).length);
    case "rollout": return rules.some((r) => r.rollout != null);
    default: return true;
  }
}

/** ctx: { changed: { test: [names], live: [names] }, defaultLanguage } */
export function applyFilters(keys, f, ctx) {
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  return keys.filter((key) => {
    if (f.types.length && !f.types.includes(key.type)) return false;
    if (f.tags.length && !f.tags.some((t) => key.tags.includes(t))) return false;
    if (f.version && !key.overrides.some((r) => ruleCoversVersion(r, f.version))) return false;
    if (f.status.length && !f.status.some((s) =>
      s === "unpublished-test" ? ctx.changed.test.includes(key.name)
      : s === "unpublished-live" ? ctx.changed.live.includes(key.name)
      : s === "new" ? !key.released
      : s === "deprecated" ? key.deprecated
      : s === "ai" ? !!key.aiChangedAt : false)) return false;
    if (f.rules.length && !f.rules.some((kind) => hasRuleKind(key, kind))) return false;
    if (f.apply.length && !f.apply.includes(key.apply)) return false;
    if (f.missing.length && !f.missing.some((lang) => missingIn(key, lang))) return false;
    if (!words.length) return true;
    const haystack = `${key.name} ${key.description} ${key.tags.join(" ")} ${JSON.stringify(key.value)}`.toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

export function activeCount(f) {
  return f.types.length + f.tags.length + (f.version ? 1 : 0) + f.status.length + f.rules.length + f.apply.length + f.missing.length;
}

/** A checkbox row inside a menu. */
function checkRow(checked, label, onChange, { count, hint } = {}) {
  return h("label", { class: "menu-check" },
    h("input", { type: "checkbox", checked, onchange: (e) => onChange(e.target.checked) }),
    h("span", { class: "menu-check-label" }, label, hint ? h("span", { class: "muted small block" }, hint) : null),
    count != null ? h("span", { class: "menu-count" }, String(count)) : null);
}

const toggle = (list, value, on) => (on ? [...new Set([...list, value])] : list.filter((v) => v !== value));

/**
 * Builds the bar. ctx: { filters, keys, app, tagColors, changed, onChange() }.
 * Returns { bar, chipsRow, update(count) }.
 */
export function filterBar(ctx) {
  const f = ctx.filters;
  const changed = () => { ctx.onChange(); refresh(); };
  const menuButton = (label, iconName, countOf, build) => {
    const badge = h("span", { class: "badge" });
    const button = h("button", { type: "button", class: "filter-button", "aria-haspopup": "dialog", "aria-expanded": "false",
      onclick: () => popover(button, build(), { onClose: refresh }) }, icon(iconName, 14), label, badge, icon("down", 12));
    button.refresh = () => {
      const n = countOf();
      badge.textContent = n ? String(n) : "";
      badge.hidden = !n;
      button.classList.toggle("on", n > 0);
    };
    return button;
  };

  const countBy = (fn) => {
    const counts = new Map();
    for (const key of ctx.keys) for (const value of fn(key)) counts.set(value, (counts.get(value) ?? 0) + 1);
    return counts;
  };

  const typeButton = menuButton("Type", "layers", () => f.types.length, () => {
    const counts = countBy((k) => [k.type]);
    return h("div", { class: "menu-list" },
      TYPE_ORDER.filter((t) => counts.get(t)).map((t) => checkRow(f.types.includes(t), h("span", { class: "inline" }, typeIcon(t, 13), TYPE_INFO[t].label), (on) => { f.types = toggle(f.types, t, on); changed(); }, { count: counts.get(t) })),
      footer(() => { f.types = []; changed(); }));
  });

  const tagButton = menuButton("Tags", "tag", () => f.tags.length, () => {
    const counts = countBy((k) => k.tags);
    const all = [...counts.keys()].sort();
    const list = h("div", { class: "menu-scroll" });
    const search = h("input", { type: "search", placeholder: "Find a tag", "aria-label": "Find a tag", class: "menu-search" });
    const draw = () => {
      const text = search.value.trim().toLowerCase();
      const shown = all.filter((t) => t.includes(text));
      list.replaceChildren(...(shown.length ? shown.map((t) => checkRow(f.tags.includes(t), tagLabel(t, ctx.tagColors), (on) => { f.tags = toggle(f.tags, t, on); changed(); }, { count: counts.get(t) }))
        : [h("p", { class: "muted small pad" }, all.length ? "No tag matches." : "No tags yet. Add them when you edit a key.")]));
    };
    search.addEventListener("input", draw);
    draw();
    return h("div", { class: "menu-list" }, all.length > 6 ? search : null, list, footer(() => { f.tags = []; changed(); }));
  });

  const versionButton = menuButton("Version", "phone", () => (f.version ? 1 : 0), () => {
    const known = [...new Set(ctx.keys.flatMap((k) => k.overrides.flatMap((r) => [r.minVersion, r.maxVersion]).filter(Boolean)))].sort(compareVersions);
    const input = h("input", { class: "short", value: f.version, placeholder: "2.1", "aria-label": "App version", inputmode: "decimal",
      onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); set(input.value); } } });
    const set = (value) => { f.version = String(value ?? "").trim(); changed(); closePopover(); };
    return h("div", { class: "menu-list pad" },
      h("p", { class: "small" }, "Show keys with a rule for this app version."),
      h("div", { class: "inline" }, input, h("button", { type: "button", class: "primary small", onclick: () => set(input.value) }, "Show")),
      known.length ? h("div", { class: "quick-picks" }, h("span", { class: "muted small" }, "In your rules:"), known.map((v) => h("button", { type: "button", class: "chip-button", onclick: () => set(v) }, v))) : null,
      f.version ? footer(() => set("")) : null);
  });

  const moreButton = menuButton("Status", "filter", () => f.status.length + f.rules.length + f.apply.length + f.missing.length, () => {
    const languages = ctx.app.languages.filter((l) => l !== ctx.app.defaultLanguage);
    const section = (title, rows) => h("div", { class: "menu-section" }, h("div", { class: "menu-section-title" }, title), rows);
    return h("div", { class: "menu-list wide" },
      section("Status", STATUS.map(([id, label, hint]) => checkRow(f.status.includes(id), label, (on) => { f.status = toggle(f.status, id, on); changed(); }, { hint }))),
      section("Rules", RULES.map(([id, label]) => checkRow(f.rules.includes(id), label, (on) => { f.rules = toggle(f.rules, id, on); changed(); }))),
      section("Apps use new values", APPLY.map(([id, label]) => checkRow(f.apply.includes(id), label, (on) => { f.apply = toggle(f.apply, id, on); changed(); }))),
      languages.length ? section("Missing a translation", languages.map((l) => checkRow(f.missing.includes(l), languageName(l), (on) => { f.missing = toggle(f.missing, l, on); changed(); }))) : null,
      footer(() => { f.status = []; f.rules = []; f.apply = []; f.missing = []; changed(); }));
  });

  function footer(clear) {
    return h("div", { class: "menu-footer" }, h("button", { type: "button", class: "subtle small", onclick: clear }, "Clear"),
      h("button", { type: "button", class: "small", onclick: closePopover }, "Done"));
  }

  const search = h("input", {
    type: "search", class: "search", value: f.query, placeholder: "Search names, values and tags   ( / )", "aria-label": "Search keys",
    oninput: () => { f.query = search.value; ctx.onChange(); refresh(); },
  });
  const buttons = [typeButton, tagButton, versionButton, moreButton];
  const chipsRow = h("div", { class: "filter-chips" });
  let lastCount = null;

  function refresh(count = lastCount) {
    lastCount = count;
    for (const b of buttons) b.refresh();
    const chips = [];
    const chip = (label, remove) => chips.push(h("span", { class: "filter-chip" }, label,
      h("button", { type: "button", class: "chip-x", "aria-label": "Remove filter", onclick: () => { remove(); changed(); } }, icon("close", 11))));
    for (const t of f.types) chip(h("span", { class: "inline" }, typeIcon(t, 12), TYPE_INFO[t].label), () => { f.types = toggle(f.types, t, false); });
    for (const t of f.tags) chip(tagLabel(t, ctx.tagColors), () => { f.tags = toggle(f.tags, t, false); });
    if (f.version) chip(`Rule for version ${f.version}`, () => { f.version = ""; });
    for (const s of f.status) chip(STATUS.find(([id]) => id === s)[1], () => { f.status = toggle(f.status, s, false); });
    for (const r of f.rules) chip(RULES.find(([id]) => id === r)[1], () => { f.rules = toggle(f.rules, r, false); });
    for (const a of f.apply) chip(APPLY.find(([id]) => id === a)[1], () => { f.apply = toggle(f.apply, a, false); });
    for (const l of f.missing) chip(`No ${languageName(l)} text`, () => { f.missing = toggle(f.missing, l, false); });
    const filtering = chips.length > 0 || f.query.trim() !== "";
    chipsRow.hidden = !filtering;
    chipsRow.replaceChildren(...[...chips,
      filtering && count != null ? h("span", { class: "muted small result-count" }, `${count} of ${ctx.keys.length} keys`) : null,
      filtering ? h("button", { type: "button", class: "subtle small", onclick: () => { Object.assign(f, emptyFilters()); search.value = ""; changed(); } }, "Clear all") : null].filter(Boolean));
  }

  const bar = h("div", { class: "filter-bar" }, h("div", { class: "search-wrap" }, icon("search", 15), search), buttons);
  refresh();
  return { bar, chipsRow, update: refresh };
}
