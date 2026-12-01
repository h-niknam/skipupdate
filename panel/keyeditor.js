// One dialog to create and to edit a key. It can sit in the middle of the screen or on the right side
// (a button in its header switches; the choice is remembered).
import { del, get, patch, post } from "./api.js";
import { COUNTRY_CODES, TYPE_INFO, TYPE_ORDER, confirmDialog, copyText, countryFlag, countryName, dialog, h, icon, pref, setPref, toast, typeIcon } from "./dom.js";
import { placeholdersIn, previewValue, valueEditor } from "./editors.js";
import { PLATFORM_NAMES, mergedValue as merged, ruleChips, ruleEditor, ruleMatches, ruleText, sortRules, whoGets } from "./rules.js";
import { tagInput } from "./tags.js";

const OBJECTS = { text: "SUString", string: "SUConst", url: "SUURL", bool: "SUBool", int: "SUInt", float: "SUFloat", color: "SUColor", size: "SUSize", scale: "SUScale", enum: "SUEnum", image: "SUImage" };

export function codeUsage(key) {
  const object = OBJECTS[key.type];
  const texts = key.type === "text" ? Object.values(key.value ?? {}).map((v) => (typeof v === "string" ? v : Object.values(v).join(" "))).join(" ") : "";
  const params = key.type === "text" ? [...(key.plural ? ["count"] : []), ...placeholdersIn(texts).filter((n) => !(key.plural && n === "count"))] : [];
  if (params.length) return `${object}.${key.name}(${params.map((p) => (p === "count" ? "count: 3" : `${p}: "…"`)).join(", ")})`;
  return `${object}.${key.name}`;
}

function suggestName(text) {
  return text.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "K_$1").slice(0, 64);
}

function safeGet(editor) {
  try { return editor.get(); } catch { return null; }
}

/**
 * ctx: { app: { id, languages, defaultLanguage }, assets, keys, tagColors, developer, changed, onSaved(), onCreated(id) }
 * `focusRule`: a rule's id, to open the dialog with that rule open and in view (from the key list).
 * Resolves when the dialog closes.
 */
