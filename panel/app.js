// SkipUpdate panel. Plain modules, no build step. Routes live in the URL hash.
import { ApiError, del, get, patch, post, whenSignedOut } from "./api.js";
import {
  TYPE_INFO, ago, closeAllDialogs, closePopover, confirmDialog, copyText, dialog, h, icon,
  popover, pref, setPref, tagLabel, toast, typeIcon,
} from "./dom.js";
import { languageName, previewValue } from "./editors.js";
import { activeCount, applyFilters, emptyFilters, filterBar } from "./filters.js";
import { aiAccessPage } from "./ai.js";
import { docsPage } from "./docs.js";
import { guidePage } from "./guide.js";
import { openKeyEditor } from "./keyeditor.js";
import { publishDialog } from "./publish.js";
import { translationsPage } from "./translations.js";
import { mergedValue, ruleChips, rulePreview, whoGets } from "./rules.js";
import { MAX_COLUMNS, audiences, compareTable, display, loadPreview, newPreview, previewFilter, resolved, shownAudiences, valueCell, viewAsBar, viewValue } from "./viewas.js";

const root = document.getElementById("app");
const state = {
  user: null,
  app: null, // { app, environments, can, tagPalette }
  keys: [],
  changed: { test: [], live: [] },
  assets: [],
  filters: emptyFilters(),
  preview: null, // "View as app": the picks and the server's answers, see viewas.js
  // From /api/session: the workspace ({ kind: "main" }, or the demo's end date, limits and sample app) and, signed out
  // on the demo server, what sign-in needs to know. Loaded once, and again after signing in or out.
  workspace: null,
  demo: null,
  setupNeeded: false,
  sessionLoaded: false,
};

const isDemoWorkspace = () => state.workspace?.kind === "demo";

whenSignedOut(() => {
  state.user = null;
  state.workspace = null;
  state.sessionLoaded = false;
  if (!location.hash.startsWith("#/login")) location.hash = "#/login";
});

const go = (hash) => { if (location.hash !== hash) location.hash = hash; else route(); };
const errorText = (error) => (error instanceof ApiError || error instanceof Error ? error.message : String(error));
const can = (what) => state.app?.can?.[what] === true;

// ---------- shell ----------

function shell(content, { tab } = {}) {
  const app = state.app?.app;
  const changes = state.app ? Math.max(state.app.environments.test.changes, state.app.environments.live.changes) : 0;
  const tabs = app ? [["keys", "Keys", state.keys.length], ["translations", "Translations"], ["releases", "Releases"], ["settings", "Settings"]] : [];
  const header = h("header", { class: "topbar" },
    h("a", { class: "brand", href: "#/" }, h("span", { class: "logo" }, "SU"), h("span", { class: "brand-name" }, "SkipUpdate")),
    app ? h("nav", { class: "tabs", "aria-label": "App" },
      h("a", { class: "app-name", href: "#/", title: "All apps" }, icon("back", 14), app.name),
      tabs.map(([id, label, count]) => h("a", { href: `#/apps/${app.id}${id === "keys" ? "" : `/${id}`}`, class: tab === id ? "on" : "", "aria-current": tab === id ? "page" : null },
        label, count != null && tab === "keys" ? h("span", { class: "tab-count" }, String(count)) : null)))
      : h("span", { class: "tabs" }),
    h("div", { class: "topbar-actions" },
      h("a", { class: `guide-link${tab === "guide" ? " on" : ""}`, href: "#/guide", title: "How everything works, step by step" }, icon("book", 15), h("span", {}, "Guide")),
      h("a", { class: `guide-link${tab === "docs" ? " on" : ""}`, href: "#/docs", title: "The server API for your own backends" }, icon("code", 15), h("span", {}, "API")),
      themeButton(),
      // A fixed width (style.css), so the change count never moves the top bar.
      app ? h("button", { class: "cta publish-button", onclick: () => publishDialog({ app: state.app, onPublished: route }) },
        icon("rocket", 15), "Publish", changes ? h("span", { class: "badge" }, changes > 99 ? "99+" : String(changes)) : null) : null,
      userMenu()));
  root.replaceChildren(...[header, demoBanner(), h("main", { class: "main" }, content)].filter(Boolean));
  updateLivePreview();
}

/** On the demo server: when the demo ends, and the two ways to keep what you made. */
function demoBanner() {
  const workspace = state.workspace;
  if (workspace?.kind !== "demo") return null;
  const days = Math.max(0, Math.ceil((workspace.expiresAt - Date.now()) / 86_400_000));
  const date = new Date(workspace.expiresAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const when = days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
  return h("div", { class: "demo-banner", role: "note" },
    icon("clock", 14),
    h("span", { class: "demo-banner-text" }, h("strong", {}, "Demo"), ` · Everything here is deleted on ${date} (${when}), or sooner if the demo server gets full.`),
    h("span", { class: "demo-banner-actions" },
      state.user?.role === "admin" ? h("button", { type: "button", class: "small", onclick: exportEverything }, icon("download", 13), "Export everything") : null,
      h("a", { class: "button small primary", href: "/#host" }, "Host it yourself")));
}

/** Every app in your workspace as one file, to import on another SkipUpdate server (Apps → Import apps). */
async function exportEverything() {
  try {
    const response = await fetch("/api/workspace/export", { credentials: "same-origin" });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `The server answered ${response.status}.`);
    const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "skipupdate-export.json";
    const link = h("a", { href: URL.createObjectURL(await response.blob()), download: name });
    document.body.append(link);
    link.click();
    link.remove();
    toast("Exported. On your own server: Apps → Import apps, and pick this file.");
  } catch (error) {
    toast(errorText(error), "error");
  }
}

// ---------- live preview (demo) ----------
// The Shop sample app (sample-web, copied to /preview/ by the backend's copy-files script) in a phone frame, next
// to the demo's own Shop app. It shows what Test has, like a test build: publish to Test and it reloads. It lives
// outside the page, so page changes don't reload it (each load is a request, and the demo counts requests per key).

let livePreview = null;
// On by default where there's room for it next to the page; on small screens people open it from the key list.
const livePreviewWanted = () => pref("livePreview", window.innerWidth > 900);

function livePreviewOn() {
  return isDemoWorkspace() && !!state.app && state.app.app.id === state.workspace.sampleAppId && livePreviewWanted();
}

function updateLivePreview() {
  const on = livePreviewOn();
  document.body.classList.toggle("with-live-preview", on);
  if (!on) {
    if (livePreview) livePreview.el.hidden = true;
    return;
  }
  if (!livePreview) {
    const frame = h("iframe", { class: "phone-screen", title: "The Shop sample app, as a test build gets it" });
    const reload = () => { frame.src = livePreview.src; };
    const el = h("aside", { class: "live-preview", "aria-label": "Live preview" },
      h("div", { class: "live-preview-head" },
        h("div", {}, h("strong", {}, "Live preview"), h("span", { class: "muted small" }, "The Shop sample app with your Test values · iOS 1.0")),
        h("button", { type: "button", class: "icon-button", title: "Reload", "aria-label": "Reload the preview", onclick: reload }, icon("undo", 15)),
        h("button", { type: "button", class: "icon-button", title: "Hide the preview", "aria-label": "Hide the preview", onclick: () => { setPref("livePreview", false); route(); } }, icon("close", 15))),
      h("div", { class: "phone" }, frame),
      h("p", { class: "muted small live-preview-hint" }, "Change a value, then publish to Test: the app updates here."));
    document.body.append(el);
    livePreview = { el, frame, src: "", release: null, reload };
  }
  livePreview.el.hidden = false;
  const key = state.app.environments.test.key;
  const src = `/preview/?key=${encodeURIComponent(key)}&version=1.0&build=1`;
  const release = state.app.environments.test.release?.number ?? null;
  // New key (replaced in Settings) or a new release on Test (publish, rollback): load it again.
  if (livePreview.src !== src || livePreview.release !== release) {
    livePreview.src = src;
    livePreview.release = release;
    livePreview.frame.src = src;
  }
}

