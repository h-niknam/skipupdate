// "View as app": the key list the way chosen apps get it. Pick one or more of each: platform, app version, build,
// country, share of users, and which values (your changes, Test or Live). One app: the list shows its values.
// More than one: a table with a column for each app, so differences stand out. Language and light or dark only
// change how values are shown, so they never add columns.
import { get } from "./api.js";
import { COUNTRY_CODES, closePopover, countryFlag, countryName, h, icon, popover, pref, setPref, typeIcon } from "./dom.js";
import { languageName, previewValue } from "./editors.js";
import { PLATFORM_NAMES, compareVersions } from "./rules.js";

export const MAX_COLUMNS = 8;
const OTHER = "*"; // "Other countries": any country without a rule of its own
const VERSION = /^\d{1,4}(\.\d{1,4}){0,3}$/;
const BUILD = /^\d{1,9}$/;
const SOURCES = ["draft", "test", "live"];
const SHARES = ["out", "in"];
const DIMENSIONS = [["platforms", "platform"], ["versions", "version"], ["builds", "build"], ["countries", "country"], ["shares", "share"], ["sources", "source"]];

/** A fresh preview: what was picked last time for this app, or an iOS app on 1.0 with your changes. */
export function newPreview(app, environments) {
  const saved = pref(`viewAs.${app.id}`, null) ?? {};
  const keep = (list, ok, fallback) => {
    const kept = [...new Set((Array.isArray(list) ? list : []).map(String).filter(ok))];
    return kept.length ? kept : fallback;
  };
  return {
    platforms: keep(saved.platforms, (v) => v in PLATFORM_NAMES, ["ios"]),
    versions: keep(saved.versions, (v) => VERSION.test(v), ["1.0"]),
    builds: keep(saved.builds, (v) => BUILD.test(v), ["1"]),
    countries: keep(saved.countries, (v) => v === OTHER || COUNTRY_CODES.includes(v), [OTHER]),
    shares: keep(saved.shares, (v) => SHARES.includes(v), ["out"]),
    sources: keep(saved.sources, (v) => v === "draft" || (SOURCES.includes(v) && environments[v]?.release), ["draft"]),
    languages: keep(saved.languages, (v) => app.languages.includes(v), [app.defaultLanguage]),
    appearances: keep(saved.appearances, (v) => v === "light" || v === "dark", ["light"]),
    show: ["all", "rules", "differ"].includes(saved.show) ? saved.show : "all",
    results: new Map(), // audience id → { payload, winners } from /preview
  };
}

function remember(appId, p) {
  const { platforms, versions, builds, countries, shares, sources, languages, appearances, show } = p;
  setPref(`viewAs.${appId}`, { platforms, versions, builds, countries, shares, sources, languages, appearances, show });
}

const ordered = {
  platforms: (list) => Object.keys(PLATFORM_NAMES).filter((v) => list.includes(v)),
  versions: (list) => [...list].sort(compareVersions),
  builds: (list) => [...list].sort((a, b) => Number(a) - Number(b)),
  countries: (list) => [...list].sort((a, b) => Number(a === OTHER) - Number(b === OTHER) || countryName(a).localeCompare(countryName(b))),
  shares: (list) => SHARES.filter((v) => list.includes(v)),
  sources: (list) => SOURCES.filter((v) => list.includes(v)),
};

/** Every app the picks describe, in a steady order. Each one becomes a column. */
export function audiences(p) {
  let list = [{}];
  for (const [field, dimension] of DIMENSIONS) {
    list = list.flatMap((partial) => ordered[field](p[field]).map((value) => ({ ...partial, [dimension]: value })));
  }
  return list.map((a) => ({ ...a, id: DIMENSIONS.map(([, d]) => a[d]).join("|") }));
}

export const shownAudiences = (p) => audiences(p).slice(0, MAX_COLUMNS);

/** Asks the server for the apps it doesn't have yet. */
export async function loadPreview(appId, p) {
  const missing = shownAudiences(p).filter((a) => !p.results.has(a.id));
  await Promise.all(missing.map(async (a) => {
    const query = new URLSearchParams({
      platform: a.platform, version: a.version, build: a.build, country: a.country === OTHER ? "" : a.country, rollout: a.share, source: a.source,
    });
    p.results.set(a.id, await get(`/api/apps/${appId}/preview?${query}`));
  }));
}