export function openKeyEditor(ctx, key = null, { focusRule = null } = {}) {
  const valueContext = (k, partial) => ({
    languages: ctx.app.languages, defaultLanguage: ctx.app.defaultLanguage, plural: k.plural, options: k.options,
    partial, assets: ctx.assets, appId: ctx.app.id, readOnly: false, uploadsOff: ctx.uploadsOff === true,
  });
  const tagContext = { appId: ctx.app.id, allTags: ctx.keys.flatMap((k) => k.tags), colors: ctx.tagColors, onColors: () => ctx.onTagColors?.() };
  let isDirty = () => false;
  const beforeClose = async () => !isDirty() || confirmDialog("Discard changes?", "You changed this key but didn't save.", "Discard", true);
  const closed = dialog(key ? key.name : "New key", (close) => (key ? editForm(close) : createForm(close)), {
    wide: true, switchable: true, beforeClose,
    icon: key ? typeIcon(key.type, 18, true) : h("span", { class: "type-icon big", dataset: { type: "new" } }, icon("plus", 18)),
  });
  if (key && focusRule) {
    requestAnimationFrame(() => {
      const card = document.getElementById(`rule-${focusRule}`);
      card?.scrollIntoView({ block: "center" });
      card?.classList.add("flash");
    });
  }
  return closed;

  // ---------- create ----------

  function createForm(close) {
    let type = TYPE_ORDER.includes(pref("lastType", "text")) ? pref("lastType", "text") : "text";
    let plural = false;
    let options = ["classic", "compact"];
    let editor;
    const name = h("input", { class: "mono", placeholder: "HOME_TITLE", "aria-label": "Key name", autocomplete: "off", spellcheck: "false", autofocus: true,
      oninput: () => { const at = name.selectionStart; name.value = name.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"); name.setSelectionRange(at, at); } });
    const description = h("input", { placeholder: "What it's for, so others know (optional)", "aria-label": "Description" });
    const tags = tagInput([], tagContext);
    const editorSlot = h("div");
    const extraSlot = h("div");
    const error = h("p", { class: "error", role: "alert" });
    const drawEditor = () => {
      editor = valueEditor(type, type === "enum" ? options[0] : undefined, valueContext({ plural, options, type }, false));
      editorSlot.replaceChildren(h("div", { class: "field" }, h("span", {}, "Value"), editor.el));
      const extras = [];
      if (type === "text") {
        extras.push(h("label", { class: "check" }, h("input", { type: "checkbox", checked: plural, onchange: (e) => { plural = e.target.checked; drawEditor(); } }),
          "Plural: different text for 1, 2, many…"));
      }
      if (type === "enum") {
        const input = h("input", { class: "mono", value: options.join(", "), "aria-label": "Options",
          onchange: () => { options = input.value.split(/[\s,]+/).map((o) => o.trim().toLowerCase()).filter(Boolean); drawEditor(); } });
        extras.push(h("label", { class: "field" }, h("span", {}, "Options"), input, h("span", { class: "hint" }, "Small letters, separated by commas. In code they become an enum.")));
      }
      extraSlot.replaceChildren(...extras);
    };
    const typeList = h("div", { class: "type-list", role: "radiogroup", "aria-label": "Type" });
    const drawTypes = () => typeList.replaceChildren(...TYPE_ORDER.map((t) => h("button", {
      type: "button", role: "radio", "aria-checked": String(t === type), class: `type-option${t === type ? " on" : ""}`,
      onclick: () => { type = t; drawTypes(); drawEditor(); },
    }, typeIcon(t, 15), h("span", { class: "type-option-text" }, h("strong", {}, TYPE_INFO[t].label), h("span", { class: "muted small" }, TYPE_INFO[t].hint)))));
    drawTypes();
    drawEditor();
    isDirty = () => name.value.trim() !== "" || description.value.trim() !== "";
    return h("form", { class: "key-editor create", onsubmit: async (event) => {
      event.preventDefault();
      error.textContent = "";
      try {
        const value = editor.get();
        const { id } = await post(`/api/apps/${ctx.app.id}/keys`, { name: name.value, type, plural, options: type === "enum" ? options : undefined, value, description: description.value, tags: tags.get() });
        setPref("lastType", type);
        isDirty = () => false;
        close(true);
        toast(`${suggestName(name.value)} added. Add rules if some people need another value, then publish.`);
        ctx.onCreated(id);
      } catch (e) {
        error.textContent = e.message;
      }
    } },
    h("div", { class: "key-editor-main" },
      h("label", { class: "field" }, h("span", {}, "Name"), name, h("span", { class: "hint" }, "Capital letters and _. Your code uses it, like SUString.HOME_TITLE.")),
      extraSlot, editorSlot,
      h("label", { class: "field" }, h("span", {}, "Description"), description),
      h("div", { class: "field" }, h("span", {}, "Tags"), tags.el)),
    h("aside", { class: "key-editor-aside" }, h("h3", {}, "Type"), typeList, h("p", { class: "hint" }, "We remember the type you used last.")),
    h("div", { class: "dialog-foot" }, error, h("button", { type: "button", onclick: () => close(null) }, "Cancel"), h("button", { class: "primary", type: "submit" }, "Add key")));
  }

  // ---------- edit ----------

  function editForm(close) {
    const developer = ctx.developer;
    const app = ctx.app;
    let defaultEditor = valueEditor(key.type, key.value, valueContext(key, false));
    const defaultSlot = h("div", {}, defaultEditor.el);
    const description = h("textarea", { rows: 2, value: key.description, placeholder: "What it's for", "aria-label": "Description" });
    const tags = tagInput(key.tags, tagContext);
    let apply = key.apply;
    let options = key.options ?? [];
    const error = h("p", { class: "error", role: "alert" });

    // Rules being edited. Saved ones keep their id; removed ones are deleted on Save.
    const rules = key.overrides.map((rule) => ({ rule, editor: null, removed: false, open: rule.id === focusRule }));
    const rulesList = h("div", { class: "rule-list" });
    const ruleKey = () => ({ ...key, options });

    const drawRules = () => {
      const shown = rules.filter((r) => !r.removed);
      rulesList.replaceChildren(...(shown.length ? shown.map((entry, i) => ruleCard(entry, i)) : [h("p", { class: "muted small" }, "No rules: everyone gets the value above.")]));
    };
    const ruleCard = (entry, index) => {
      const open = !entry.rule || entry.open;
      const body = h("div", { class: "rule-body", hidden: !open });
      if (open) {
        entry.editor ??= ruleEditor(ruleKey(), entry.rule, valueContext(ruleKey(), true));
        body.append(entry.editor.el);
        if (entry.error) body.append(h("p", { class: "error" }, entry.error));
      }
      const summary = entry.rule ? ruleChips(entry.rule) : [h("strong", {}, "New rule")];
      const head = h("div", { class: "rule-head" },
        h("button", { type: "button", class: "rule-toggle", "aria-expanded": String(open), onclick: () => { entry.open = !open; drawRules(); } },
          h("span", { class: "rule-number" }, String(index + 1)),
          h("span", { class: "rule-who-chips" }, summary),
          entry.rule ? h("span", { class: "rule-value" }, previewValue(key.type, entry.rule.value, { language: app.defaultLanguage, defaultLanguage: app.defaultLanguage, appearance: "light" })) : null,
          icon(open ? "down" : "right", 14)),
        h("button", { type: "button", class: "icon-button", title: "Remove this rule", "aria-label": "Remove this rule", onclick: () => {
          if (entry.rule) entry.removed = true; else rules.splice(rules.indexOf(entry), 1);
          drawRules();
        } }, icon("trash", 15)));
      return h("div", { class: `rule-card${entry.rule ? "" : " new"}`, id: entry.rule ? `rule-${entry.rule.id}` : null }, head, body);
    };
    drawRules();

    // Below the value and the rules, in plain sentences: who gets what (follows your edits as you type), and what
    // Test and Live have now.
    const show = (v) => previewValue(key.type, v, { language: app.defaultLanguage, defaultLanguage: app.defaultLanguage, appearance: "light" });
    const whoSection = h("section", { class: "summary", "aria-live": "polite" });
    const whereSection = h("section", { class: "summary" }, h("h3", {}, "On Test and Live"), h("div", { class: "loading small" }, h("span", { class: "spinner" })));
    const check = { platform: "ios", version: "1.0", build: "1", country: "", inRollout: false };
    let checkOpen = false;
    /** The rules as they are in the editor right now, in the order the server will check them. */
    const currentRules = () => sortRules(rules.filter((r) => !r.removed).map((r) => {
      const edited = r.editor ? safeGet(r.editor) : null;
      return { ...(r.rule ?? { id: "new", createdAt: Date.now() }), ...(edited ?? {}), value: edited?.value ?? r.rule?.value };
    }).filter((r) => r.value !== undefined));
    const editRule = (ruleId) => {
      const entry = rules.find((r) => r.rule?.id === ruleId);
      if (!entry) return;
      entry.open = true;
      drawRules();
      document.getElementById(`rule-${ruleId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    };
    const drawWho = () => {
      const list = currentRules();
      const everyoneValue = safeGet(defaultEditor) ?? key.value;
      const winner = list.findIndex((r) => ruleMatches(r, check));
      const sentences = h("ol", { class: "sentences" },
        list.map((rule, i) => h("li", { class: winner === i ? "hit" : "" },
          h("span", { class: "rule-number" }, String(i + 1)),
          h("span", { class: "sentence" }, `${whoGets(rule)} `, h("span", { class: "sentence-value" }, show(merged(key.type, everyoneValue, rule.value)))),
          rule.id && rule.id !== "new" ? h("button", { type: "button", class: "link-button", onclick: () => editRule(rule.id) }, "Edit") : null)),
        h("li", { class: `everyone${winner < 0 ? " hit" : ""}` },
          h("span", { class: "rule-number everyone" }, icon("users", 11)),
          h("span", { class: "sentence" }, list.length ? "Everyone else gets " : "Everyone gets ", h("span", { class: "sentence-value" }, show(everyoneValue)))));
      const children = [h("h3", {}, "Who gets what"), sentences];
      if (list.length) {
        const platform = h("select", { "aria-label": "Platform", onchange: () => { check.platform = platform.value; drawWho(); } },
          Object.entries(PLATFORM_NAMES).map(([id, name]) => h("option", { value: id, selected: id === check.platform }, name)));
        const version = h("input", { class: "short", value: check.version, "aria-label": "App version", placeholder: "1.0", onchange: () => { check.version = version.value.trim() || "0"; drawWho(); } });
        const build = h("input", { class: "short", value: check.build, "aria-label": "Build", placeholder: "1", onchange: () => { check.build = build.value.trim() || "0"; drawWho(); } });
        const country = h("select", { "aria-label": "Country", onchange: () => { check.country = country.value; drawWho(); } },
          h("option", { value: "" }, "Any country"),
          COUNTRY_CODES.map((c) => ({ c, name: countryName(c) })).sort((a, b) => a.name.localeCompare(b.name)).map(({ c, name }) => h("option", { value: c, selected: c === check.country }, `${countryFlag(c)} ${name}`)));
        const inside = h("label", { class: "check small" }, h("input", { type: "checkbox", checked: check.inRollout, onchange: (e) => { check.inRollout = e.target.checked; drawWho(); } }), "Inside the share of users");
        const phone = `An ${PLATFORM_NAMES[check.platform]} app with version ${check.version}${check.country ? ` in ${countryName(check.country)}` : ""}${list.some((r) => r.rollout != null) ? (check.inRollout ? ", inside the share of users," : ", outside the share of users,") : ""}`;
        const details = h("details", { class: "check-app", open: checkOpen, ontoggle: (e) => { checkOpen = e.currentTarget.open; } },
          h("summary", {}, icon("phone", 13), "Check a phone"),
          h("div", { class: "check-fields" },
            platform, h("label", { class: "inline-field" }, "Version", version), h("label", { class: "inline-field" }, "Build", build),
            list.some((r) => (r.countries ?? []).length) ? country : null,
            list.some((r) => r.rollout != null) ? inside : null),
          h("p", { class: "check-result", role: "status" }, icon("arrow", 13), `${phone} gets ${winner >= 0 ? `rule ${winner + 1}` : "the value for everyone else"}.`));
        children.push(details);
      }
      whoSection.replaceChildren(...children);
    };
    let whoTimer;
    const scheduleWho = () => { clearTimeout(whoTimer); whoTimer = setTimeout(drawWho, 120); };
    drawWho();
    loadEnvironments();

    async function loadEnvironments() {
      try {
        const envs = await get(`/api/apps/${app.id}/keys/${key.id}/environments`);
        const shape = (k) => JSON.stringify([k.value, k.overrides.map((o) => [o.platforms, o.minVersion, o.maxVersion, o.minBuild, o.maxBuild, o.countries ?? [], o.rollout ?? null, o.value]), k.deprecated, k.apply]);
        const line = (env) => {
          const info = envs[env];
          const name = env === "live" ? "Live" : "Test";
          const who = env === "live" ? "everyone's app" : "test builds";
          if (info.release == null) {
            return h("li", { class: "todo" }, icon("clock", 14), h("span", {}, `${name} has nothing published yet. Publish to ${name} to send it to ${who}.`));
          }
          const where = `${name} (release #${info.release})`;
          if (!info.key) return h("li", { class: "todo" }, icon("clock", 14), h("span", {}, `${where} doesn't have this key yet. Publish to ${name} to send it to ${who}.`));
          if (shape(info.key) === shape(key)) return h("li", { class: "ok" }, icon("check", 14), h("span", {}, `${where} has exactly this. ${env === "live" ? "Everyone's app gets it." : "Test builds get it."}`));
          const old = info.key;
          const parts = [];
          if (JSON.stringify(old.value) !== JSON.stringify(key.value)) parts.push(h("span", {}, old.overrides.length ? "everyone else gets " : "everyone gets ", h("span", { class: "sentence-value" }, show(old.value)), " there"));
          if (old.overrides.length !== key.overrides.length) parts.push(old.overrides.length ? `it has ${old.overrides.length} rule${old.overrides.length === 1 ? "" : "s"}, not ${key.overrides.length}` : "it has no rules yet");
          else if (shape({ ...old, value: null, deprecated: false, apply: "" }) !== shape({ ...key, value: null, deprecated: false, apply: "" })) parts.push("its rules are different");
          if (old.deprecated !== key.deprecated) parts.push(key.deprecated ? "it isn't deprecated there" : "it's deprecated there");
          if (old.apply !== key.apply) parts.push(old.apply === "next_launch" ? "apps switch on the next launch there" : "apps switch right away there");
          const joined = parts.flatMap((part, i) => (i === 0 ? [part] : [i === parts.length - 1 ? " and " : ", ", part]));
          return h("li", { class: "warn" }, icon("warn", 14), h("span", {}, `${where} still has an older version: `, ...joined, `. Publish to ${name} to update it.`));
        };
        whereSection.replaceChildren(h("h3", {}, "On Test and Live"), h("ul", { class: "env-sentences" }, line("test"), line("live")),
          h("p", { class: "hint" }, "Compared with what's saved here. Unsaved changes aren't on Test or Live yet."));
      } catch (e) {
        whereSection.replaceChildren(h("h3", {}, "On Test and Live"), h("p", { class: "error small" }, e.message));
      }
    }

    const optionsField = key.type === "enum" && developer ? (() => {
      const input = h("input", { class: "mono", value: options.join(", "), "aria-label": "Options", onchange: () => {
        options = input.value.split(/[\s,]+/).map((o) => o.trim().toLowerCase()).filter(Boolean);
        const current = safeGet(defaultEditor);
        defaultEditor = valueEditor(key.type, current, { ...valueContext(key, false), options });
        defaultSlot.replaceChildren(defaultEditor.el);
      } });
      return h("label", { class: "field" }, h("span", {}, "Options"), input,
        key.released ? h("span", { class: "hint" }, "Older app versions only know the options they were built with; others fall back to their built-in value.") : null);
    })() : null;

    const applyField = developer ? h("div", { class: "field" }, h("span", {}, "Apps use a new value"),
      h("div", { class: "segmented" }, [["instant", "Right away"], ["next_launch", "On the next launch"]].map(([value, label]) =>
        h("button", { type: "button", class: apply === value ? "on" : "", onclick: (e) => { apply = value; e.currentTarget.parentElement.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.currentTarget)); } }, label))),
      h("span", { class: "hint" }, "The next launch avoids changing a screen while someone looks at it.")) : null;

    const lifecycle = developer ? h("div", { class: "danger-zone" },
      key.released
        ? h("button", { type: "button", class: "small", onclick: async () => {
          try {
            await patch(`/api/apps/${app.id}/keys/${key.id}`, { deprecated: !key.deprecated });
            toast(key.deprecated ? "Restored." : "Deprecated. Apps still get it; code marks it as deprecated.");
            isDirty = () => false;
            close(true);
            ctx.onSaved();
          } catch (e) { toast(e.message, "error"); }
        } }, icon(key.deprecated ? "undo" : "warn", 13), key.deprecated ? "Restore" : "Deprecate")
        : h("button", { type: "button", class: "small danger subtle", onclick: async () => {
          if (!(await confirmDialog(`Delete ${key.name}?`, "It was never in a Live release, so no app depends on it.", "Delete", true))) return;
          try { await del(`/api/apps/${app.id}/keys/${key.id}`); toast("Deleted."); isDirty = () => false; close(true); ctx.onSaved(); } catch (e) { toast(e.message, "error"); }
        } }, icon("trash", 13), "Delete key"),
      h("span", { class: "hint" }, key.released ? "In a Live release: older app versions may use it, so its name and type are locked. It can be deprecated, not deleted." : "Never been Live, so it can still be deleted.")) : null;

    const state = () => JSON.stringify([safeGet(defaultEditor), description.value, tags.get(), apply, options,
      rules.map((r) => [r.rule?.id ?? "new", r.removed, r.editor ? safeGet(r.editor) : null])]);
    const atOpen = state();
    isDirty = () => state() !== atOpen;

    async function save() {
      error.textContent = "";
      for (const r of rules) r.error = null;
      let body;
      const plans = [];
      try {
        body = { value: defaultEditor.get(), description: description.value, tags: tags.get() };
        if (developer) {
          body.apply = apply;
          if (key.type === "enum") body.options = options;
        }
        for (const r of rules) {
          if (r.removed) { plans.push({ r, action: "delete" }); continue; }
          if (!r.editor) continue; // never opened, so unchanged
          let payload;
          try { payload = r.editor.get(); } catch (e) { r.error = e.message; r.open = true; throw new Error(`Rule ${rules.filter((x) => !x.removed).indexOf(r) + 1}: ${e.message}`); }
          if (r.rule && JSON.stringify(payload) === JSON.stringify({ platforms: r.rule.platforms, minVersion: r.rule.minVersion, maxVersion: r.rule.maxVersion, minBuild: r.rule.minBuild, maxBuild: r.rule.maxBuild, countries: r.rule.countries ?? [], rollout: r.rule.rollout ?? null, value: r.rule.value })) continue;
          plans.push({ r, action: r.rule ? "update" : "create", payload });
        }
      } catch (e) {
        error.textContent = e.message;
        drawRules();
        return;
      }
      try {
        await patch(`/api/apps/${app.id}/keys/${key.id}`, body);
        for (const plan of plans) {
          try {
            if (plan.action === "delete") await del(`/api/apps/${app.id}/overrides/${plan.r.rule.id}`);
            else if (plan.action === "update") await patch(`/api/apps/${app.id}/overrides/${plan.r.rule.id}`, plan.payload);
            else await post(`/api/apps/${app.id}/keys/${key.id}/overrides`, plan.payload);
          } catch (e) {
            plan.r.error = e.message;
            plan.r.open = true;
            throw e;
          }
        }
        toast("Saved. Publish to send it to apps.");
        isDirty = () => false;
        close(true);
        ctx.onSaved();
      } catch (e) {
        error.textContent = e.message;
        drawRules();
      }
    }

    const usage = codeUsage(key);
    const form = h("form", { class: "key-editor edit", onsubmit: (e) => { e.preventDefault(); save(); }, onkeydown: (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); save(); }
    }, oninput: scheduleWho, onclick: scheduleWho, onchange: scheduleWho },
    h("div", { class: "key-editor-main" },
      h("section", {},
        h("div", { class: "section-head" }, h("h3", {}, key.overrides.length || rules.length ? "Value for everyone else" : "Value")),
        defaultSlot),
      h("section", {},
        h("div", { class: "section-head" }, h("h3", {}, "Rules"),
          h("button", { type: "button", class: "small", onclick: () => { rules.unshift({ rule: null, editor: null, removed: false, open: true }); drawRules(); } }, icon("plus", 13), "Add a rule")),
        h("p", { class: "hint" }, "Give some people another value: by platform, app version, build, country, or a share of users. The most specific rule wins, so it's listed first."),
        rulesList),
      whoSection,
      whereSection),
    h("aside", { class: "key-editor-aside" },
      h("div", { class: "aside-block" }, h("h3", {}, "Type"),
        h("div", { class: "type-line" }, typeIcon(key.type, 14), h("strong", {}, TYPE_INFO[key.type].label), key.plural ? h("span", { class: "pill" }, "plural") : null,
          key.released ? h("span", { class: "pill", title: "In a Live release, so the type is locked" }, icon("lock", 11), "locked") : null)),
      h("div", { class: "aside-block" }, h("h3", {}, "In code"),
        h("button", { type: "button", class: "code-line mono", title: "Copy", onclick: () => copyText(usage) }, h("span", {}, usage), icon("copy", 13))),
      h("div", { class: "aside-block" }, h("h3", {}, "Tags"), tags.el),
      h("label", { class: "aside-block field" }, h("span", {}, "Description"), description),
      optionsField, applyField, lifecycle),
    h("div", { class: "dialog-foot" }, error, h("button", { type: "button", onclick: async () => { if (await beforeClose()) { isDirty = () => false; close(null); } } }, "Cancel"),
      h("button", { class: "primary", type: "submit" }, "Save")));
    return form;
  }
}

export { ruleText };