const THEMES = [["light", "Light", "sun"], ["dark", "Dark", "moon"], ["system", "System", "monitor"]];

/** Light, dark, or the same as the computer. theme.js applies it (and picks it before the page draws). */
function themeButton() {
  const current = () => window.SUTheme?.get() ?? "system";
  const iconOf = (id) => icon(THEMES.find(([theme]) => theme === id)?.[2] ?? "monitor", 17);
  const button = h("button", {
    type: "button", class: "icon-button theme-button", title: "Light or dark", "aria-label": "Light or dark", "aria-haspopup": "true", "aria-expanded": "false",
    onclick: () => {
      button.setAttribute("aria-expanded", "true");
      popover(button, h("div", { class: "theme-menu", role: "menu", "aria-label": "Colors" },
        THEMES.map(([id, label, iconName]) => h("button", {
          type: "button", role: "menuitemradio", "aria-checked": String(current() === id), class: current() === id ? "on" : "",
          onclick: () => { window.SUTheme?.set(id); button.replaceChildren(iconOf(id)); closePopover(); },
        }, icon(iconName, 16), h("span", {}, label), id === "system" ? h("span", { class: "muted small" }, "like your computer") : null,
          current() === id ? h("span", { class: "theme-check" }, icon("check", 15)) : null))), { align: "right" });
    },
  }, iconOf(current()));
  return button;
}

function userMenu() {
  if (!state.user) return null;
  const menu = h("div", { class: "menu", hidden: true },
    h("div", { class: "menu-head" }, h("strong", {}, state.user.name), h("span", { class: "muted small" }, `${state.user.email} · ${state.user.role}`)),
    state.user.role === "admin" && !isDemoWorkspace() ? h("a", { href: "#/people" }, "People") : null,
    state.user.role === "admin" ? h("button", { onclick: exportEverything }, "Export everything") : null,
    h("a", { href: "#/ai" }, "AI access"),
    h("a", { href: "#/guide" }, "Guide"),
    h("a", { href: "#/docs" }, "API docs"),
    h("button", { onclick: changePasswordDialog }, "Change password"),
    h("button", { onclick: async () => {
      await post("/api/logout");
      state.user = null;
      state.workspace = null;
      state.sessionLoaded = false;
      go("#/login");
    } }, "Sign out"));
  const button = h("button", { class: "avatar", "aria-label": "Account", "aria-haspopup": "true", onclick: (event) => { event.stopPropagation(); menu.hidden = !menu.hidden; } },
    state.user.name.trim()[0]?.toUpperCase() ?? "?");
  document.addEventListener("click", () => { menu.hidden = true; }, { once: true });
  return h("div", { class: "menu-wrap" }, button, menu);
}

function loading() {
  return h("div", { class: "loading" }, h("span", { class: "spinner", "aria-label": "Loading" }));
}

function problem(error, retry) {
  return h("div", { class: "empty" }, h("h2", {}, "Something went wrong"), h("p", { class: "muted" }, errorText(error)),
    retry ? h("button", { onclick: retry }, "Try again") : null);
}

// ---------- sign in ----------

function authPage(kind) {
  const isSetup = kind === "setup";
  const error = h("p", { class: "error", role: "alert" });
  const name = h("input", { autocomplete: "name", placeholder: "Your name", "aria-label": "Name" });
  const demo = !!state.demo && !isSetup;
  const email = demo
    ? h("input", { autocomplete: "username", autocapitalize: "none", spellcheck: "false", placeholder: "Username", "aria-label": "Username" })
    : h("input", { type: "email", autocomplete: "email", placeholder: "Email", "aria-label": "Email" });
  const password = h("input", { type: "password", autocomplete: isSetup ? "new-password" : "current-password", placeholder: isSetup ? "Password (10+ characters)" : "Password", "aria-label": "Password" });
  const button = h("button", { class: "primary wide", type: "submit" }, isSetup ? "Create admin account" : "Sign in");
  const form = h("form", { class: "auth-card", onsubmit: async (event) => {
    event.preventDefault();
    error.textContent = "";
    button.disabled = true;
    try {
      const body = { [demo ? "username" : "email"]: email.value, password: password.value, ...(isSetup ? { name: name.value } : {}) };
      state.user = (await post(isSetup ? "/api/setup" : "/api/login", body)).user;
      state.sessionLoaded = false; // load the workspace too
      go("#/");
    } catch (e) {
      error.textContent = errorText(e);
    } finally {
      button.disabled = false;
    }
  } },
  h("span", { class: "logo big" }, "SU"),
  h("h1", {}, isSetup ? "Welcome to SkipUpdate" : "Sign in"),
  h("p", { class: "muted" }, isSetup ? "Create the first account. It's the admin, who can add apps and people." : demo ? "Sign in to your demo." : "Change your apps without app updates."),
  isSetup ? name : null, email, password, error, button,
  demo ? h("p", { class: "muted small auth-foot" }, "New here? ", h("a", { href: "/#try" }, "Try the demo"), ". It takes a username and a password, nothing else.") : null);
  root.replaceChildren(h("div", { class: "auth" }, form));
  (isSetup ? name : email).focus();
}

// ---------- apps ----------

