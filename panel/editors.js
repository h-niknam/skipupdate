// One editor per value type. Each returns { el, get } where get() returns the value
// (or throws an Error with a friendly message). The server checks everything again.
import { api } from "./api.js";
import { h, icon, toast } from "./dom.js";

const languageNames = (() => {
  try {
    return new Intl.DisplayNames([navigator.language || "en"], { type: "language" });
  } catch {
    return null;
  }
})();

export function languageName(code) {
  try {
    return languageNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

/** The plural forms a language actually uses, from the browser's CLDR data. */
function pluralForms(language) {
  try {
    const forms = new Intl.PluralRules(language).resolvedOptions().pluralCategories;
    const order = ["zero", "one", "two", "few", "many", "other"];
    return order.filter((form) => forms.includes(form) || form === "other");
  } catch {
    return ["one", "other"];
  }
}

const FORM_HINTS = { zero: "0", one: "1", two: "2", few: "a few", many: "many", other: "everything else" };

function autosize(textarea) {
  const fit = () => {
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight + 2, 320)}px`;
    // Only show a scrollbar once the text is taller than the box can grow.
    textarea.style.overflowY = textarea.scrollHeight + 2 > 320 ? "auto" : "hidden";
  };
  textarea.addEventListener("input", fit);
  requestAnimationFrame(fit);
  return textarea;
}

export function placeholdersIn(text) {
  const names = [];
  for (const match of String(text ?? "").replace(/\{\{|\}\}/g, "").matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

function segmented(options, value, onChange, { label } = {}) {
  const group = h("div", { class: "segmented", role: "radiogroup", "aria-label": label });
  const buttons = options.map(([key, text, iconName]) => {
    const button = h("button", {
      type: "button", role: "radio", "aria-checked": String(key === value), class: key === value ? "on" : "",
      onclick: () => {
        for (const b of buttons) { b.classList.toggle("on", b === button); b.setAttribute("aria-checked", String(b === button)); }
        onChange(key);
      },
    }, iconName ? icon(iconName, 14) : null, text);
    return button;
  });
  group.append(...buttons);
  return group;
}

function textEditor(value, context) {
  const values = value && typeof value === "object" ? value : {};
  const languages = [context.defaultLanguage, ...context.languages.filter((l) => l !== context.defaultLanguage)];
  const fields = [];
  const rows = languages.map((language) => {
    const current = values[language];
    const label = h("div", { class: "lang" },
      h("span", { class: "lang-code" }, language),
      h("span", { class: "muted" }, languageName(language)),
      language === context.defaultLanguage ? h("span", { class: "pill" }, "main") : null);
    if (!context.plural) {
      const area = autosize(h("textarea", {
        rows: 1, value: typeof current === "string" ? current : current?.other ?? "",
        placeholder: context.partial ? "Same as the default" : language === context.defaultLanguage ? "Required" : `Falls back to ${context.defaultLanguage}`,
        "aria-label": `${languageName(language)} text`, disabled: context.readOnly,
      }));
      fields.push(() => [language, area.value]);
      return h("div", { class: "lang-row" }, label, area);
    }
    const forms = pluralForms(language);
    const inputs = forms.map((form) => {
      const area = autosize(h("textarea", {
        rows: 1, value: typeof current === "object" && current ? current[form] ?? "" : form === "other" && typeof current === "string" ? current : "",
        placeholder: form !== "other" ? "Optional"
          : context.partial ? "Same as the default"
          : language === context.defaultLanguage ? "Required" : `Falls back to ${context.defaultLanguage}`,
        "aria-label": `${languageName(language)} ${form}`, disabled: context.readOnly,
      }));
      return { form, area, row: h("div", { class: "form-row" }, h("span", { class: "form-name", title: FORM_HINTS[form] }, form), area) };
    });
    fields.push(() => [language, Object.fromEntries(inputs.map((i) => [i.form, i.area.value]).filter(([, v]) => v !== ""))]);
    return h("div", { class: "lang-row" }, label, h("div", { class: "forms" }, inputs.map((i) => i.row)));
  });
  const hint = h("p", { class: "hint" },
    "Use {name} for values your app fills in", context.plural ? ", and {count} for the number." : ". In code it becomes a parameter.");
  return {
    el: h("div", { class: "editor text-editor" }, rows, context.readOnly ? null : hint),
    get() {
      const result = {};
      for (const field of fields) {
        const [language, entry] = field();
        if (typeof entry === "string" ? entry !== "" : Object.keys(entry).length) result[language] = entry;
      }
      if (!context.partial && result[context.defaultLanguage] === undefined) throw new Error(`Write the ${languageName(context.defaultLanguage)} text. It's the fallback for every language.`);
      if (context.plural) {
        for (const [language, forms] of Object.entries(result)) {
          if (!forms.other) throw new Error(`Write the ${languageName(language)} “other” form.`);
        }
      }
      if (context.partial && !Object.keys(result).length) throw new Error("Write the text for at least one language.");
      return result;
    },
  };
}