/** What one app gets for a key: { state: "loading" | "missing" | "ok", value, winner }. */
export function resolved(p, audience, key) {
  const result = p.results.get(audience.id);
  if (!result) return { state: "loading" };
  const entry = result.payload?.keys?.[key.name];
  if (!entry) return { state: "missing", source: audience.source };
  return { state: "ok", value: entry.value, winner: result.winners?.[key.name] ?? null };
}

/** How values are shown: which languages and which of light and dark. */
export function display(p, app) {
  return {
    languages: app.languages.filter((l) => p.languages.includes(l)),
    appearances: ["light", "dark"].filter((a) => p.appearances.includes(a)),
    defaultLanguage: app.defaultLanguage,
  };
}

/** The part of a value that's on screen, for telling whether two apps see something different. */
function signature(key, v, d) {
  if (v.state !== "ok") return v.state;
  const value = v.value;
  if (key.type === "text") return JSON.stringify(d.languages.map((l) => value?.[l] ?? value?.[d.defaultLanguage] ?? null));
  if (key.type === "color" || key.type === "image") return JSON.stringify(d.appearances.map((a) => value?.[a] ?? value?.light ?? null));
  return JSON.stringify(value);
}

/** The keys to list, after the "Show" choice: all, only where a rule changes the value, or only where apps differ. */
export function previewFilter(keys, p, app) {
  if (p.show === "all") return keys;
  const shown = shownAudiences(p);
  const d = display(p, app);
  return keys.filter((key) => {
    const values = shown.map((a) => resolved(p, a, key));
    if (p.show === "rules") return values.some((v) => v.winner);
    if (shown.length < 2) return true;
    return new Set(values.filter((v) => v.state !== "loading").map((v) => signature(key, v, d))).size > 1;
  });
}

// ---------- showing a value ----------

/** A value the way the picked languages and light or dark show it. */
export function viewValue(type, value, d) {
  if (type === "text") {
    if (d.languages.length === 1) return textLine(value, d.languages[0], d);
    return h("div", { class: "vv-lines" }, d.languages.map((l) => h("div", { class: "vv-line" }, h("span", { class: "lang-code" }, l), textLine(value, l, d))));
  }
  if (type === "color") {
    return h("span", { class: "vv-pair" }, d.appearances.map((a) => {
      const color = value?.[a] ?? value?.light;
      return h("span", { class: "color-preview", title: `${a === "dark" ? "Dark" : "Light"}: ${color}` },
        h("span", { class: "swatch small", style: { background: color } }), h("span", { class: "mono" }, color));
    }));
  }
  if (type === "image") {
    return h("span", { class: "vv-pair" }, d.appearances.map((a) => {
      const id = (a === "dark" && value?.dark) || value?.light;
      return id ? h("img", { class: "thumb", src: `/v1/assets/${id}`, alt: "", title: a === "dark" ? "Dark" : "Light" }) : h("span", { class: "muted" }, "—");
    }));
  }
  return previewValue(type, value, { language: d.languages[0], defaultLanguage: d.defaultLanguage, appearance: d.appearances[0] });
}

function textLine(value, language, d) {
  const own = value?.[language];
  const missing = own == null || own === "" || (typeof own === "object" && !own.other);
  const shown = previewValue("text", value, { language, defaultLanguage: d.defaultLanguage });
  if (!missing || language === d.defaultLanguage) return shown;
  return h("span", { class: "vv-fallback", title: `No ${languageName(language)} text yet, so apps show the main language` }, shown,
    h("span", { class: "pill" }, "main language"));
}

/** A value for one app in the list or a table cell: the value, "…" while loading, or why there's none. */
export function valueCell(key, v, d) {
  if (v.state === "loading") return h("span", { class: "muted" }, "…");
  if (v.state === "missing") return h("span", { class: "muted small" }, v.source === "draft" ? "—" : `Not on ${v.source === "live" ? "Live" : "Test"} yet`);
  return [viewValue(key.type, v.value, d), v.winner ? h("span", { class: "pill accent", title: "A rule gives this app another value" }, "rule") : null];
}

// ---------- labels ----------

function releaseLabel(source, environments) {
  if (source === "draft") return "Your changes";
  const name = source === "live" ? "Live" : "Test";
  const number = environments[source]?.release?.number;
  return number ? `${name} #${number}` : name;
}