async function appsPage() {
  state.app = null;
  state.keys = [];
  shell(loading());
  try {
    const { apps } = await get("/api/apps");
    const add = state.user.role === "admin" ? h("button", { class: "primary", onclick: newAppDialog }, icon("plus", 14), "New app") : null;
    const importButton = state.user.role === "admin" ? importAppsButton() : null;
    const list = apps.length
      ? h("div", { class: "app-grid" }, apps.map((app) => h("a", { class: "app-card", href: `#/apps/${app.id}` },
        h("div", { class: "app-card-head" }, h("span", { class: "app-avatar" }, app.name.trim()[0]?.toUpperCase() ?? "?"), h("h3", {}, app.name)),
        h("p", { class: "muted small" }, `${app.keyCount} keys · ${app.languages.map((l) => l.toUpperCase()).join(" ")}`),
        h("div", { class: "env-line" },
          h("span", { class: "env-pill test" }, h("span", { class: "env-dot test" }), `Test ${app.testRelease ? `#${app.testRelease}` : "—"}`),
          h("span", { class: "env-pill live" }, h("span", { class: "env-dot live" }), `Live ${app.liveRelease ? `#${app.liveRelease}` : "—"}`)))))
      : h("div", { class: "empty" }, h("h2", {}, "No apps yet"),
        h("p", { class: "muted" }, state.user.role === "admin" ? "Add your first app. Each app gets its own keys, languages and releases." : "Ask an admin to add an app."),
        h("div", { class: "inline" }, add, importButton),
        h("a", { class: "button subtle", href: "#/guide" }, icon("book", 14), "Read the 2-minute guide"));
    shell(h("div", { class: "page" }, h("div", { class: "page-head" }, h("h1", {}, "Apps"), apps.length ? h("div", { class: "inline" }, importButton, add) : null), list));
  } catch (error) {
    shell(problem(error, appsPage));
  }
}

/** Apps from an "Export everything" file (the demo's, or another server's): they come in as new apps, unpublished. */
function importAppsButton() {
  const input = h("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      let data;
      try { data = JSON.parse(await file.text()); } catch { throw new Error("That file isn't a SkipUpdate export (Export everything makes one)."); }
      const { apps } = await post("/api/workspace/import", data);
      toast(`Imported ${apps.map((a) => `${a.name} (${a.keys} keys)`).join(", ")}. Publish when you're ready.`);
      appsPage();
    } catch (error) {
      toast(errorText(error), "error");
    }
  } });
  return h("span", { class: "inline" }, input,
    h("button", { type: "button", title: "Add apps from an Export everything file", onclick: () => input.click() }, icon("upload", 14), "Import apps"));
}

function newAppDialog() {
  return dialog("New app", (close) => {
    const name = h("input", { placeholder: "Shop", "aria-label": "App name" });
    const languages = h("input", { value: "en", placeholder: "en, de, fr", "aria-label": "Languages" });
    const main = h("input", { value: "en", class: "short", "aria-label": "Main language" });
    const error = h("p", { class: "error", role: "alert" });
    return h("form", { onsubmit: async (event) => {
      event.preventDefault();
      try {
        const list = languages.value.split(/[\s,]+/).filter(Boolean);
        const { id } = await post("/api/apps", { name: name.value, languages: list, defaultLanguage: main.value.trim() || list[0] });
        close(true);
        go(`#/apps/${id}`);
      } catch (e) {
        error.textContent = errorText(e);
      }
    } },
    h("label", { class: "field" }, h("span", {}, "Name"), name),
    h("label", { class: "field" }, h("span", {}, "Languages"), languages, h("span", { class: "hint" }, "Language codes, like en, de, fr or pt-BR. You can change them later.")),
    h("label", { class: "field" }, h("span", {}, "Main language"), main, h("span", { class: "hint" }, "Used when a text isn't translated.")),
    error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => close(null) }, "Cancel"), h("button", { class: "primary", type: "submit" }, "Create app")));
  });
}

// ---------- app data ----------

async function loadApp(appId, { keys = true } = {}) {
  const [detail, keyData, assets] = await Promise.all([
    get(`/api/apps/${appId}`),
    keys ? get(`/api/apps/${appId}/keys`) : null,
    keys ? get(`/api/apps/${appId}/assets`) : null,
  ]);
  if (state.app?.app.id !== appId) {
    state.filters = emptyFilters();
    state.preview = null;
    if (!keys) state.keys = [];
  }
  state.app = detail;
  if (keyData) {
    state.keys = keyData.keys;
    state.changed = keyData.changed;
  }
  if (assets) state.assets = assets.assets;
}

// ---------- keys ----------

async function keysPage(appId, keyId) {
  if (state.app?.app.id !== appId) shell(loading(), { tab: "keys" });
  try {
    await loadApp(appId);
  } catch (error) {
    return shell(problem(error, () => keysPage(appId, keyId)), { tab: "keys" });
  }
  if (state.preview) state.preview.results.clear(); // values may have changed
  renderKeys();
  if (state.preview) refreshPreview();
  if (keyId) {
    const key = state.keys.find((k) => k.id === keyId);
    if (!key) { toast("That key doesn't exist anymore.", "error"); history.replaceState(null, "", `#/apps/${appId}`); return; }
    openEditor(key);
  }
}

function editorContext() {
  const { app } = state.app;
  return {
    app, assets: state.assets, keys: state.keys, tagColors: app.tagColors, developer: can("manageKeys"), changed: state.changed,
    // The demo stores no new images: its image keys use the Shop sample's, and links go in URL keys.
    uploadsOff: isDemoWorkspace(),
    onTagColors: () => renderKeys.redraw?.(),
    onSaved: () => keysPage(app.id),
    onCreated: (id) => { history.replaceState(null, "", `#/apps/${app.id}/keys/${id}`); keysPage(app.id, id); },
  };
}

/** Opens the key dialog and keeps the address bar in step, so a key can be linked and reloaded. `ruleId` opens that rule. */
async function openEditor(key, ruleId = null) {
  const { app } = state.app;
  const listHash = `#/apps/${app.id}`;
  if (key && location.hash !== `${listHash}/keys/${key.id}`) history.pushState(null, "", `${listHash}/keys/${key.id}`);
  await openKeyEditor(editorContext(), key, { focusRule: ruleId });
  if (location.hash.startsWith(`${listHash}/keys/`)) history.replaceState(null, "", listHash);
}