function normalizeHex(text) {
  let hex = String(text ?? "").trim().toUpperCase().replace(/^#/, "");
  if (/^[0-9A-F]{3}$/.test(hex)) hex = hex.split("").map((c) => c + c).join("");
  return /^([0-9A-F]{6}|[0-9A-F]{8})$/.test(hex) ? `#${hex}` : null;
}

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

/** "#RRGGBB" plus "AA" when not fully opaque. */
function toHex(r, g, b, a = 1) {
  const two = (n) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, "0").toUpperCase();
  return `#${two(r)}${two(g)}${two(b)}${a < 1 ? two(a * 255) : ""}`;
}

/** Accepts #RGB, #RRGGBB, #RRGGBBAA, rgb(10, 20, 30) and rgba(10, 20, 30, 0.5). Returns "#RRGGBB[AA]" or null. */
export function parseColor(text) {
  const raw = String(text ?? "").trim();
  const hex = normalizeHex(raw);
  if (hex) return hex.length === 9 && hex.endsWith("FF") ? hex.slice(0, 7) : hex;
  const m = raw.match(/^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*(?:[,/]\s*([\d.]+)(%?)\s*)?\)$/i);
  if (!m) return null;
  const [r, g, b] = [m[1], m[2], m[3]].map(Number);
  if ([r, g, b].some((v) => v > 255)) return null;
  let a = 1;
  if (m[4] !== undefined) a = m[5] ? Number(m[4]) / 100 : Number(m[4]);
  if (!(a >= 0 && a <= 1)) return null;
  return toHex(r, g, b, a);
}

function channelsOf(hex) {
  const n = (i) => parseInt(hex.slice(i, i + 2), 16);
  return { r: n(1), g: n(3), b: n(5), a: hex.length === 9 ? n(7) / 255 : 1 };
}

