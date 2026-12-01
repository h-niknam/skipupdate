// The Translations page: how much is translated (per language and per tag), a spreadsheet-like grid to translate in
// place, and import/export in every common format.
import { api, get, patch } from "./api.js";
import { TAG_PALETTE, closePopover, dialog, h, icon, popover, pref, setPref, tagLabel, toast } from "./dom.js";
import { languageName, placeholdersIn } from "./editors.js";

// ---------- numbers ----------

const PLURAL_ORDER = ["zero", "one", "two", "few", "many", "other"];

function pluralForms(language) {
  try {
    const forms = new Intl.PluralRules(language).resolvedOptions().pluralCategories;
    return PLURAL_ORDER.filter((form) => forms.includes(form) || form === "other");
  } catch {
    return ["one", "other"];
  }
}

/** Is there a text in `language`? Plural texts need their "other" form. */
export function hasText(value, language) {
  const entry = value?.[language];
  if (typeof entry === "string") return entry !== "";
  return !!entry && typeof entry === "object" && typeof entry.other === "string" && entry.other !== "";
}

const flat = (entry) => (typeof entry === "string" ? entry : Object.values(entry ?? {}).join(" "));
const countWords = (text) => text.replace(/\{[^}]*\}/g, " ").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** Placeholders the translation lacks or adds, compared with the main language ({count} may be left out). */
export function placeholderProblem(key, language, defaultLanguage) {
  if (language === defaultLanguage || !hasText(key.value, language)) return null;
  const main = new Set(placeholdersIn(flat(key.value?.[defaultLanguage])));
  const here = new Set(placeholdersIn(flat(key.value?.[language])));
  const missing = [...main].filter((p) => !here.has(p) && !(key.plural && p === "count"));
  const extra = [...here].filter((p) => !main.has(p));
  if (!missing.length && !extra.length) return null;
  return [missing.length ? `missing ${missing.map((p) => `{${p}}`).join(", ")}` : null, extra.length ? `extra ${extra.map((p) => `{${p}}`).join(", ")}` : null].filter(Boolean).join("; ");
}

function stats(texts, languages, defaultLanguage) {
  return languages.map((language) => {
    const missing = texts.filter((k) => !hasText(k.value, language));
    const translated = texts.length - missing.length;
    return {
      language,
      main: language === defaultLanguage,
      total: texts.length,
      translated,
      missing,
      percent: texts.length ? Math.floor((translated / texts.length) * 100) : 100,
      words: missing.reduce((sum, k) => sum + countWords(flat(k.value?.[defaultLanguage])), 0),
      problems: texts.filter((k) => placeholderProblem(k, language, defaultLanguage)).length,
    };
  });
}

/** replaceChildren that skips null and false (the DOM would print them as text). */
const put = (el, ...children) => el.replaceChildren(...children.flat(Infinity).filter((child) => child != null && child !== false));

function bar(percent) {
  const fill = h("span", { class: "bar-fill" });
  fill.style.width = `${percent}%`;
  return h("span", { class: `bar${percent === 100 ? " done" : percent < 50 ? " low" : ""}`, role: "progressbar", "aria-valuenow": String(percent), "aria-valuemin": "0", "aria-valuemax": "100" }, fill);
}

// ---------- page ----------