function renderKeys() {
  const { app } = state.app;
  let view = pref("keysView", "rows");
  const list = h("div", { class: `key-list ${view}`, role: "list" });
  applyColumns(list);
  const filters = filterBar({
    filters: state.filters, keys: state.keys, app, tagColors: app.tagColors, changed: state.changed,
    onChange: () => drawList(),
  });
  const viewToggle = h("div", { class: "segmented icons", role: "radiogroup", "aria-label": "Show keys as" },
    [["rows", "rows", "Rows"], ["grid", "grid", "Grid"]].map(([id, iconName, label]) => h("button", {
      type: "button", role: "radio", class: view === id ? "on" : "", "aria-checked": String(view === id), title: label, "aria-label": label,
      onclick: (e) => {
        view = id;
        setPref("keysView", id);
        e.currentTarget.parentElement.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b === e.currentTarget); b.setAttribute("aria-checked", String(b === e.currentTarget)); });
        list.className = `key-list ${view}`;
        drawList();
      },
    }, icon(iconName, 15))));
  const previewButton = h("button", { type: "button", class: state.preview ? "on" : "", title: "See the values certain apps get, or compare a few side by side", "aria-pressed": String(!!state.preview), onclick: () => {
    state.preview = state.preview ? null : newPreview(app, state.app.environments);
    renderKeys();
    if (state.preview) refreshPreview();
  } }, icon("eye", 14), "View as app");
  const addButton = can("manageKeys") ? h("button", { type: "button", class: "primary", onclick: () => openEditor(null) }, icon("plus", 14), "New key") : null;
  // The demo's Shop app: show or hide the live preview of the sample app.
  const liveButton = isDemoWorkspace() && app.id === state.workspace.sampleAppId ? h("button", {
    type: "button", class: livePreviewWanted() ? "on" : "", "aria-pressed": String(livePreviewWanted()), title: "The Shop sample app next to the panel, with your Test values",
    onclick: () => { setPref("livePreview", !livePreviewWanted()); renderKeys(); },
  }, icon("phone", 14), "Live preview") : null;

  function drawList() {
    let rows = applyFilters(state.keys, state.filters, { changed: state.changed });
    if (state.preview) rows = previewFilter(rows, state.preview, app);
    filters.update(rows.length);
    const comparing = state.preview ? Math.min(audiences(state.preview).length, MAX_COLUMNS) > 1 : false;
    list.className = `key-list ${comparing ? "compare" : view}`;
    list.setAttribute("role", comparing ? "region" : "list");
    if (!state.keys.length) {
      list.replaceChildren(h("div", { class: "empty" }, h("h2", {}, "No keys yet"),
        h("p", { class: "muted" }, "Keys are the things your app reads: texts, colors, flags, sizes, images…"),
        addButton ? h("button", { class: "primary", onclick: () => openEditor(null) }, icon("plus", 14), "Add the first key") : h("p", { class: "muted" }, "Ask a developer to add keys.")));
      return;
    }
    if (!rows.length) {
      const filtered = activeCount(state.filters) || state.filters.query;
      list.replaceChildren(h("div", { class: "empty small" },
        h("p", { class: "muted" }, state.preview?.show === "differ" && !filtered ? "These apps get the same values for every key." : state.preview?.show === "rules" && !filtered ? "No rule changes a value for these apps." : "No keys match."),
        filtered ? h("button", { class: "small", onclick: () => { state.filters = emptyFilters(); renderKeys(); } }, "Clear the filters") : null));
      return;
    }
    if (comparing) {
      list.replaceChildren(compareTable({ keys: rows, preview: state.preview, app, environments: state.app.environments, href: (key) => `#/apps/${app.id}/keys/${key.id}`, onOpen: onKeyClick }));
      return;
    }
    list.replaceChildren(...(view === "grid" ? rows.map(keyCard) : [keyListHead(list), ...rows.map(keyRow)]));
  }

  const bar = state.preview ? viewAsBar({
    app, environments: state.app.environments, keys: state.keys, preview: state.preview,
    onChange: (refetch) => (refetch ? refreshPreview() : drawList()),
    onClose: () => { state.preview = null; renderKeys(); },
  }) : null;

  shell(h("div", { class: "page wide" },
    h("div", { class: "toolbar" }, filters.bar, h("div", { class: "toolbar-end" }, viewToggle, previewButton, liveButton, addButton)),
    filters.chipsRow,
    bar,
    list), { tab: "keys" });
  drawList();
  renderKeys.redraw = drawList;
}

/** A key's value in the list: as saved, or, in "View as app" with one app, what that app gets. */
function listValue(key) {
  const { app } = state.app;
  if (!state.preview) return previewValue(key.type, key.value, { language: app.defaultLanguage, defaultLanguage: app.defaultLanguage, appearance: "light" });
  const [audience] = shownAudiences(state.preview);
  return valueCell(key, resolved(state.preview, audience, key), display(state.preview, app));
}

function statusBits(key) {
  const unpublishedIn = ["test", "live"].filter((env) => state.changed[env].includes(key.name));
  return [
    key.deprecated ? h("span", { class: "pill warn" }, "deprecated") : null,
    key.aiChangedAt ? h("span", { class: "pill ai", title: "An AI tool added or changed this. It stays marked until someone saves the key or publishes." }, icon("sparkle", 11), "by AI") : null,
    unpublishedIn.length ? h("span", { class: "dot-unpublished", title: `Not published to ${unpublishedIn.map((e) => (e === "live" ? "Live" : "Test")).join(" or ")} yet` }) : null,
  ];
}

/** The Status column: what needs attention on a key, in words. */
function statusLabels(key) {
  const unpublishedIn = ["test", "live"].filter((env) => state.changed[env].includes(key.name));
  const [notPublished, why] = unpublishedIn.length === 2 ? ["Not published", "Changed since the last publish. Publish to send it to apps."]
    : unpublishedIn[0] === "live" ? ["Not on Live", "On Test, but not published to Live yet."]
    : unpublishedIn[0] === "test" ? ["Not on Test", "On Live, but not published to Test yet."] : [null, null];
  const label = (kind, mark, text, title) => h("span", { class: "status-label", dataset: { kind }, title }, mark, h("span", { class: "status-text" }, text));
  return [
    notPublished ? label("unpublished", h("span", { class: "dot-unpublished" }), notPublished, why) : null,
    key.aiChangedAt ? label("ai", icon("sparkle", 13), "By AI", "An AI tool added or changed this. It stays marked until someone saves the key or publishes.") : null,
    key.deprecated ? label("deprecated", icon("archive", 13), "Deprecated", "Kept for older app versions. New code shouldn't use it.") : null,
  ];
}

function onKeyClick(key) {
  return (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1) return; // let people open it in a new tab
    event.preventDefault();
    openEditor(key, event.target.closest?.("[data-rule]")?.dataset.rule ?? null);
  };
}

const RULES_SHOWN = 3; // a key with more than 4 rules shows 3 of them and "2 more rules"

/**
 * A key's rules as a small list under it: who gets it, and what they get, in the order the server checks them.
 * In "View as app" with one app, the rule that app gets is marked.
 */
function keyRules(key) {
  const rules = key.overrides;
  if (!rules.length) return null;
  const { app } = state.app;
  const one = state.preview ? shownAudiences(state.preview)[0] : null;
  const winner = one ? resolved(state.preview, one, key).winner : null;
  const d = one ? display(state.preview, app) : null;
  let shown = rules.length > RULES_SHOWN + 1 ? rules.slice(0, RULES_SHOWN) : rules;
  const won = winner ? rules.find((rule) => rule.id === winner) : null;
  if (won && !shown.includes(won)) shown = rules.filter((rule) => shown.includes(rule) || rule === won); // never hide the one the app gets
  if (rules.length - shown.length === 1) shown = rules;
  const more = rules.length - shown.length;
  return h("span", { class: "key-rules" },
    shown.map((rule) => {
      const hit = !!winner && winner === rule.id;
      return h("span", { class: `key-rule${hit ? " hit" : ""}`, dataset: { rule: rule.id }, title: hit ? "This app gets this rule" : `${whoGets(rule)} this` },
        h("span", { class: "key-rule-who" }, ruleChips(rule)),
        h("span", { class: "key-rule-value" }, d ? viewValue(key.type, mergedValue(key.type, key.value, rule.value), d) : rulePreview(key, rule, app)));
    }),
    more ? h("span", { class: "key-rule more" }, h("span", { class: "key-rule-who" }, `${more} more rule${more === 1 ? "" : "s"}`)) : null);
}

/** Column titles over the rows. It stays in view while the list scrolls. */
// ---------- column widths ----------
// Key, Tags and Status have widths people can drag in the header (remembered); Value takes the rest.

const COLUMN_DEFAULTS = { key: 320, tags: 150, status: 116 };
const COLUMN_LIMITS = { key: [140, 680], tags: [60, 440], status: [76, 280] };
const COLUMN_NAMES = { key: "Key", tags: "Tags", status: "Status" };
const VALUE_ROOM = 160; // the Value column never gets narrower than this while dragging

function savedColumns() {
  const saved = pref("keyColumns", null) ?? {};
  return Object.fromEntries(Object.entries(COLUMN_DEFAULTS).map(([name, fallback]) => {
    const [low, high] = COLUMN_LIMITS[name];
    const width = Number(saved[name]);
    return [name, Number.isFinite(width) ? Math.min(high, Math.max(low, width)) : fallback];
  }));
}
let columns = savedColumns();