function colorRow(label, value, optional, readOnly, emptyText = "Same as light") {
  const swatch = h("span", { class: "swatch" });
  const picker = h("input", { type: "color", "aria-label": `${label} color picker`, disabled: readOnly });
  const field = h("input", { type: "text", class: "mono hex", value: value ?? "", placeholder: optional ? emptyText : "#RRGGBB", spellcheck: "false", "aria-label": `${label} color, hex or rgb()`, disabled: readOnly });
  const channel = (name, max) => h("input", { type: "number", min: "0", max: String(max), step: "1", class: "channel", inputmode: "numeric", placeholder: "–", "aria-label": `${label} ${name}`, disabled: readOnly });
  const r = channel("red", 255);
  const g = channel("green", 255);
  const b = channel("blue", 255);
  const a = channel("opacity in percent", 100);
  const paint = (hex) => {
    swatch.style.background = hex ?? "transparent";
    swatch.classList.toggle("unset", !hex);
    if (hex) picker.value = `#${hex.slice(1, 7).toLowerCase()}`;
  };
  // The hex field and the R G B A fields always show the same color.
  const fromText = () => {
    const hex = parseColor(field.value);
    paint(hex);
    if (hex) {
      const c = channelsOf(hex);
      r.value = c.r; g.value = c.g; b.value = c.b; a.value = Math.round(c.a * 100);
    } else if (field.value.trim() === "") {
      r.value = g.value = b.value = a.value = "";
    }
  };
  const fromChannels = () => {
    if ([r, g, b].every((input) => input.value === "")) { field.value = ""; paint(null); return; }
    const [red, green, blue] = [r, g, b].map((input) => clamp(Number(input.value) || 0, 0, 255));
    if (a.value === "") a.value = 100; // solid until someone says otherwise
    const alpha = clamp(Number(a.value) || 0, 0, 100) / 100;
    field.value = toHex(red, green, blue, alpha);
    paint(field.value);
  };
  field.addEventListener("input", fromText);
  // rgb(…) typed or pasted becomes hex when you leave the field.
  field.addEventListener("change", () => { const hex = parseColor(field.value); if (hex) field.value = hex; fromText(); });
  for (const input of [r, g, b, a]) input.addEventListener("input", fromChannels);
  picker.addEventListener("input", () => {
    const alpha = parseColor(field.value)?.slice(7) ?? "";
    field.value = picker.value.toUpperCase() + alpha;
    fromText();
  });
  fromText();
  return {
    el: h("div", { class: "color-row" },
      h("span", { class: "color-label" }, label),
      h("label", { class: "swatch-wrap", title: "Pick a color" }, swatch, picker),
      field,
      h("div", { class: "rgb", role: "group", "aria-label": `${label} as red, green, blue and opacity` },
        h("label", {}, h("span", {}, "R"), r), h("label", {}, h("span", {}, "G"), g), h("label", {}, h("span", {}, "B"), b),
        h("label", {}, h("span", {}, "A"), a, h("span", { class: "unit" }, "%")))),
    get() {
      if (field.value.trim() === "") return null;
      const hex = parseColor(field.value);
      if (!hex) throw new Error(`“${field.value}” isn't a color. Use #RRGGBB, rgb(10, 102, 255), or add opacity with #RRGGBBAA.`);
      return hex;
    },
  };
}

function colorEditor(value, context) {
  const light = colorRow("Light", value?.light, context.partial, context.readOnly, "Same as the default");
  const dark = colorRow("Dark", value?.dark, true, context.readOnly);
  return {
    el: h("div", { class: "editor" }, light.el, dark.el, context.readOnly ? null : h("p", { class: "hint" }, "Type a hex code or R, G, B (0–255). A is opacity: 100% is solid. Leave Dark empty to use the light color in dark mode too.")),
    get() {
      const result = {};
      const l = light.get();
      const d = dark.get();
      if (l) result.light = l;
      if (d) result.dark = d;
      if (!context.partial && !result.light) throw new Error("Set the light color.");
      if (context.partial && !Object.keys(result).length) throw new Error("Set the light or the dark color.");
      return result;
    },
  };
}

function sizeEditor(value, context) {
  let mode = value === "fill" || value === "wrap" ? value : "points";
  const number = h("input", { type: "number", min: "0", step: "any", value: typeof value === "number" ? value : 16, "aria-label": "Size in points", disabled: context.readOnly });
  const numberWrap = h("span", { class: "unit-field" }, number, h("span", { class: "unit" }, "pt / dp / px"));
  const sync = () => { numberWrap.hidden = mode !== "points"; };
  const control = segmented([["points", "Points"], ["fill", "Fill"], ["wrap", "Wrap"]], mode, (m) => { mode = m; sync(); }, { label: "Size kind" });
  if (context.readOnly) control.inert = true;
  sync();
  return {
    el: h("div", { class: "editor inline" }, control, numberWrap, h("p", { class: "hint" }, "Fill: as big as the parent (match_parent). Wrap: as small as the content.")),
    get() {
      if (mode !== "points") return mode;
      const n = Number(number.value);
      if (number.value === "" || !Number.isFinite(n) || n < 0) throw new Error("Use a size of 0 or more.");
      return n;
    },
  };
}