/** ctx: { shell, app (detail.app), can(what), keys, reload() } */
export function translationsPage(ctx) {
  const app = ctx.app;
  const languages = [app.defaultLanguage, ...app.languages.filter((l) => l !== app.defaultLanguage)];
  const texts = ctx.keys.filter((k) => k.type === "text");
  const filters = { query: "", tags: [], missing: "", problems: false, columns: pref(`columns.${app.id}`, languages).filter((l) => languages.includes(l)) };
  if (!filters.columns.includes(app.defaultLanguage)) filters.columns.unshift(app.defaultLanguage);

  const summary = h("div", { class: "tr-summary" });
  const cards = h("div", { class: "tr-cards" });
  const byTag = h("div", { class: "tr-by-tag" });
  const chips = h("div", { class: "filter-chips" });
  const grid = h("div", { class: "tr-grid-wrap" });

  const drawStats = () => {
    const all = stats(texts, languages, app.defaultLanguage);
    const missingTotal = all.reduce((sum, s) => sum + s.missing.length, 0);
    const wordsTotal = all.reduce((sum, s) => sum + s.words, 0);
    summary.replaceChildren(...[
      h("span", {}, h("strong", {}, String(texts.length)), ` text${texts.length === 1 ? "" : "s"} in ${languages.length} language${languages.length === 1 ? "" : "s"}`),
      h("span", { class: "dot-sep" }), missingTotal ? h("span", {}, h("strong", {}, String(missingTotal)), ` missing translation${missingTotal === 1 ? "" : "s"}`) : h("span", { class: "ok-text" }, icon("check", 14), "Everything is translated"),
      wordsTotal ? [h("span", { class: "dot-sep" }), h("span", {}, h("strong", {}, String(wordsTotal)), ` word${wordsTotal === 1 ? "" : "s"} left`)] : null,
    ].flat().filter(Boolean));
    cards.replaceChildren(...all.map((s) => h("div", { class: `tr-card${s.percent === 100 ? " done" : ""}` },
      h("div", { class: "tr-card-head" }, h("span", { class: "lang-code" }, s.language), h("strong", {}, languageName(s.language)), s.main ? h("span", { class: "pill" }, "main") : null,
        h("span", { class: "tr-percent" }, `${s.percent}%`)),
      bar(s.percent),
      h("div", { class: "muted small" }, `${s.translated} of ${s.total} translated`, s.missing.length ? ` · ${s.missing.length} missing · ${s.words} word${s.words === 1 ? "" : "s"} left` : ""),
      s.problems ? h("div", { class: "tr-problem small" }, icon("warn", 12), `${s.problems} with placeholder problems`) : null,
      s.missing.length ? h("div", { class: "tr-card-actions" },
        h("button", { type: "button", class: "small", onclick: () => { filters.missing = s.language; filters.problems = false; drawAll(); } }, "Show missing"),
        h("button", { type: "button", class: "small subtle", onclick: () => exportDialog(ctx, { format: "xlsx", missing: s.language, languages: [app.defaultLanguage, s.language] }) }, icon("download", 13), "Send to a translator"))
        : s.main ? null : h("div", { class: "ok-text small" }, icon("check", 13), "Done"))));
    const tags = [...new Set(texts.flatMap((k) => k.tags))].sort();
    const groups = [...tags.map((tag) => [tag, texts.filter((k) => k.tags.includes(tag))]), ["", texts.filter((k) => !k.tags.length)]].filter(([, list]) => list.length);
    const others = languages.filter((l) => l !== app.defaultLanguage);
    byTag.replaceChildren(...(groups.length > 1 && others.length ? [
      h("h3", {}, "By tag"),
      h("div", { class: "tr-tag-table", role: "table" },
        h("div", { class: "tr-tag-row head", role: "row" }, h("span", {}, "Tag"), h("span", {}, "Texts"), others.map((l) => h("span", {}, languageName(l)))),
        groups.map(([tag, list]) => h("div", { class: "tr-tag-row", role: "row" },
          h("span", {}, tag ? tagLabel(tag, app.tagColors) : h("span", { class: "muted" }, "No tag")),
          h("span", { class: "muted" }, String(list.length)),
          others.map((l) => {
            const done = list.filter((k) => hasText(k.value, l)).length;
            const percent = Math.floor((done / list.length) * 100);
            return h("button", { type: "button", class: "tr-tag-cell", title: percent === 100 ? "All translated" : `Show the ${list.length - done} missing`, onclick: () => {
              filters.tags = tag ? [tag] : [];
              filters.missing = percent === 100 ? "" : l;
              drawAll();
              grid.scrollIntoView({ behavior: "smooth", block: "start" });
            } }, h("span", { class: "tr-tag-percent" }, `${percent}%`), bar(percent));
          })))),
    ] : []));
  };

  // ---------- toolbar ----------
  const search = h("input", { type: "search", class: "search", placeholder: "Search keys and texts", "aria-label": "Search texts", oninput: () => { filters.query = search.value; drawGrid(); } });
  const tagButton = h("button", { type: "button", class: "filter-button", onclick: () => {
    const all = [...new Set(texts.flatMap((k) => k.tags))].sort();
    const list = h("div", { class: "menu-scroll" });
    const find = h("input", { type: "search", class: "menu-search", placeholder: "Find a tag", "aria-label": "Find a tag" });
    const draw = () => list.replaceChildren(...(all.filter((t) => t.includes(find.value.trim().toLowerCase())).map((t) => h("label", { class: "menu-check" },
      h("input", { type: "checkbox", checked: filters.tags.includes(t), onchange: (e) => { filters.tags = e.target.checked ? [...filters.tags, t] : filters.tags.filter((x) => x !== t); drawAll(); } }),
      h("span", { class: "menu-check-label" }, tagLabel(t, app.tagColors)))) || [])
      .concat(all.length ? [] : [h("p", { class: "muted small pad" }, "No tags on texts yet.")]));
    find.addEventListener("input", draw);
    draw();
    popover(tagButton, h("div", { class: "menu-list" }, all.length > 6 ? find : null, list));
  } }, icon("tag", 14), "Tags", icon("down", 12));
  const show = h("div", { class: "segmented", role: "radiogroup", "aria-label": "Show" });
  const columnsButton = h("button", { type: "button", class: "filter-button", onclick: () => {
    popover(columnsButton, h("div", { class: "menu-list" }, h("div", { class: "menu-section-title" }, "Languages to show"),
      languages.map((l) => h("label", { class: "menu-check" },
        h("input", { type: "checkbox", checked: filters.columns.includes(l), disabled: l === app.defaultLanguage, onchange: (e) => {
          filters.columns = languages.filter((x) => (x === l ? e.target.checked : filters.columns.includes(x)));
          setPref(`columns.${app.id}`, filters.columns);
          drawGrid();
        } }),
        h("span", { class: "menu-check-label" }, languageName(l), l === app.defaultLanguage ? h("span", { class: "muted small" }, " · main") : null)))));
  } }, icon("globe", 14), "Languages", icon("down", 12));

  const drawToolbar = () => {
    show.replaceChildren(
      h("button", { type: "button", class: !filters.missing && !filters.problems ? "on" : "", onclick: () => { filters.missing = ""; filters.problems = false; drawAll(); } }, "All"),
      h("button", { type: "button", class: filters.missing ? "on" : "", onclick: (e) => {
        popover(e.currentTarget, h("div", { class: "menu-list" }, h("div", { class: "menu-section-title" }, "Missing in"),
          languages.filter((l) => l !== app.defaultLanguage).map((l) => h("button", { type: "button", class: "menu-item", onclick: () => { filters.missing = l; filters.problems = false; closePopover(); drawAll(); } }, languageName(l)))));
      } }, filters.missing ? `Missing in ${languageName(filters.missing)}` : "Missing…"),
      h("button", { type: "button", class: filters.problems ? "on" : "", onclick: () => { filters.problems = true; filters.missing = ""; drawAll(); } }, "Problems"));
    tagButton.classList.toggle("on", filters.tags.length > 0);
    const active = [];
    for (const t of filters.tags) active.push(h("span", { class: "filter-chip" }, tagLabel(t, app.tagColors), h("button", { type: "button", class: "chip-x", "aria-label": "Remove filter", onclick: () => { filters.tags = filters.tags.filter((x) => x !== t); drawAll(); } }, icon("close", 11))));
    if (filters.missing) active.push(h("span", { class: "filter-chip" }, `Missing in ${languageName(filters.missing)}`, h("button", { type: "button", class: "chip-x", "aria-label": "Remove filter", onclick: () => { filters.missing = ""; drawAll(); } }, icon("close", 11))));
    if (filters.problems) active.push(h("span", { class: "filter-chip" }, "Placeholder problems", h("button", { type: "button", class: "chip-x", "aria-label": "Remove filter", onclick: () => { filters.problems = false; drawAll(); } }, icon("close", 11))));
    chips.hidden = !active.length;
    chips.replaceChildren(...active, active.length ? h("button", { type: "button", class: "subtle small", onclick: () => { Object.assign(filters, { tags: [], missing: "", problems: false }); drawAll(); } }, "Clear all") : null);
  };

  // ---------- grid ----------
  const shown = () => {
    const words = filters.query.toLowerCase().split(/\s+/).filter(Boolean);
    return texts.filter((k) => {
      if (filters.tags.length && !filters.tags.some((t) => k.tags.includes(t))) return false;
      if (filters.missing && hasText(k.value, filters.missing)) return false;
      if (filters.problems && !languages.some((l) => placeholderProblem(k, l, app.defaultLanguage))) return false;
      if (!words.length) return true;
      const haystack = `${k.name} ${k.description} ${k.tags.join(" ")} ${JSON.stringify(k.value)}`.toLowerCase();
      return words.every((w) => haystack.includes(w));
    });
  };

  function cellView(key, language) {
    const entry = key.value?.[language];
    const problem = placeholderProblem(key, language, app.defaultLanguage);
    if (!hasText(key.value, language)) {
      return h("span", { class: "tr-missing" }, icon("plus", 12), language === app.defaultLanguage ? "Required" : "Missing");
    }
    const content = key.plural
      ? h("span", { class: "tr-forms" }, pluralForms(language).filter((f) => entry?.[f]).map((f) => h("span", { class: "tr-form" }, h("span", { class: "form-name" }, f), entry[f])))
      : h("span", { class: "tr-text" }, entry);
    return [content, problem ? h("span", { class: "tr-problem", title: `Placeholders: ${problem}` }, icon("warn", 12), problem) : null];
  }

  async function save(key, language, next) {
    const value = { ...key.value };
    const empty = typeof next === "string" ? next.trim() === "" : !next || Object.values(next).every((v) => !v);
    if (empty) delete value[language];
    else value[language] = next;
    if (language === app.defaultLanguage && empty) { toast(`The ${languageName(language)} text is required: other languages fall back to it.`, "error"); return false; }
    if (JSON.stringify(value) === JSON.stringify(key.value)) return true;
    try {
      await patch(`/api/apps/${app.id}/keys/${key.id}`, { value });
      key.value = value;
      drawStats();
      return true;
    } catch (e) {
      toast(e.message, "error");
      return false;
    }
  }

  function startEdit(cell, key, language) {
    if (cell.querySelector("textarea")) return;
    if (key.plural) return pluralEditor(cell, key, language);
    const before = typeof key.value?.[language] === "string" ? key.value[language] : "";
    const area = h("textarea", { class: "tr-input", rows: 1, value: before, "aria-label": `${key.name} in ${languageName(language)}`, placeholder: language === app.defaultLanguage ? "Required" : `Translate “${flat(key.value?.[app.defaultLanguage])}”` });
    const fit = () => { area.style.height = "auto"; area.style.height = `${Math.min(area.scrollHeight + 2, 240)}px`; };
    area.addEventListener("input", fit);
    let done = false;
    const finish = async (move) => {
      if (done) return;
      done = true;
      const ok = area.value === before || (await save(key, language, area.value));
      cell.classList.toggle("saved", ok && area.value !== before);
      redrawCell(cell, key, language);
      if (ok && move) focusCell(move(cell));
    };
    area.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); area.value = before; finish(null); }
      else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); finish(below); }
      else if (e.key === "Tab") { e.preventDefault(); finish(e.shiftKey ? left : right); }
    });
    area.addEventListener("blur", () => finish(null));
    cell.replaceChildren(area);
    fit();
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  }

  function pluralEditor(cell, key, language) {
    const forms = pluralForms(language);
    const entry = typeof key.value?.[language] === "object" ? key.value[language] : {};
    const fields = forms.map((form) => ({ form, input: h("textarea", { rows: 1, value: entry[form] ?? "", placeholder: form === "other" ? "Required" : "Optional", "aria-label": `${form} form` }) }));
    popover(cell, h("form", { class: "tr-plural", onsubmit: async (e) => {
      e.preventDefault();
      const next = Object.fromEntries(fields.map(({ form, input }) => [form, input.value]).filter(([, v]) => v !== ""));
      if (Object.keys(next).length && !next.other) { toast("Write the “other” form: it's used when no other form fits.", "error"); return; }
      if (await save(key, language, Object.keys(next).length ? next : null)) { closePopover(); redrawCell(cell, key, language); }
    } },
    h("div", { class: "tr-plural-head" }, h("strong", {}, key.name), h("span", { class: "muted small" }, ` · ${languageName(language)} plural forms`)),
    fields.map(({ form, input }) => h("label", { class: "form-row" }, h("span", { class: "form-name" }, form), input)),
    h("p", { class: "hint" }, "Use {count} for the number. Forms the language doesn't need aren't shown."),
    h("div", { class: "row-actions" }, h("button", { type: "button", class: "small", onclick: closePopover }, "Cancel"), h("button", { type: "submit", class: "small primary" }, "Save"))));
  }

  const redrawCell = (cell, key, language) => {
    cell.replaceChildren(...[cellView(key, language)].flat().filter(Boolean));
    cell.classList.toggle("missing", !hasText(key.value, language));
    const row = cell.closest(".tr-row");
    if (row && filters.missing && hasText(key.value, filters.missing)) row.classList.add("tr-done");
  };
  const cellsOf = () => [...grid.querySelectorAll(".tr-cell")];
  const below = (cell) => {
    const rows = [...grid.querySelectorAll(".tr-row")];
    const row = cell.closest(".tr-row");
    const index = [...row.querySelectorAll(".tr-cell")].indexOf(cell);
    return rows[rows.indexOf(row) + 1]?.querySelectorAll(".tr-cell")[index];
  };
  const right = (cell) => cellsOf()[cellsOf().indexOf(cell) + 1];
  const left = (cell) => cellsOf()[cellsOf().indexOf(cell) - 1];
  const focusCell = (cell) => cell?.click();

  function drawGrid() {
    const rows = shown();
    const columns = filters.columns;
    grid.replaceChildren(rows.length ? h("div", { class: "tr-grid", role: "table", "aria-label": "Translations" },
      h("div", { class: "tr-row head", role: "row" }, h("span", { class: "tr-key", role: "columnheader" }, `Key · ${rows.length} of ${texts.length}`),
        columns.map((l) => h("span", { class: "tr-head-cell", role: "columnheader" }, h("span", { class: "lang-code" }, l), languageName(l), l === app.defaultLanguage ? h("span", { class: "pill" }, "main") : null))),
      rows.map((key) => h("div", { class: "tr-row", role: "row" },
        h("span", { class: "tr-key", role: "rowheader" }, h("span", { class: "key-name" }, key.name), key.plural ? h("span", { class: "pill" }, "plural") : null,
          key.description ? h("span", { class: "key-desc" }, key.description) : null,
          key.tags.length ? h("span", { class: "tr-key-tags" }, key.tags.map((t) => tagLabel(t, app.tagColors))) : null),
        columns.map((l) => {
          // A focusable table cell (a <button> can't be one): click, Enter, Space or F2 starts editing.
          const cell = h("div", { class: `tr-cell${hasText(key.value, l) ? "" : " missing"}`, role: "cell", tabindex: "0", "aria-label": `${key.name}, ${languageName(l)}. Press Enter to edit.`,
            onclick: (e) => { if (e.target === e.currentTarget || !e.currentTarget.querySelector("textarea")) startEdit(e.currentTarget, key, l); },
            onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " " || e.key === "F2")) { e.preventDefault(); startEdit(e.currentTarget, key, l); } } });
          redrawCell(cell, key, l);
          return cell;
        }))))
      : h("div", { class: "empty small" }, h("p", { class: "muted" }, texts.length ? (filters.missing ? `Nothing is missing in ${languageName(filters.missing)}. Nice!` : "No texts match.") : "No texts yet. Add a key of type Text, or import a file.")));
  }

  const drawAll = () => { drawToolbar(); drawGrid(); };
  drawStats();
  drawAll();

  ctx.shell(h("div", { class: "page wide" },
    h("div", { class: "page-head" },
      h("div", {}, h("h1", {}, "Translations"), summary),
      h("div", { class: "inline" },
        h("button", { type: "button", onclick: () => importDialog(ctx) }, icon("upload", 14), "Import"),
        h("button", { type: "button", class: "primary", onclick: () => exportDialog(ctx, {}) }, icon("download", 14), "Export"))),
    cards,
    byTag,
    h("div", { class: "toolbar tr-toolbar" }, h("div", { class: "search-wrap" }, icon("search", 15), search), tagButton, show, columnsButton),
    chips,
    grid,
    h("p", { class: "hint" }, "Click a text to change it. Enter saves and goes down, Tab goes right, Esc cancels. Changes are saved right away; publish to send them to apps.")),
  { tab: "translations" });
}