function applyColumns(list) {
  for (const [name, width] of Object.entries(columns)) list.style.setProperty(`--col-${name}`, `${Math.round(width)}px`);
}

/** A handle on a column's edge in the header: drag it, use the arrow keys, or double-click to go back to the default. */
function resizeHandle(list, name, edge) {
  const sign = edge === "right" ? 1 : -1; // the Key column grows to the right; Tags and Status grow to the left
  const handle = h("span", {
    class: `col-resize ${edge}`, role: "separator", tabindex: "0", "aria-orientation": "vertical",
    "aria-label": `Width of the ${COLUMN_NAMES[name]} column`, title: "Drag to change the width. Double-click to reset.",
  });
  const setWidth = (width) => {
    const [low, high] = COLUMN_LIMITS[name];
    // Leave the Value column some room: the row's width minus the icon, the gaps, padding and the other columns.
    const tagsShown = list.querySelector(".key-head-tags")?.offsetParent != null;
    const others = Object.entries(columns).filter(([n]) => n !== name && (n !== "tags" || tagsShown)).reduce((sum, [, w]) => sum + w, 0);
    const room = list.clientWidth - 36 - 30 - (tagsShown ? 64 : 48) - others - VALUE_ROOM;
    columns = { ...columns, [name]: Math.round(Math.max(low, Math.min(high, room, width))) };
    applyColumns(list);
    handle.setAttribute("aria-valuenow", String(columns[name]));
  };
  const save = () => setPref("keyColumns", columns);
  handle.setAttribute("aria-valuenow", String(columns[name]));
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const start = columns[name];
    list.classList.add("resizing");
    handle.classList.add("active");
    const move = (e) => setWidth(start + sign * (e.clientX - startX));
    const end = () => {
      handle.removeEventListener("pointermove", move);
      list.classList.remove("resizing");
      handle.classList.remove("active");
      save();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end, { once: true });
    handle.addEventListener("pointercancel", end, { once: true });
  });
  handle.addEventListener("dblclick", () => { setWidth(COLUMN_DEFAULTS[name]); save(); });
  handle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    setWidth(columns[name] + (event.key === "ArrowRight" ? 1 : -1) * sign * (event.shiftKey ? 48 : 16));
    save();
  });
  return handle;
}

/** Column titles over the rows. It stays in view while the list scrolls; the edges between titles resize columns. */
function keyListHead(list) {
  return h("div", { class: "key-head" },
    h("span", { class: "key-head-key" }, "Key", resizeHandle(list, "key", "right")),
    h("span", {}, state.preview ? "What this app gets" : "Value"),
    h("span", { class: "key-head-tags" }, "Tags", resizeHandle(list, "tags", "left")),
    h("span", {}, "Status", resizeHandle(list, "status", "left")));
}

function keyRow(key) {
  return h("a", { class: `key-row${key.deprecated ? " deprecated" : ""}`, role: "listitem", href: `#/apps/${state.app.app.id}/keys/${key.id}`, onclick: onKeyClick(key) },
    typeIcon(key.type, 16),
    h("span", { class: "key-main" },
      h("span", { class: "key-name mono" }, key.name),
      key.description ? h("span", { class: "key-desc muted" }, key.description) : null),
    h("span", { class: "key-value" }, listValue(key)),
    h("span", { class: "key-tags" }, key.tags.map((t) => tagLabel(t, state.app.app.tagColors))),
    h("span", { class: "key-status" }, statusLabels(key)),
    keyRules(key));
}

function keyCard(key) {
  return h("a", { class: `key-card${key.deprecated ? " deprecated" : ""}`, role: "listitem", href: `#/apps/${state.app.app.id}/keys/${key.id}`, onclick: onKeyClick(key), dataset: { type: key.type } },
    h("div", { class: "key-card-head" }, typeIcon(key.type, 15), h("span", { class: "key-name mono" }, key.name), h("span", { class: "key-meta" }, statusBits(key))),
    key.description ? h("div", { class: "key-desc muted" }, key.description) : null,
    h("div", { class: "key-card-value" }, listValue(key)),
    keyRules(key),
    h("div", { class: "key-card-foot" }, key.tags.map((t) => tagLabel(t, state.app.app.tagColors)), h("span", { class: "muted small type-name" }, TYPE_INFO[key.type].label)));
}

/** Gets what the picked apps receive, then redraws the list. Answers are kept until the values change. */
async function refreshPreview() {
  const preview = state.preview;
  if (!preview || !state.app) return;
  try {
    await loadPreview(state.app.app.id, preview);
  } catch (error) {
    toast(errorText(error), "error");
  }
  if (state.preview === preview) renderKeys.redraw?.();
}

// ---------- translations ----------

async function translationsTab(appId) {
  if (state.app?.app.id !== appId) shell(loading(), { tab: "translations" });
  try {
    await loadApp(appId);
  } catch (error) {
    return shell(problem(error, () => translationsTab(appId)), { tab: "translations" });
  }
  translationsPage({ shell, app: state.app.app, keys: state.keys, can, reload: () => translationsTab(appId) });
}

// ---------- releases ----------

async function releasesPage(appId) {
  shell(loading(), { tab: "releases" });
  try {
    await loadApp(appId, { keys: false });
    const [{ releases }, { activity }] = await Promise.all([get(`/api/apps/${appId}/releases`), get(`/api/apps/${appId}/activity`)]);
    const envCard = (env, title, who) => {
      const info = state.app.environments[env];
      return h("div", { class: "card env-card", dataset: { env } },
        h("div", { class: "env-card-head" }, h("span", { class: `env-dot ${env}` }), h("h3", {}, title), h("span", { class: "muted small" }, who),
          info.changes ? h("span", { class: "badge" }, `${info.changes} unpublished`) : null),
        info.release
          ? h("p", {}, h("strong", { class: "big-number" }, `#${info.release.number}`), h("span", { class: "muted small" }, ` by ${info.release.publishedBy ?? "?"}, ${ago(info.release.publishedAt)}`))
          : h("p", { class: "muted" }, "Nothing published yet."));
    };
    const switchTo = async (release, env) => {
      const name = env === "live" ? "Live" : "Test";
      if (!(await confirmDialog(`Use release ${release.number} on ${name}?`, env === "live" ? `Everyone's app gets the values of release ${release.number} on its next check.` : `Test builds get the values of release ${release.number}.`, `Use on ${name}`))) return;
      try {
        await post(`/api/apps/${appId}/environments/${env}`, { releaseId: release.id });
        toast(`${name} now uses release ${release.number}.`);
        releasesPage(appId);
      } catch (e) { toast(errorText(e), "error"); }
    };
    const table = releases.length ? h("div", { class: "card table striped" }, releases.map((r) => h("div", { class: "release-row" },
      h("strong", { class: "mono release-number" }, `#${r.number}`),
      h("span", { class: "release-note" }, r.note || h("span", { class: "muted" }, "No note"), h("span", { class: "muted small" }, ` · ${r.keyCount} keys · ${r.createdBy}, ${ago(r.createdAt)}`)),
      h("span", { class: "release-envs" }, r.environments.map((e) => h("span", { class: `pill ${e}` }, e === "live" ? "Live" : "Test"))),
      h("span", { class: "release-actions" },
        r.environments.includes("test") ? null : h("button", { class: "small", onclick: () => switchTo(r, "test") }, "Use on Test"),
        r.environments.includes("live") ? null : h("button", { class: "small", onclick: () => switchTo(r, "live") }, icon("undo", 12), "Use on Live")))))
      : h("div", { class: "empty small" }, h("p", { class: "muted" }, "No releases yet. Publish to create the first one."));
    const feed = h("div", { class: "card feed" }, activity.length ? activity.map((a) => h("div", { class: "feed-row" },
      h("span", {}, h("strong", {}, a.user_name), a.via ? h("span", { class: "pill ai", title: "Done by an AI tool with this person's AI key" }, icon("sparkle", 10), `by AI · ${a.via}`) : null,
        ` ${a.action} `, a.subject ? h("span", { class: "mono" }, a.subject) : null),
      h("span", { class: "muted small" }, ago(a.at)))) : h("p", { class: "muted" }, "Nothing yet."));
    shell(h("div", { class: "page" },
      h("div", { class: "env-cards" }, envCard("test", "Test", "Your test builds"), envCard("live", "Live", "Everyone")),
      h("div", { class: "two-columns" },
        h("div", {}, h("h2", { class: "section-title" }, "Releases"), h("p", { class: "muted small" }, "Releases never change. To undo, use an older one on Live."), table),
        h("div", {}, h("h2", { class: "section-title" }, "Activity"), feed))), { tab: "releases" });
  } catch (error) {
    shell(problem(error, () => releasesPage(appId)), { tab: "releases" });
  }
}