function countryLabel(code) {
  return code === OTHER ? "Other countries" : `${countryFlag(code)} ${countryName(code)}`;
}

function partLabel(dimension, a, environments) {
  switch (dimension) {
    case "platform": return PLATFORM_NAMES[a.platform];
    case "version": return `Version ${a.version}`;
    case "build": return `Build ${a.build}`;
    case "country": return countryLabel(a.country);
    case "share": return a.share === "in" ? "In the share" : "Not in the share";
    case "source": return releaseLabel(a.source, environments);
    default: return "";
  }
}

/** "A and B", or "A, B +3". */
function brief(labels) {
  if (labels.length <= 2) return labels.join(" and ");
  return `${labels[0]}, ${labels[1]} +${labels.length - 2}`;
}

// ---------- the bar ----------

function checkRow(checked, label, onChange, { hint, disabled } = {}) {
  return h("label", { class: `menu-check${disabled ? " disabled" : ""}`, title: disabled ? "Keep at least one" : null },
    h("input", { type: "checkbox", checked, disabled, onchange: (e) => onChange(e.target.checked) }),
    h("span", { class: "menu-check-label" }, label, hint ? h("span", { class: "muted small block" }, hint) : null));
}

/**
 * The bar over the key list. ctx: { app, environments, keys, preview, onChange(refetch), onClose() }.
 * Each field opens a menu where you can pick more than one; the field shows what's picked.
 */