function choiceEditor(choices, value, readOnly, label) {
  let current = value ?? choices[0]?.[0];
  if (choices.length <= 5) {
    const control = segmented(choices, current, (c) => { current = c; }, { label });
    if (readOnly) control.inert = true;
    return { el: control, get: () => current };
  }
  const select = h("select", { "aria-label": label, disabled: readOnly }, choices.map(([key, text]) => h("option", { value: key, selected: key === current }, text)));
  return { el: select, get: () => select.value };
}

function imageSlot(label, id, context, optional) {
  let current = id ?? null;
  const preview = h("div", { class: "image-preview" });
  const name = h("span", { class: "muted small" });
  const paint = () => {
    preview.replaceChildren(current ? h("img", { src: `/v1/assets/${current}`, alt: `${label} image` }) : h("span", { class: "muted small" }, optional ? "Same as light" : "No image"));
    const asset = context.assets.find((a) => a.id === current);
    name.textContent = current ? asset?.name ?? "" : "";
    clear.hidden = !current || context.readOnly;
  };
  const file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true });
  file.addEventListener("change", async () => {
    const chosen = file.files?.[0];
    file.value = "";
    if (!chosen) return;
    if (chosen.size > 5 * 1024 * 1024) return toast("Images can be up to 5 MB.", "error");
    try {
      const uploaded = await api("POST", `/api/apps/${context.appId}/assets`, chosen, { "Content-Type": chosen.type, "X-File-Name": encodeURIComponent(chosen.name) });
      if (!context.assets.some((a) => a.id === uploaded.id)) context.assets.unshift({ id: uploaded.id, name: uploaded.name });
      current = uploaded.id;
      paint();
      toast("Image uploaded");
    } catch (error) {
      toast(error.message, "error");
    }
  });
  const pick = h("select", { "aria-label": `Pick an uploaded ${label.toLowerCase()} image`, onchange: () => { if (pick.value) { current = pick.value; paint(); } pick.value = ""; } },
    h("option", { value: "" }, "Uploaded…"), context.assets.map((a) => h("option", { value: a.id }, a.name)));
  const clear = h("button", { type: "button", class: "icon-button", title: "Remove", "aria-label": `Remove the ${label.toLowerCase()} image`, onclick: () => { current = null; paint(); } }, icon("close", 14));
  paint();
  return {
    el: h("div", { class: "image-slot" },
      h("span", { class: "color-label" }, label), preview,
      h("div", { class: "image-actions" },
        context.readOnly || context.uploadsOff ? null : h("button", { type: "button", onclick: () => file.click() }, icon("upload", 14), "Upload"),
        context.readOnly || !context.assets.length ? null : pick, clear, name, file)),
    get: () => current,
  };
}

function imageEditor(value, context) {
  const light = imageSlot("Light", value?.light, context, context.partial);
  const dark = imageSlot("Dark", value?.dark, context, true);
  return {
    el: h("div", { class: "editor" }, light.el, dark.el, context.readOnly ? null : h("p", { class: "hint" }, context.uploadsOff
      ? "The demo doesn't take images: pick one of the Shop sample's, or put a link to your picture in a URL key. Dark is optional."
      : "PNG, JPEG or WebP, up to 5 MB. Dark is optional.")),
    get() {
      const result = {};
      if (light.get()) result.light = light.get();
      if (dark.get()) result.dark = dark.get();
      if (!context.partial && !result.light) throw new Error("Upload or pick the light image.");
      if (context.partial && !Object.keys(result).length) throw new Error("Pick the light or the dark image.");
      return result;
    },
  };
}

/**
 * context: { languages, defaultLanguage, plural, options, partial, assets, appId, readOnly }
 */
