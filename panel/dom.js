// Tiny helpers. Text always goes in as text, never as HTML, so values can't inject anything.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key === "class") el.className = value;
    else if (key === "style") Object.assign(el.style, value);
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (key.startsWith("on")) el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === "value" || key === "checked" || key === "disabled" || key === "selected" || key === "indeterminate") el[key] = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child != null && child !== false) el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

/**
 * Line icons, drawn with stroke so they follow the text color. Every type has its own shape (and, in CSS, its own
 * color), so people learn them at a glance. "text:" icons are short labels instead of drawings.
 */
const ICONS = {
  // types
  text: "M4 4.5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9.5L6 20v-3.5H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1zM9 14l3-7 3 7M10.1 11.6h3.8",
  string: "M10 6H5.5v5.5H9c0 2.4-1.2 4-3.5 4.8M19 6h-4.5v5.5H18c0 2.4-1.2 4-3.5 4.8",
  url: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  bool: "M8 7h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 7zM16 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5",
  int: "text:123",
  float: "text:1.5",
  color: "M12 3a9 9 0 1 0 0 18c1 0 1.5-.7 1.5-1.5 0-1.2-1-1.5-1-2.5s.8-1.5 2-1.5H17a4 4 0 0 0 4-4c0-4.4-4-8.5-9-8.5zM7.5 11h.01M10 7.5h.01M15 7.5h.01",
  size: "M6.5 12h11M6.5 12l2.5-2.5M6.5 12l2.5 2.5M17.5 12L15 9.5M17.5 12L15 14.5M3 5.5v13M21 5.5v13",
  scale: "M6.5 2.5v13a2 2 0 0 0 2 2h13M17.5 21.5v-13a2 2 0 0 0-2-2h-13",
  enum: "M3.5 7a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M10 7h10M3.5 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M10 12h10M3.5 17a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M10 17h10",
  image: "M4 5h16v14H4zM9 10a1.5 1.5 0 1 0 0-.01M20 15l-5-5L5 19",
  // interface
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  check: "M5 12l5 5L20 7",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  upload: "M12 16V4M7 9l5-5 5 5M4 20h16",
  down: "M6 9l6 6 6-6",
  right: "M9 6l6 6-6 6",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6",
  phone: "M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2",
  back: "M15 6l-6 6 6 6",
  rows: "M4 6h16M4 12h16M4 18h16",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  side: "M3 4h18v16H3zM14 4v16",
  center: "M3 4h18v16H3zM7 8h10v8H7z",
  filter: "M4 5h16l-6 7v6l-4 2v-8z",
  book: "M4 19.5V5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2 2 2 0 0 0 2 2h13M8 7h7",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.5 9h17M3.5 15h17M12 3c2.3 2.4 3.4 5.4 3.4 9s-1.1 6.6-3.4 9c-2.3-2.4-3.4-5.4-3.4-9S9.7 5.4 12 3z",
  users: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 11a3 3 0 1 0 0-6M21 20c0-2.6-1.6-4.8-4-5.6",
  tag: "M3 12V4h8l9 9-8 8zM7.5 8h.01",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
  bulb: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1 1 1.7V16h5v-.4c0-.7.4-1.3 1-1.7A6 6 0 0 0 12 3z",
  undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  lock: "M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3",
  arrow: "M5 12h14M13 6l6 6-6 6",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  rocket: "M5 15c-1.5 1.5-2 4-2 6 2 0 4.5-.5 6-2M9 15l-3-3c1.5-4 5-8 12-9-1 7-5 10.5-9 12zM15 9h.01",
  warn: "M12 4l9 16H3zM12 10v4M12 17h.01",
  edit: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
  layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M4.93 4.93l1.41 1.41 M17.66 17.66l1.41 1.41 M2 12h2 M20 12h2 M4.93 19.07l1.41-1.41 M17.66 6.34l1.41-1.41",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  monitor: "M4 4h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M8 20h8 M12 16v4",
  archive: "M4 4h16a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8 M10 12h4",
  sparkle: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16",
  key: "M15 9a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM12 12v9M12 17h3M12 20h2",
  globe2: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.5 9h17M3.5 15h17M12 3c2.3 2.4 3.4 5.4 3.4 9s-1.1 6.6-3.4 9c-2.3-2.4-3.4-5.4-3.4-9S9.7 5.4 12 3z",
  download: "M12 4v12M7 11l5 5 5-5M4 20h16",
  hash: "M5 9h14M5 15h14M10 4L8 20M16 4l-2 16",
  pie: "M21 12a9 9 0 1 1-9-9M21 12h-9V3a9 9 0 0 1 9 9z",
  language: "M4 5h9M8.5 3v2M6 5c.6 3 2.6 5.6 5.5 7M11 5c-.8 3.4-3.2 6.3-6.5 8M13 21l4.5-10 4.5 10M14.6 17.5h5.8",
  contrast: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 3v18M12 7.5h5.5M12 12h8.5M12 16.5h5.5",
};