export function viewAsBar(ctx) {
  const p = ctx.preview;
  const { app, environments } = ctx;
  const fields = [];
  const foot = h("div", { class: "viewas-foot" });

  const changed = (refetch) => {
    remember(app.id, p);
    for (const field of fields) field.refresh();
    drawFoot();
    ctx.onChange(refetch);
  };

  const field = (caption, iconName, summary, build) => {
    const value = h("span", { class: "viewas-value" });
    const button = h("button", { type: "button", class: "viewas-field", "aria-haspopup": "dialog", "aria-expanded": "false",
      onclick: () => popover(button, build(), { onClose: () => button.refresh() }) },
      h("span", { class: "viewas-caption" }, icon(iconName, 12), caption), value);
    button.refresh = () => {
      const { text, multi } = summary();
      value.replaceChildren(h("span", { class: "viewas-text" }, text), icon("down", 12));
      button.classList.toggle("multi", multi);
      button.setAttribute("aria-label", `${caption}: ${text}`);
    };
    button.refresh();
    fields.push(button);
    return button;
  };

  const menu = (intro, ...content) => h("div", { class: "menu-list viewas-menu" },
    intro ? h("p", { class: "viewas-intro" }, intro) : null,
    ...content,
    h("div", { class: "menu-footer" }, h("span", { class: "muted small" }, "Pick more than one to compare."),
      h("button", { type: "button", class: "small", onclick: closePopover }, "Done")));

  /** Checkboxes for a short list. Keeps at least one picked. */
  const checks = (list, options, refetch) => {
    const box = h("div", { class: "menu-scroll" });
    const draw = () => box.replaceChildren(...options().map((o) => {
      const on = p[list].includes(o.value);
      return checkRow(on, o.label, (checked) => {
        p[list] = checked ? [...p[list], o.value] : p[list].filter((v) => v !== o.value);
        if (!p[list].length) p[list] = [o.value];
        draw();
        changed(refetch);
      }, { hint: o.hint, disabled: (on && p[list].length === 1) || o.disabled });
    }));
    draw();
    box.redraw = draw;
    return box;
  };

  /** Typed values (versions, builds): chips to remove, a box to add, and quick picks from the rules. */
  const typed = (list, { intro, placeholder, pattern, invalid, known, label }) => {
    const chips = h("div", { class: "viewas-chips" });
    const picks = h("div", { class: "quick-picks" });
    const error = h("p", { class: "error small", role: "alert", hidden: true });
    const input = h("input", { class: "short", placeholder, "aria-label": placeholder, inputmode: "decimal", autocomplete: "off",
      onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); add(input.value); } } });
    const set = (values) => { p[list] = values; draw(); changed(true); };
    const add = (raw) => {
      const value = String(raw).trim();
      if (!pattern.test(value)) { error.textContent = invalid; error.hidden = false; input.focus(); return; }
      error.hidden = true;
      input.value = "";
      if (!p[list].includes(value)) set([...p[list], value]);
      input.focus();
    };
    const draw = () => {
      const values = ordered[list](p[list]);
      chips.replaceChildren(...values.map((v) => h("span", { class: "filter-chip" }, label(v),
        values.length > 1 ? h("button", { type: "button", class: "chip-x", "aria-label": `Remove ${label(v)}`, onclick: () => set(p[list].filter((x) => x !== v)) }, icon("close", 11)) : null)));
      const suggestions = known.filter((v) => !p[list].includes(v));
      picks.hidden = !suggestions.length;
      picks.replaceChildren(h("span", { class: "muted small" }, "In your rules:"),
        ...suggestions.map((v) => h("button", { type: "button", class: "chip-button", onclick: () => add(v) }, icon("plus", 11), v)));
    };
    draw();
    return menu(intro, chips, h("div", { class: "inline" }, input, h("button", { type: "button", class: "small", onclick: () => add(input.value) }, icon("plus", 12), "Add")), error, picks);
  };

  const fromRules = (pick) => [...new Set(ctx.keys.flatMap((k) => k.overrides.flatMap(pick)).filter(Boolean).map(String))];

  const platform = field("Platform", "phone", () => {
    const names = ordered.platforms(p.platforms).map((v) => PLATFORM_NAMES[v]);
    return { text: names.length === 3 ? "All platforms" : brief(names), multi: names.length > 1 };
  }, () => menu("Which platform the app runs on.",
    checks("platforms", () => Object.entries(PLATFORM_NAMES).map(([value, label]) => ({ value, label })), true)));

  const version = field("App version", "layers", () => ({ text: brief(ordered.versions(p.versions)), multi: p.versions.length > 1 }),
    () => typed("versions", {
      intro: "The app's version, for rules like \"2.0 and later\".", placeholder: "2.1", pattern: VERSION,
      invalid: "Use numbers with dots, like 2.1 or 3.0.4.", label: (v) => `Version ${v}`,
      known: fromRules((r) => [r.minVersion, r.maxVersion]).filter((v) => VERSION.test(v)).sort(compareVersions),
    }));

  const build = field("Build", "hash", () => ({ text: brief(ordered.builds(p.builds)), multi: p.builds.length > 1 }),
    () => typed("builds", {
      intro: "The app's build number, for build rules.", placeholder: "120", pattern: BUILD,
      invalid: "Use a whole number, like 120.", label: (v) => `Build ${v}`,
      known: fromRules((r) => [r.minBuild, r.maxBuild]).filter((v) => BUILD.test(v)).sort((a, b) => Number(a) - Number(b)),
    }));

  const country = field("Country", "globe", () => ({ text: brief(ordered.countries(p.countries).map(countryLabel)), multi: p.countries.length > 1 }), () => {
    const inRules = fromRules((r) => r.countries ?? []).sort((a, b) => countryName(a).localeCompare(countryName(b)));
    const all = COUNTRY_CODES.filter((c) => !inRules.includes(c)).map((c) => ({ c, name: countryName(c) })).sort((a, b) => a.name.localeCompare(b.name));
    const picked = h("div", { class: "viewas-chips" });
    const list = h("div", { class: "menu-scroll tall" });
    const search = h("input", { type: "search", class: "menu-search", placeholder: "Find a country, like Germany or DE", "aria-label": "Find a country", autocomplete: "off" });
    let firstMatch = null;
    const toggle = (code, on) => {
      let next = on ? [...p.countries, code] : p.countries.filter((v) => v !== code);
      // "Other countries" is the starting point: picking a real country replaces it, unless you pick it again.
      if (on && code !== OTHER && p.countries.length === 1 && p.countries[0] === OTHER) next = [code];
      p.countries = next.length ? next : [OTHER];
      draw();
      changed(true);
    };
    const row = (code, hint) => checkRow(p.countries.includes(code), code === OTHER
      ? h("span", { class: "inline" }, icon("globe", 14), "Other countries")
      : h("span", { class: "country-option" }, h("span", { class: "flag-emoji" }, countryFlag(code)), countryName(code), h("span", { class: "muted small" }, code)),
    (on) => toggle(code, on), { hint });
    const draw = () => {
      const onlyOther = p.countries.length === 1 && p.countries[0] === OTHER;
      picked.replaceChildren(...(onlyOther ? [] : ordered.countries(p.countries)).map((code) => h("span", { class: "filter-chip" }, countryLabel(code),
        p.countries.length > 1 || code !== OTHER ? h("button", { type: "button", class: "chip-x", "aria-label": `Remove ${countryLabel(code)}`, onclick: () => toggle(code, false) }, icon("close", 11)) : null)));
      const text = search.value.trim().toLowerCase();
      const matches = (code) => !text || countryName(code).toLowerCase().includes(text) || code.toLowerCase() === text;
      const section = (title, rows) => (rows.length ? [h("div", { class: "menu-section-title" }, title), ...rows] : []);
      const ruleCodes = inRules.filter(matches);
      const otherCodes = all.filter(({ c }) => matches(c)).map(({ c }) => c);
      const showOther = !text || "other countries".includes(text);
      firstMatch = ruleCodes[0] ?? otherCodes[0] ?? (showOther ? OTHER : null);
      const nodes = [
        ...(showOther ? [row(OTHER, "Any country without a rule of its own")] : []),
        ...section("In your rules", ruleCodes.map((c) => row(c))),
        ...section(inRules.length ? "All countries" : "Countries", otherCodes.map((c) => row(c))),
      ];
      list.replaceChildren(...(nodes.length ? nodes : [h("p", { class: "muted small pad" }, "No country matches.")]));
    };
    search.addEventListener("input", draw);
    search.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || !firstMatch) return;
      e.preventDefault();
      toggle(firstMatch, !p.countries.includes(firstMatch));
      search.value = "";
      draw();
    });
    draw();
    return menu("Apps get their country from their internet address.", picked, search, list);
  });

  const share = field("Share of users", "pie", () => {
    const picked = ordered.shares(p.shares);
    return { text: picked.length === 2 ? "In and not in" : picked[0] === "in" ? "In the share" : "Not in the share", multi: picked.length > 1 };
  }, () => menu("For rules that go to a share of users, like the first 10%.", checks("shares", () => [
    { value: "out", label: "Not in the share", hint: "Gets what everyone else gets" },
    { value: "in", label: "In the share", hint: "Gets the value of every share-of-users rule" },
  ], true)));

  const source = field("Values", "rocket", () => ({ text: brief(ordered.sources(p.sources).map((s) => releaseLabel(s, environments))), multi: p.sources.length > 1 }),
    () => menu("Which values to look at.", checks("sources", () => [
      { value: "draft", label: "Your changes", hint: "What you have now, published or not" },
      ...["test", "live"].map((env) => {
        const release = environments[env]?.release;
        return { value: env, label: releaseLabel(env, environments), disabled: !release && !p.sources.includes(env),
          hint: release ? (env === "live" ? "What everyone gets now" : "What test builds get now") : `Nothing on ${env === "live" ? "Live" : "Test"} yet` };
      }),
    ], true)));

  const language = field("Language", "language", () => {
    const names = display(p, app).languages.map(languageName);
    return { text: names.length === app.languages.length && names.length > 2 ? `All ${names.length} languages` : brief(names), multi: names.length > 1 };
  }, () => {
    const search = app.languages.length > 6 ? h("input", { type: "search", class: "menu-search", placeholder: "Find a language", "aria-label": "Find a language" }) : null;
    const box = checks("languages", () => app.languages
      .filter((l) => !search?.value.trim() || `${languageName(l)} ${l}`.toLowerCase().includes(search.value.trim().toLowerCase()))
      .map((l) => ({ value: l, label: h("span", { class: "inline" }, h("span", { class: "lang-code" }, l), languageName(l), l === app.defaultLanguage ? h("span", { class: "pill" }, "main") : null) })), false);
    search?.addEventListener("input", () => box.redraw());
    return menu("Which languages texts are shown in.", search, box);
  });

  const appearance = field("Light or dark", "contrast", () => {
    const picked = display(p, app).appearances;
    return { text: picked.length === 2 ? "Light and dark" : picked[0] === "dark" ? "Dark" : "Light", multi: picked.length > 1 };
  }, () => menu("Which colors and images are shown.", checks("appearances", () => [
    { value: "light", label: "Light", hint: "Light mode" },
    { value: "dark", label: "Dark", hint: "Dark mode, where a key has a dark value" },
  ], false)));

  const segmented = (options, value, onPick) => h("div", { class: "segmented small", role: "radiogroup", "aria-label": "Show" }, options.map(([id, label]) =>
    h("button", { type: "button", role: "radio", class: id === value ? "on" : "", "aria-checked": String(id === value), onclick: () => onPick(id) }, label)));

  function drawFoot() {
    const total = audiences(p).length;
    const columns = Math.min(total, MAX_COLUMNS);
    if (p.show === "differ" && columns < 2) p.show = "all";
    const options = [["all", "All keys"], ["rules", "Changed by a rule"], ...(columns > 1 ? [["differ", "Only differences"]] : [])];
    foot.replaceChildren(...[
      h("span", { class: "muted small" }, "Show"),
      segmented(options, p.show, (id) => { p.show = id; remember(app.id, p); drawFoot(); ctx.onChange(false); }),
      h("span", { class: "viewas-count" }, columns > 1 ? icon("layers", 13) : icon("phone", 13), columns > 1 ? `${columns} apps side by side` : "One app"),
      total > MAX_COLUMNS ? h("span", { class: "viewas-warn" }, icon("warn", 13), `That's ${total} combinations, so the first ${MAX_COLUMNS} are shown. Pick fewer to see them all.`) : null,
    ].filter(Boolean));
  }
  drawFoot();

  return h("section", { class: "viewas", "aria-label": "View as app" },
    h("div", { class: "viewas-head" },
      h("span", { class: "viewas-title" }, icon("eye", 16), "View as app"),
      h("span", { class: "viewas-help" }, "The list shows what these apps get. Pick more than one of anything to see them side by side."),
      h("button", { type: "button", class: "icon-button", title: "Close", "aria-label": "Close View as app", onclick: ctx.onClose }, icon("close", 16))),
    h("div", { class: "viewas-fields" }, platform, version, build, country, share, source, language, appearance),
    foot);
}