export function valueEditor(type, value, context) {
  switch (type) {
    case "text":
      return textEditor(value, context);
    case "string":
    case "url": {
      const input = h("input", { type: type === "url" ? "url" : "text", value: value ?? "", placeholder: type === "url" ? "https://example.com/page" : "", disabled: context.readOnly, "aria-label": "Value" });
      return {
        el: h("div", { class: "editor" }, input),
        get() {
          if (type === "url") {
            try { new URL(input.value.trim()); } catch { throw new Error("Use a full URL, like https://example.com/terms or myapp://home."); }
            return input.value.trim();
          }
          return input.value;
        },
      };
    }
    case "bool": {
      const box = h("input", { type: "checkbox", class: "switch", checked: value === true, disabled: context.readOnly, "aria-label": "On" });
      const state = h("span", {}, value === true ? "On" : "Off");
      box.addEventListener("change", () => { state.textContent = box.checked ? "On" : "Off"; });
      return { el: h("label", { class: "editor switch-row" }, box, state), get: () => box.checked };
    }
    case "int":
    case "float": {
      const input = h("input", { type: "number", step: type === "int" ? "1" : "any", value: value ?? 0, disabled: context.readOnly, "aria-label": "Value", class: "short" });
      return {
        el: h("div", { class: "editor" }, input),
        get() {
          const n = Number(input.value);
          if (input.value === "" || !Number.isFinite(n)) throw new Error("Enter a number.");
          if (type === "int" && !Number.isInteger(n)) throw new Error("Use a whole number.");
          return n;
        },
      };
    }
    case "color":
      return colorEditor(value, context);
    case "size":
      return sizeEditor(value, context);
    case "scale": {
      const choice = choiceEditor([["fit", "Fit"], ["fill", "Fill"], ["stretch", "Stretch"], ["center", "Center"]], value ?? "fit", context.readOnly, "Scale type");
      return { el: h("div", { class: "editor" }, choice.el, h("p", { class: "hint" }, "Fit shows all of it. Fill covers the frame and crops. Stretch ignores the shape. Center doesn't resize.")), get: choice.get };
    }
    case "enum": {
      const options = context.options ?? [];
      if (!options.length) return { el: h("p", { class: "muted" }, "Add options first."), get: () => { throw new Error("Add at least one option."); } };
      const choice = choiceEditor(options.map((o) => [o, o]), options.includes(value) ? value : options[0], context.readOnly, "Choice");
      return { el: h("div", { class: "editor" }, choice.el), get: choice.get };
    }
    case "image":
      return imageEditor(value, context);
    default:
      return { el: h("p", {}, "Unknown type"), get: () => value };
  }
}

/** A short, human preview of a value for lists. */
export function previewValue(type, value, context) {
  switch (type) {
    case "text": {
      const entry = value?.[context.language] ?? value?.[context.defaultLanguage];
      const text = typeof entry === "string" ? entry : entry?.other ?? "";
      return h("span", { class: "preview-text" }, text || h("span", { class: "muted" }, "—"));
    }
    case "string":
    case "url":
      return h("span", { class: "preview-text mono" }, value ?? "");
    case "bool":
      return h("span", { class: `flag ${value ? "on" : "off"}` }, value ? "On" : "Off");
    case "int":
    case "float":
      return h("span", { class: "mono" }, String(value));
    case "color": {
      const light = value?.light;
      const dark = value?.dark ?? light;
      return h("span", { class: "color-preview" },
        h("span", { class: "swatch small", style: { background: light }, title: `Light ${light}` }),
        h("span", { class: "swatch small", style: { background: dark }, title: `Dark ${dark}` }),
        h("span", { class: "mono muted" }, light));
    }
    case "size":
      return h("span", { class: "mono" }, value === "fill" ? "Fill" : value === "wrap" ? "Wrap" : `${value} pt`);
    case "scale":
    case "enum":
      return h("span", { class: "chip" }, String(value));
    case "image":
      return value?.light ? h("img", { class: "thumb", src: `/v1/assets/${context.appearance === "dark" && value.dark ? value.dark : value.light}`, alt: "" }) : h("span", { class: "muted" }, "—");
    default:
      return h("span", {}, JSON.stringify(value));
  }
}