export function icon(name, size = 16) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", size);
  svg.setAttribute("height", size);
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const shape = ICONS[name] ?? ICONS.text;
  if (shape.startsWith("text:")) {
    const label = shape.slice(5);
    const text = document.createElementNS(ns, "text");
    text.setAttribute("x", "12");
    text.setAttribute("y", label.length > 2 ? "16.6" : "17.2");
    text.setAttribute("text-anchor", "middle");
    text.setAttribute("class", "icon-text");
    text.setAttribute("font-size", label.length > 2 ? "12.5" : "14.5");
    text.textContent = label;
    svg.append(text);
  } else {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", shape);
    svg.append(path);
  }
  return svg;
}

/** The colored square with a type's icon. */
export function typeIcon(type, size = 16, big = false) {
  return h("span", { class: `type-icon${big ? " big" : ""}`, dataset: { type }, title: TYPE_INFO[type]?.label }, icon(type, size));
}

export function ago(time) {
  if (!time) return "";
  const seconds = Math.round((Date.now() - time) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} d ago`;
  return new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

let toastTimer;
export function toast(message, kind = "ok") {
  let el = document.querySelector(".toast");
  if (!el) {
    el = h("div", { class: "toast", role: "status", "aria-live": "polite" });
    document.body.append(el);
  }
  el.textContent = message;
  el.dataset.kind = kind;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), kind === "error" ? 6000 : 2600);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied");
  } catch {
    toast("Couldn't copy. Select the text and copy it.", "error");
  }
}

// ---------- preferences (per browser) ----------

export function pref(name, fallback) {
  try {
    const value = localStorage.getItem(`su.${name}`);
    return value == null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function setPref(name, value) {
  try { localStorage.setItem(`su.${name}`, JSON.stringify(value)); } catch { /* private mode: it just isn't remembered */ }
}

// ---------- dialogs ----------

const openDialogs = [];
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && openDialogs.length && !document.querySelector(".popover")) openDialogs[openDialogs.length - 1].requestClose();
});

/** Closes every dialog without asking (for example when the page changes). */
export function closeAllDialogs() {
  for (const entry of [...openDialogs].reverse()) entry.close(null);
}

/**
 * A dialog. `build(close, api)` returns the content. Resolves with what `close(result)` gets.
 * Options:
 *   wide: a wider box.
 *   layout: "center" (a box in the middle) or "side" (docked on the right, full height).
 *   switchable: shows a button that moves the dialog between the middle and the right side (remembered).
 *   icon: a node shown before the title.
 *   beforeClose: async () => boolean; return false to keep the dialog open (unsaved changes).
 */
export function dialog(title, build, { wide = false, layout = "center", switchable = false, icon: titleIcon = null, beforeClose = null } = {}) {
  return new Promise((resolve) => {
    let current = switchable ? pref("dialogLayout", layout) : layout;
    const backdrop = h("div", { class: "backdrop" });
    const titleEl = h("h2", {}, title);
    const close = (result) => {
      backdrop.remove();
      const i = openDialogs.indexOf(entry);
      if (i >= 0) openDialogs.splice(i, 1);
      resolve(result);
    };
    const requestClose = async () => {
      if (beforeClose && !(await beforeClose())) return;
      close(null);
    };
    const entry = { requestClose, close };
    const box = h("div", { class: `dialog${wide ? " wide" : ""}`, role: "dialog", "aria-modal": "true", "aria-label": title });
    const applyLayout = () => {
      backdrop.dataset.layout = current;
      layoutButton?.replaceChildren(icon(current === "side" ? "center" : "side", 16));
      layoutButton?.setAttribute("title", current === "side" ? "Show in the middle" : "Show on the right side");
      layoutButton?.setAttribute("aria-label", current === "side" ? "Show in the middle" : "Show on the right side");
    };
    const layoutButton = switchable ? h("button", { class: "icon-button", type: "button", onclick: () => {
      current = current === "side" ? "center" : "side";
      setPref("dialogLayout", current);
      applyLayout();
    } }) : null;
    const head = h("div", { class: "dialog-head" },
      titleIcon, titleEl,
      h("div", { class: "dialog-head-actions" }, layoutButton,
        h("button", { class: "icon-button", type: "button", "aria-label": "Close", title: "Close (Esc)", onclick: requestClose }, icon("close"))));
    box.append(head, build(close, { setTitle: (text) => { titleEl.textContent = text; box.setAttribute("aria-label", text); }, requestClose }));
    backdrop.append(box);
    backdrop.addEventListener("mousedown", (event) => { if (event.target === backdrop) requestClose(); });
    applyLayout();
    openDialogs.push(entry);
    document.body.append(backdrop);
    box.querySelector("[autofocus], input:not([type=hidden]):not([type=checkbox]), textarea, select, button.primary")?.focus();
  });
}

export function confirmDialog(title, message, action = "OK", danger = false) {
  return dialog(title, (close) => h("div", {},
    h("p", { class: "muted" }, message),
    h("div", { class: "dialog-actions" },
      h("button", { type: "button", onclick: () => close(false) }, "Cancel"),
      h("button", { type: "button", class: danger ? "danger" : "primary", onclick: () => close(true) }, action))));
}

// ---------- popovers (menus under a button) ----------

let openPopover = null;
export function closePopover() {
  openPopover?.close();
}

/** Shows `content` under `anchor`. Clicking outside or pressing Escape closes it. */
export function popover(anchor, content, { align = "left", onClose } = {}) {
  closePopover();
  const el = h("div", { class: "popover", role: "dialog" }, content);
  document.body.append(el);
  const place = () => {
    const rect = anchor.getBoundingClientRect();
    const width = el.offsetWidth;
    let left = align === "right" ? rect.right - width : rect.left;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    let top = rect.bottom + 6;
    if (top + el.offsetHeight > window.innerHeight - 8 && rect.top - el.offsetHeight - 6 > 8) top = rect.top - el.offsetHeight - 6;
    el.style.left = `${left + window.scrollX}px`;
    el.style.top = `${top + window.scrollY}px`;
  };
  place();
  const onDown = (event) => { if (!el.contains(event.target) && !anchor.contains(event.target)) close(); };
  const onKey = (event) => { if (event.key === "Escape") { event.stopPropagation(); close(); anchor.focus(); } };
  const close = () => {
    el.remove();
    document.removeEventListener("mousedown", onDown, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", place);
    anchor.setAttribute("aria-expanded", "false");
    if (openPopover?.el === el) openPopover = null;
    onClose?.();
  };
  setTimeout(() => {
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
  });
  window.addEventListener("resize", place);
  anchor.setAttribute("aria-expanded", "true");
  openPopover = { el, close, place };
  el.querySelector("input, button")?.focus();
  return openPopover;
}

// ---------- types and tags ----------

export const TYPE_ORDER = ["text", "string", "url", "bool", "int", "float", "color", "size", "scale", "enum", "image"];

export const TYPE_INFO = {
  text: { label: "Text", hint: "Translated text, with plurals and placeholders", example: "Welcome back, {name}!" },
  string: { label: "Constant text", hint: "Same in every language: emails, ids…", example: "help@example.com" },
  url: { label: "URL", hint: "Links and deep links", example: "https://example.com/terms" },
  bool: { label: "Flag", hint: "Turn a feature on or off", example: "On" },
  int: { label: "Whole number", hint: "Limits, counts, durations", example: "5" },
  float: { label: "Decimal", hint: "Factors, ratios, prices", example: "0.8" },
  color: { label: "Color", hint: "With an optional dark-mode color", example: "#0A66FF" },
  size: { label: "Size", hint: "Margins, padding, widths, or Fill / Wrap", example: "16 pt" },
  scale: { label: "Scale type", hint: "How an image fits its frame", example: "Fit" },
  enum: { label: "Choice", hint: "One of your own options", example: "compact" },
  image: { label: "Image", hint: "Banners and icons, light and dark", example: "banner.png" },
};

export const TAG_PALETTE = ["gray", "red", "orange", "amber", "green", "teal", "cyan", "blue", "indigo", "purple", "pink"];

/** A tag's color: the one someone picked, or a steady one from its name. */
export function tagColorOf(tag, colors = {}) {
  if (colors[tag]) return colors[tag];
  let hash = 0;
  for (const c of tag) hash = (Math.imul(hash, 31) + c.charCodeAt(0)) >>> 0;
  const auto = TAG_PALETTE.filter((c) => c !== "gray");
  return auto[hash % auto.length];
}

/** A tag as a pill: where tags are edited (the tag box, its color picker). */
export function tagChip(tag, colors, extra = null) {
  return h("span", { class: "tag-chip", dataset: { color: tagColorOf(tag, colors) } }, tag, extra);
}

/** A tag as colored text, "#home": in lists, where tags should help without pulling the eye away from values. */
export function tagLabel(tag, colors) {
  return h("span", { class: "tag-label", dataset: { color: tagColorOf(tag, colors) } }, h("span", { class: "tag-hash", "aria-hidden": "true" }, "#"), tag);
}

// ---------- countries ----------

export const COUNTRY_CODES = ("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF " +
  "GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW " +
  "KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL " +
  "NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST " +
  "SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW").split(" ");

const regionNames = (() => {
  try { return new Intl.DisplayNames(["en"], { type: "region" }); } catch { return null; }
})();

export function countryName(code) {
  try { return regionNames?.of(code) ?? code; } catch { return code; }
}

/** The flag emoji for a two-letter code (shown as letters where the system has no flags). */
export function countryFlag(code) {
  return /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "";
}