// ---------- settings ----------

function snippet(title, code) {
  return h("div", { class: "snippet" }, h("div", { class: "snippet-head" }, h("span", {}, title), h("button", { class: "icon-button", "aria-label": `Copy ${title}`, onclick: () => copyText(code) }, icon("copy", 14))), h("pre", {}, code));
}

async function settingsPage(appId) {
  shell(loading(), { tab: "settings" });
  try {
    await loadApp(appId, { keys: false });
  } catch (error) {
    return shell(problem(error, () => settingsPage(appId)), { tab: "settings" });
  }
  const { app, environments } = state.app;
  const editable = can("editSettings");
  const name = h("input", { value: app.name, disabled: !editable, "aria-label": "App name" });
  let languages = [...app.languages];
  let main = app.defaultLanguage;
  const chips = h("div", { class: "chips" });
  const mainSelect = h("select", { disabled: !editable, "aria-label": "Main language", onchange: () => { main = mainSelect.value; } });
  const drawLanguages = () => {
    chips.replaceChildren(...languages.map((l) => h("span", { class: "chip big" }, `${l} · ${languageName(l)}`,
      editable && l !== main ? h("button", { class: "chip-x", "aria-label": `Remove ${languageName(l)}`, onclick: () => { languages = languages.filter((x) => x !== l); drawLanguages(); } }, icon("close", 12)) : null)));
    mainSelect.replaceChildren(...languages.map((l) => h("option", { value: l, selected: l === main }, languageName(l))));
  };
  const newLanguage = h("input", { class: "short", placeholder: "fr", "aria-label": "Add a language code", onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); addLanguage(); } } });
  const addLanguage = () => {
    const code = newLanguage.value.trim();
    if (code && !languages.includes(code)) languages.push(code);
    newLanguage.value = "";
    drawLanguages();
  };
  drawLanguages();
  const saveApp = async () => {
    const removed = app.languages.filter((l) => !languages.includes(l));
    if (removed.length && !(await confirmDialog("Remove languages?", `The ${removed.map(languageName).join(", ")} texts will be deleted from every key.`, "Remove", true))) return;
    try {
      await patch(`/api/apps/${appId}`, { name: name.value, languages, defaultLanguage: main });
      toast("Saved. Publish to send language changes to apps.");
      settingsPage(appId);
    } catch (e) { toast(errorText(e), "error"); }
  };

  const keyCard = (env, title) => {
    const info = environments[env];
    return h("div", { class: "client-key" },
      h("div", { class: "client-key-head" }, h("span", { class: `env-dot ${env}` }), h("strong", {}, title)),
      h("div", { class: "copy-field" }, h("code", {}, info.key), h("button", { class: "icon-button", "aria-label": `Copy the ${title} key`, onclick: () => copyText(info.key) }, icon("copy", 14))),
      can("manageTokens") ? h("button", { class: "small subtle", onclick: async () => {
        if (!(await confirmDialog(`Replace the ${title} key?`, "Apps built with the old key stop getting updates. Do this only if the key leaked.", "Replace key", true))) return;
        try { await post(`/api/apps/${appId}/environments/${env}/token`); toast("Key replaced."); settingsPage(appId); } catch (e) { toast(errorText(e), "error"); }
      } }, "Replace key") : null);
  };
  const testKey = environments.test.key;
  const cli = "npx skipupdate pull";
  shell(h("div", { class: "page narrow" },
    h("section", { class: "card" }, h("h2", {}, "App"),
      h("label", { class: "field" }, h("span", {}, "Name"), name),
      h("div", { class: "field" }, h("span", {}, "Languages"), chips, editable ? h("div", { class: "inline" }, newLanguage, h("button", { onclick: addLanguage }, "Add")) : null),
      h("label", { class: "field" }, h("span", {}, "Main language"), mainSelect, h("span", { class: "hint" }, "Used when a text isn't translated.")),
      editable ? h("div", { class: "row-actions" }, h("button", { class: "primary", onclick: saveApp }, "Save")) : null),
    h("section", { class: "card" }, h("h2", {}, "Keys for your apps"),
      h("p", { class: "muted" }, "Use the Test key in debug builds and the Live key in release builds."),
      keyCard("test", "Test"), keyCard("live", "Live")),
    apiKeysCard(appId),
    aiCard(),
    h("section", { class: "card" }, h("h2", {}, "Use it in code"),
      h("p", { class: "muted" }, "Generate typed constants and the built-in defaults with the CLI, then start the SDK once. Step by step, with this app's keys in the code: ",
        h("a", { class: "text-link", href: "#/guide/connect", onclick: () => setPref("guideApp", appId) }, "Connect your app"), "."),
      snippet("iOS", `${cli} --key "${testKey}" --platform ios --version 1.0 \\\n  --swift SU.swift --defaults su-defaults.json --assets su-assets\n\n// At app launch (import SkipUpdate)\nSU.shared.start("${testKey}")\n\ntitle.text = SUString.HOME_TITLE`),
      snippet("Android", `${cli} --key "${testKey}" --platform android --version 1.0 \\\n  --kotlin app/src/main/java/SU.kt --package com.example.app \\\n  --defaults app/src/main/assets/su-defaults.json --assets app/src/main/assets/su-assets\n\n// In Application.onCreate (import com.skipupdate.SU)\nSU.start(this, "${testKey}")\n\ntitle.text = SUString.HOME_TITLE`),
      snippet("Web", `${cli} --key "${testKey}" --platform web --ts src/su.ts\n\nimport { SU } from "skipupdate";\nimport { SU_DEFAULTS, SUString } from "./su";\n\nSU.start({ key: "${testKey}", defaults: SU_DEFAULTS });\ntitle.textContent = SUString.HOME_TITLE;`),
      snippet("Flutter", `${cli} --key "${testKey}" --dart lib/su.dart --assets assets/su-assets\n\n// main.dart (import 'package:skipupdate/skipupdate.dart' and 'su.dart')\nWidgetsFlutterBinding.ensureInitialized();\nawait SU.start('${testKey}', defaults: suDefaults);\nrunApp(const SkipUpdateScope(child: MyApp()));\n\nText(SUString.HOME_TITLE)`),
      snippet("React Native", `${cli} --key "${testKey}" --react-native src/su.ts --assets assets/su-assets\n\nimport AsyncStorage from "@react-native-async-storage/async-storage";\nimport { SU, useSkipUpdate } from "skipupdate-react-native";\nimport { SU_ASSETS, SU_DEFAULTS, SUString } from "./src/su";\n\nSU.start({ key: "${testKey}", defaults: SU_DEFAULTS, assets: SU_ASSETS, storage: AsyncStorage });\n\n// In a component\nuseSkipUpdate();\nreturn <Text>{SUString.HOME_TITLE}</Text>;`)),
    h("section", { class: "card" }, h("h2", {}, "Import and export texts"),
      h("p", { class: "muted" }, "Import and export moved to the Translations tab: Excel, CSV, JSON, iOS, Android, XLIFF and Flutter, with a preview before anything changes."),
      h("a", { class: "button", href: `#/apps/${appId}/translations` }, icon("globe", 14), "Open Translations")),
    can("manageApps") ? h("section", { class: "card danger-zone" }, h("h2", {}, "Delete app"),
      h("p", { class: "muted" }, "Deletes every key, release and image of this app. Apps using it keep their last values but get no updates."),
      h("button", { class: "danger", onclick: async () => {
        const confirmed = await dialog(`Delete ${app.name}?`, (close) => {
          const input = h("input", { placeholder: app.name, "aria-label": "App name" });
          return h("form", { onsubmit: (e) => { e.preventDefault(); close(input.value); } },
            h("p", { class: "muted" }, `Type ${app.name} to confirm.`), input,
            h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => close(null) }, "Cancel"), h("button", { class: "danger", type: "submit" }, "Delete app")));
        });
        if (confirmed == null) return;
        try { await del(`/api/apps/${appId}`, { confirm: confirmed }); toast("App deleted."); go("#/"); } catch (e) { toast(errorText(e), "error"); }
      } }, "Delete app…")) : null), { tab: "settings" });
}