// ---------- export ----------

export const FORMAT_INFO = [
  { id: "xlsx", label: "Excel", ext: ".xlsx", hint: "For translators and spreadsheets. All languages in one sheet.", multi: true },
  { id: "csv", label: "CSV", ext: ".csv", hint: "Like Excel, as plain text.", multi: true },
  { id: "json", label: "JSON", ext: ".json", hint: "All languages, or one.", multi: true },
  { id: "xcstrings", label: "iOS String Catalog", ext: ".xcstrings", hint: "Xcode 15 and later. All languages, with plurals.", multi: true, only: true },
  { id: "strings", label: "iOS .strings", ext: ".strings", hint: "One file per language; plurals go in .stringsdict." },
  { id: "stringsdict", label: "iOS .stringsdict", ext: ".stringsdict", hint: "The plural texts for .strings projects." },
  { id: "android", label: "Android", ext: "strings.xml", hint: "values/strings.xml, with plurals." },
  { id: "xliff", label: "XLIFF", ext: ".xliff", hint: "For translation tools and agencies." },
  { id: "arb", label: "Flutter ARB", ext: ".arb", hint: "For Flutter's gen-l10n." },
];

/** preset: { format, missing, languages } */
export function exportDialog(ctx, preset) {
  const app = ctx.app;
  const languages = [app.defaultLanguage, ...app.languages.filter((l) => l !== app.defaultLanguage)];
  const tags = [...new Set(ctx.keys.filter((k) => k.type === "text").flatMap((k) => k.tags))].sort();
  let format = preset.format ?? pref("exportFormat", "xlsx");
  let chosen = preset.languages ?? [...languages];
  let single = "";
  let onlyTags = [];
  let missing = preset.missing ?? "";
  return dialog("Export texts", (close) => {
    const formats = h("div", { class: "format-grid", role: "radiogroup", "aria-label": "Format" });
    const options = h("div", { class: "export-options" });
    const error = h("p", { class: "error", role: "alert" });
    const info = () => FORMAT_INFO.find((f) => f.id === format);
    const draw = () => {
      formats.replaceChildren(...FORMAT_INFO.map((f) => h("button", { type: "button", role: "radio", "aria-checked": String(f.id === format), class: `format-card${f.id === format ? " on" : ""}`, onclick: () => { format = f.id; draw(); } },
        h("span", { class: "format-ext" }, f.ext), h("strong", {}, f.label), h("span", { class: "muted small" }, f.hint))));
      const multi = info().multi;
      put(options, 
        multi
          ? h("div", { class: "field" }, h("span", {}, "Languages"), h("div", { class: "checks wrap" }, languages.map((l) => h("label", { class: "check" },
            h("input", { type: "checkbox", checked: chosen.includes(l), disabled: l === app.defaultLanguage && !!missing, onchange: (e) => { chosen = languages.filter((x) => (x === l ? e.target.checked : chosen.includes(x))); } }),
            languageName(l), l === app.defaultLanguage ? h("span", { class: "muted small" }, " (main)") : null))))
          : h("label", { class: "field" }, h("span", {}, "Language"),
            h("select", { onchange: (e) => { single = e.target.value; } },
              h("option", { value: "" }, "All languages, as a .zip in the right folders"),
              languages.map((l) => h("option", { value: l, selected: l === single }, languageName(l))))),
        h("label", { class: "field" }, h("span", {}, "Only texts missing in"),
          h("select", { onchange: (e) => { missing = e.target.value; draw(); } },
            h("option", { value: "" }, "Don't filter: all texts"),
            languages.filter((l) => l !== app.defaultLanguage).map((l) => h("option", { value: l, selected: l === missing }, languageName(l)))),
          h("span", { class: "hint" }, "Send a translator exactly what's left. The main language comes along as the source.")),
        tags.length ? h("div", { class: "field" }, h("span", {}, "Only these tags"), h("div", { class: "checks wrap" }, tags.map((t) => h("label", { class: "check" },
          h("input", { type: "checkbox", checked: onlyTags.includes(t), onchange: (e) => { onlyTags = e.target.checked ? [...onlyTags, t] : onlyTags.filter((x) => x !== t); } }), tagLabel(t, app.tagColors)))),
          h("span", { class: "hint" }, "None checked = every tag.")) : null);
    };
    draw();
    return h("form", { onsubmit: async (event) => {
      event.preventDefault();
      error.textContent = "";
      const query = new URLSearchParams({ format });
      if (info().multi) {
        const list = missing ? [...new Set([app.defaultLanguage, ...chosen])] : chosen;
        if (!list.length) { error.textContent = "Pick at least one language."; return; }
        if (format !== "xcstrings" && list.length === 1) query.set("language", list[0]);
        else query.set("languages", list.join(","));
      } else if (single) query.set("language", single);
      if (missing) query.set("missing", missing);
      if (onlyTags.length) query.set("tags", onlyTags.join(","));
      try {
        const response = await fetch(`/api/apps/${app.id}/export?${query}`, { credentials: "same-origin" });
        if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `The server answered ${response.status}.`);
        const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? `texts.${format}`;
        const url = URL.createObjectURL(await response.blob());
        h("a", { href: url, download: name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        setPref("exportFormat", format);
        close(true);
        toast(`Downloaded ${name}`);
      } catch (e) {
        error.textContent = e.message;
      }
    } },
    h("div", { class: "field" }, h("span", {}, "Format"), formats), options, error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => close(null) }, "Cancel"), h("button", { type: "submit", class: "primary" }, icon("download", 14), "Download")));
  }, { wide: true });
}