// ---------- side by side ----------

/** Two or more apps: one row per key, one column per app. ctx: { keys, preview, app, environments, href(key), onOpen(key) } */
export function compareTable(ctx) {
  const p = ctx.preview;
  const shown = shownAudiences(p);
  const varying = DIMENSIONS.filter(([field]) => p[field].length > 1).map(([, dimension]) => dimension);
  const d = display(p, ctx.app);
  const head = h("div", { class: "cmp-row head", role: "row" },
    h("div", { class: "cmp-key", role: "columnheader" }, "Key"),
    shown.map((a) => h("div", { class: "cmp-head", role: "columnheader" },
      varying.map((dimension, i) => h("span", { class: i === 0 ? "cmp-part lead" : "cmp-part" }, partLabel(dimension, a, ctx.environments))))));
  const rows = ctx.keys.map((key) => {
    const values = shown.map((a) => resolved(p, a, key));
    const signatures = values.map((v) => signature(key, v, d));
    // The value most of them get is the "normal" one; the others are highlighted.
    const counts = new Map();
    for (const s of signatures) if (s !== "loading") counts.set(s, (counts.get(s) ?? 0) + 1);
    let common = signatures.find((s) => s !== "loading");
    for (const [s, n] of counts) if (n > (counts.get(common) ?? 0)) common = s;
    const differs = counts.size > 1;
    return h("div", { class: `cmp-row${differs ? " differs" : ""}`, role: "row" },
      h("a", { class: `cmp-key${key.deprecated ? " deprecated" : ""}`, role: "rowheader", href: ctx.href(key), onclick: ctx.onOpen(key) },
        h("span", { class: "cmp-key-name" }, typeIcon(key.type, 14), h("span", { class: "key-name" }, key.name)),
        key.description ? h("span", { class: "key-desc" }, key.description) : null),
      values.map((v, i) => h("div", { class: `cmp-cell${differs && signatures[i] !== common && signatures[i] !== "loading" ? " diff" : ""}`, role: "cell" },
        h("div", { class: "cmp-value" }, valueCell(key, v, d)))));
  });
  return h("div", { class: "cmp-wrap" }, h("div", { class: "cmp", role: "table", "aria-label": "Values for each app" }, head, rows));
}