// ---------- server API keys ----------

/** Secret keys for the server API: made here, shown once, revoked here. */
function apiKeysCard(appId) {
  const list = h("div", { class: "api-key-list" }, h("div", { class: "loading small" }, h("span", { class: "spinner" })));
  const manage = can("manageTokens");
  const draw = async () => {
    try {
      const { apiKeys } = await get(`/api/apps/${appId}/api-keys`);
      list.replaceChildren(...(apiKeys.length ? apiKeys.map((k) => h("div", { class: "api-key-row" },
        h("span", { class: "api-key-icon" }, icon("key", 15)),
        h("span", { class: "api-key-main" }, h("strong", {}, k.name), h("code", { class: "muted" }, `su_sk_${k.hint}`)),
        h("span", { class: "muted small" }, `Made by ${k.createdBy}, ${ago(k.createdAt)}`, h("br"), k.lastUsedAt ? `Last used ${ago(k.lastUsedAt)}` : "Never used yet"),
        manage ? h("button", { class: "small danger subtle", onclick: async () => {
          if (!(await confirmDialog(`Revoke “${k.name}”?`, "Backends using this key stop working at once. This can't be undone.", "Revoke key", true))) return;
          try { await del(`/api/apps/${appId}/api-keys/${k.id}`); toast("Key revoked."); draw(); } catch (e) { toast(errorText(e), "error"); }
        } }, "Revoke") : null))
        : [h("p", { class: "muted small" }, "No secret keys yet.")]));
    } catch (e) {
      list.replaceChildren(h("p", { class: "error" }, errorText(e)));
    }
  };
  draw();
  const create = () => dialog("New secret key", (close) => {
    const name = h("input", { placeholder: "Email service", "aria-label": "Key name", maxlength: 60 });
    const error = h("p", { class: "error", role: "alert" });
    const body = h("div");
    const form = h("form", { onsubmit: async (event) => {
      event.preventDefault();
      try {
        const { key } = await post(`/api/apps/${appId}/api-keys`, { name: name.value });
        body.replaceChildren(
          h("div", { class: "callout warn" }, icon("warn", 16), h("span", {}, "Copy the key now and keep it secret. It's shown only this once.")),
          h("div", { class: "copy-field big" }, h("code", {}, key), h("button", { type: "button", class: "icon-button", "aria-label": "Copy the key", onclick: () => copyText(key) }, icon("copy", 14))),
          h("p", { class: "hint" }, "Put it in an environment variable on your server, like SU_SECRET_KEY. Never put it in an app or a web page."),
          h("div", { class: "dialog-actions" }, h("a", { class: "button subtle", href: "#/docs/authentication", onclick: () => close(true) }, "Read the API docs"), h("button", { type: "button", class: "primary", onclick: () => close(true) }, "Done")));
        draw();
      } catch (e) {
        error.textContent = errorText(e);
      }
    } },
    h("label", { class: "field" }, h("span", {}, "Name"), name, h("span", { class: "hint" }, "What uses it, so you know which key to revoke later.")),
    error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => close(null) }, "Cancel"), h("button", { class: "primary", type: "submit" }, "Make key")));
    body.append(form);
    return body;
  }).then(() => draw());
  return h("section", { class: "card" },
    h("div", { class: "section-head" }, h("h2", {}, "Server API keys"), manage ? h("button", { class: "small", onclick: create }, icon("plus", 13), "New secret key") : null),
    h("p", { class: "muted" }, "For your own backends: read keys, texts and translations with the server API. ", h("a", { class: "text-link", href: "#/docs" }, "API docs")),
    list);
}

function aiCard() {
  return h("section", { class: "card" },
    h("div", { class: "section-head" }, h("h2", {}, "AI coding tools"), h("a", { class: "button small", href: "#/ai" }, icon("sparkle", 13), "Set up AI access")),
    h("p", { class: "muted" }, "Claude Code, Cursor, VS Code and others can find, reuse and add this app's texts and constants while they write code. They never publish: you look at their changes and publish them here."));
}

// ---------- people ----------