// ---------- import ----------

export function importDialog(ctx) {
  const app = ctx.app;
  const languages = [app.defaultLanguage, ...app.languages.filter((l) => l !== app.defaultLanguage)];
  let file = null;
  let bytes = null;
  let format = "";
  let language = "";
  return dialog("Import texts", (close) => {
    const body = h("div", { class: "import-body" });
    const picker = h("input", { type: "file", hidden: true, accept: ".xlsx,.csv,.json,.xcstrings,.strings,.stringsdict,.xml,.xliff,.xlf,.arb,.zip", onchange: () => pick(picker.files?.[0]) });
    const drop = h("button", { type: "button", class: "dropzone", onclick: () => picker.click() },
      icon("upload", 22), h("strong", {}, "Drop a file here, or click to choose one"),
      h("span", { class: "muted small" }, "Excel, CSV, JSON, iOS (.xcstrings, .strings, .stringsdict), Android strings.xml, XLIFF or Flutter ARB"));
    for (const name of ["dragenter", "dragover"]) drop.addEventListener(name, (e) => { e.preventDefault(); drop.classList.add("over"); });
    for (const name of ["dragleave", "drop"]) drop.addEventListener(name, () => drop.classList.remove("over"));
    drop.addEventListener("drop", (e) => { e.preventDefault(); pick(e.dataTransfer.files?.[0]); });

    async function pick(chosen) {
      if (!chosen) return;
      if (chosen.size > 5_000_000) return toast("The file is too big (5 MB at most).", "error");
      file = chosen;
      bytes = new Uint8Array(await chosen.arrayBuffer());
      format = "";
      language = "";
      preview();
    }

    async function run(dryRun) {
      const query = new URLSearchParams({ filename: file.name, ...(format ? { format } : {}), ...(language ? { language } : {}), ...(dryRun ? { dryRun: "1" } : {}) });
      return api("POST", `/api/apps/${app.id}/import?${query}`, bytes, { "Content-Type": "application/octet-stream" });
    }

    async function preview() {
      body.replaceChildren(h("div", { class: "loading small" }, h("span", { class: "spinner" })));
      let result;
      try {
        result = await run(true);
      } catch (e) {
        put(body, fileLine(), h("div", { class: "callout warn" }, icon("warn", 16), h("span", {}, e.message)), choosers(), actions(null));
        return;
      }
      format = result.format;
      language = result.language ?? "";
      const changes = result.changes ?? [];
      const counts = h("div", { class: "import-counts" },
        count(result.created, "new texts", "ok"), count(result.updated, "changed", "accent"), count(result.unchanged, "unchanged", ""), count(result.skipped.length, "skipped", result.skipped.length ? "warn" : ""));
      put(body, fileLine(), choosers(), counts,
        changes.length ? h("div", { class: "import-changes" }, changes.slice(0, 200).map((c) => h("div", { class: "import-change" },
          h("span", { class: "key-name" }, c.key), h("span", { class: `chip ${c.kind === "new" ? "added" : "changed"}` }, c.kind === "new" ? "new" : "changed"),
          h("div", { class: "import-langs" }, Object.entries(c.languages).map(([l, v]) => h("div", { class: "import-lang" },
            h("span", { class: "lang-code" }, l),
            v.before ? h("q", { class: "old" }, v.before) : null, v.before ? icon("arrow", 12) : null,
            h("q", {}, v.after))))))) : h("p", { class: "muted" }, "Nothing would change."),
        changes.length > 200 ? h("p", { class: "muted small" }, `and ${changes.length - 200} more`) : null,
        result.skipped.length ? h("details", { class: "import-skipped" }, h("summary", {}, `${result.skipped.length} skipped`), result.skipped.map((s) => h("div", { class: "small" }, h("span", { class: "mono" }, s.key), ` — ${s.reason}`))) : null,
        actions(result));
    }

    function count(n, label, tone) {
      return h("div", { class: `import-count ${tone}` }, h("strong", {}, String(n)), h("span", {}, label));
    }
    function fileLine() {
      return h("div", { class: "import-file" }, icon("upload", 15), h("strong", {}, file.name), h("span", { class: "muted small" }, `${Math.max(1, Math.round(file.size / 1024))} KB`),
        h("button", { type: "button", class: "small subtle", onclick: () => picker.click() }, "Choose another file"));
    }
    function choosers() {
      return h("div", { class: "inline wrap import-choosers" },
        h("label", { class: "inline-field" }, "Format",
          h("select", { onchange: (e) => { format = e.target.value; preview(); } },
            h("option", { value: "" }, "Detect"), FORMAT_INFO.map((f) => h("option", { value: f.id, selected: f.id === format }, f.label)))),
        h("label", { class: "inline-field" }, "Language",
          h("select", { onchange: (e) => { language = e.target.value; preview(); } },
            h("option", { value: "" }, "From the file"), languages.map((l) => h("option", { value: l, selected: l === language }, languageName(l))))));
    }
    function actions(result) {
      const apply = h("button", { type: "button", class: "primary", disabled: !result || !(result.created + result.updated), onclick: async () => {
        apply.disabled = true;
        try {
          const done = await run(false);
          close(true);
          toast(`Imported: ${done.created} new, ${done.updated} changed. Publish to send them to apps.`);
          ctx.reload();
        } catch (e) {
          toast(e.message, "error");
          apply.disabled = false;
        }
      } }, result ? `Import ${result.created + result.updated} change${result.created + result.updated === 1 ? "" : "s"}` : "Import");
      return h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => close(null) }, "Cancel"), apply);
    }

    body.append(drop);
    return h("div", {}, body, picker);
  }, { wide: true });
}