async function peoplePage() {
  state.app = null;
  shell(loading());
  try {
    const { users } = await get("/api/users");
    const roleSelect = (user) => h("select", { "aria-label": `Role of ${user.name}`, onchange: async (e) => {
      try { await patch(`/api/users/${user.id}`, { role: e.target.value }); toast("Role changed."); } catch (error) { toast(errorText(error), "error"); peoplePage(); }
    } }, [["admin", "Admin"], ["developer", "Developer"], ["editor", "Editor"]].map(([v, l]) => h("option", { value: v, selected: v === user.role }, l)));
    shell(h("div", { class: "page narrow" },
      h("div", { class: "page-head" }, h("h1", {}, "People"), h("button", { class: "primary", onclick: addPersonDialog }, icon("plus", 14), "Add person")),
      h("p", { class: "muted" }, "Editors change values and publish. Developers also add keys and change types. Admins also manage apps and people."),
      h("div", { class: "card table striped" }, users.map((user) => h("div", { class: "person-row" },
        h("span", { class: "avatar small" }, user.name[0]?.toUpperCase()),
        h("span", { class: "person-main" }, h("strong", {}, user.name, user.id === state.user.id ? " (you)" : ""), h("span", { class: "muted small" }, user.email)),
        h("span", { class: "muted small" }, user.last_login_at ? `Signed in ${ago(user.last_login_at)}` : "Never signed in"),
        user.id === state.user.id ? h("span", { class: "pill" }, user.role) : roleSelect(user),
        user.id === state.user.id ? h("span") : h("span", { class: "release-actions" },
          h("button", { class: "small", onclick: async () => {
            const password = await passwordPrompt(`New password for ${user.name}`);
            if (!password) return;
            try { await patch(`/api/users/${user.id}`, { password }); toast("Password changed. They're signed out everywhere."); } catch (e) { toast(errorText(e), "error"); }
          } }, "Reset password"),
          h("button", { class: "small danger subtle", onclick: async () => {
            if (!(await confirmDialog(`Remove ${user.name}?`, "They can't sign in anymore. What they changed stays.", "Remove", true))) return;
            try { await del(`/api/users/${user.id}`); toast("Removed."); peoplePage(); } catch (e) { toast(errorText(e), "error"); }
          } }, "Remove")))))));
  } catch (error) {
    shell(problem(error, peoplePage));
  }
}

function randomPassword() {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return [...crypto.getRandomValues(new Uint8Array(14))].map((b) => alphabet[b % alphabet.length]).join("");
}

function passwordPrompt(title) {
  return dialog(title, (close) => {
    const input = h("input", { value: randomPassword(), class: "mono", "aria-label": "Password" });
    return h("form", { onsubmit: (e) => { e.preventDefault(); close(input.value); } },
      h("p", { class: "muted" }, "Share it with them privately. They can change it after signing in."), input,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => close(null) }, "Cancel"), h("button", { class: "primary", type: "submit" }, "Set password")));
  });
}

function addPersonDialog() {
  return dialog("Add person", (close) => {
    const name = h("input", { "aria-label": "Name", placeholder: "Name" });
    const email = h("input", { type: "email", "aria-label": "Email", placeholder: "Email" });
    const role = h("select", { "aria-label": "Role" }, [["editor", "Editor: values and publishing"], ["developer", "Developer: also keys and types"], ["admin", "Admin: also apps and people"]].map(([v, l]) => h("option", { value: v }, l)));
    const password = h("input", { class: "mono", value: randomPassword(), "aria-label": "Temporary password" });
    const error = h("p", { class: "error", role: "alert" });
    return h("form", { onsubmit: async (event) => {
      event.preventDefault();
      try {
        await post("/api/users", { name: name.value, email: email.value, role: role.value, password: password.value });
        close(true);
        toast("Added. Send them the panel address and their password.");
        peoplePage();
      } catch (e) { error.textContent = errorText(e); }
    } },
    h("label", { class: "field" }, h("span", {}, "Name"), name),
    h("label", { class: "field" }, h("span", {}, "Email"), email),
    h("label", { class: "field" }, h("span", {}, "Role"), role),
    h("label", { class: "field" }, h("span", {}, "Temporary password"), password, h("span", { class: "hint" }, "Share it privately. They can change it later.")),
    error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => close(null) }, "Cancel"), h("button", { class: "primary", type: "submit" }, "Add person")));
  });
}

function changePasswordDialog() {
  return dialog("Change password", (close) => {
    const current = h("input", { type: "password", autocomplete: "current-password" });
    const next = h("input", { type: "password", autocomplete: "new-password", minlength: 10 });
    const error = h("p", { class: "error", role: "alert" });
    return h("form", { onsubmit: async (event) => {
      event.preventDefault();
      try { await post("/api/me/password", { current: current.value, password: next.value }); close(true); toast("Password changed. Other devices are signed out."); } catch (e) { error.textContent = errorText(e); }
    } },
    h("label", { class: "field" }, h("span", {}, "Current password"), current),
    h("label", { class: "field" }, h("span", {}, "New password"), next, h("span", { class: "hint" }, "At least 10 characters.")),
    error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => close(null) }, "Cancel"), h("button", { class: "primary", type: "submit" }, "Change password")));
  });
}

// ---------- routing ----------

async function route() {
  const hash = location.hash || "#/";
  closePopover();
  closeAllDialogs();
  // Signed out, ask again every time: someone may have signed in elsewhere (another tab, the landing page).
  if (!state.sessionLoaded || !state.user) {
    try {
      const session = await get("/api/session");
      state.user = session.user;
      state.workspace = session.workspace ?? null;
      state.demo = session.demo ?? state.demo;
      state.setupNeeded = session.setupNeeded === true;
      state.sessionLoaded = true;
    } catch (error) {
      return root.replaceChildren(problem(error, route));
    }
  }
  if (!state.user && !hash.startsWith("#/login") && !hash.startsWith("#/setup")) return go(state.setupNeeded ? "#/setup" : "#/login");
  if (state.user && (hash.startsWith("#/login") || hash.startsWith("#/setup"))) return go("#/");
  let match;
  if (hash.startsWith("#/login")) return authPage("login");
  if (hash.startsWith("#/setup")) return authPage("setup");
  if (hash === "#/people") return peoplePage();
  if (hash === "#/ai") { state.app = null; return aiAccessPage({ shell, user: state.user }); }
  if ((match = hash.match(/^#\/guide(?:\/([\w-]+))?$/))) return guidePage(shell, match[1]);
  if ((match = hash.match(/^#\/docs(?:\/([\w-]+))?$/))) return docsPage({ shell, app: state.app?.app ?? null }, match[1]);
  if ((match = hash.match(/^#\/apps\/(\w+)\/keys\/(\w+)$/))) return keysPage(match[1], match[2]);
  if ((match = hash.match(/^#\/apps\/(\w+)\/translations$/))) return translationsTab(match[1]);
  if ((match = hash.match(/^#\/apps\/(\w+)\/releases$/))) return releasesPage(match[1]);
  if ((match = hash.match(/^#\/apps\/(\w+)\/settings$/))) return settingsPage(match[1]);
  if ((match = hash.match(/^#\/apps\/(\w+)$/))) return keysPage(match[1]);
  return appsPage();
}

window.addEventListener("hashchange", route);
window.addEventListener("popstate", () => {
  // Back from an open key goes to the list without reloading it.
  const listOnly = location.hash.match(/^#\/apps\/(\w+)$/);
  if (listOnly && state.app?.app.id === listOnly[1] && document.querySelector(".backdrop")) closeAllDialogs();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName ?? "") && !document.querySelector(".backdrop")) {
    const search = document.querySelector(".search");
    if (search) { event.preventDefault(); search.focus(); }
  }
});
route();
