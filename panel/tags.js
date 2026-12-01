// Tags work like GitHub labels: type to find one or make a new one on the spot. Each tag has a color.
import { patch } from "./api.js";
import { TAG_PALETTE, h, icon, popover, closePopover, tagChip, tagColorOf, tagLabel, toast } from "./dom.js";

export function normalizeTag(text) {
  return String(text ?? "").trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/^-+/, "").slice(0, 31);
}

/** A palette under `anchor` to change a tag's color for the whole app. Calls onDone(colors) after saving. */
export function tagColorMenu(anchor, tag, ctx, onDone) {
  const current = tagColorOf(tag, ctx.colors);
  popover(anchor, h("div", { class: "palette" },
    h("div", { class: "palette-title" }, "Color of ", tagChip(tag, ctx.colors)),
    h("div", { class: "palette-swatches" }, TAG_PALETTE.map((color) => h("button", {
      type: "button", class: `palette-swatch${color === current ? " on" : ""}`, dataset: { color }, title: color, "aria-label": color,
      onclick: async () => {
        closePopover();
        try {
          const { tagColors } = await patch(`/api/apps/${ctx.appId}/tags`, { tag, color });
          Object.assign(ctx.colors, tagColors);
          onDone?.(ctx.colors);
        } catch (error) {
          toast(error.message, "error");
        }
      },
    }, color === current ? icon("check", 12) : null))),
    h("p", { class: "hint" }, "The color is the same everywhere in this app.")));
}

/**
 * The tag box for one key. ctx: { appId, allTags: string[], colors: { tag: color }, onColors(colors) }.
 * Returns { el, get(): string[] }.
 */
export function tagInput(initial, ctx) {
  let tags = [...initial];
  let options = [];
  let active = 0;
  const chips = h("span", { class: "tag-input-chips" });
  const input = h("input", { class: "tag-input-field", placeholder: tags.length ? "" : "Type a tag, like home or checkout", "aria-label": "Add a tag", autocomplete: "off", spellcheck: "false" });
  const list = h("div", { class: "suggestions", role: "listbox", hidden: true });
  const wrap = h("div", { class: "tag-input", onmousedown: (e) => { if (e.target === wrap || e.target === chips) { e.preventDefault(); input.focus(); } } },
    chips, h("span", { class: "suggest-wrap grow" }, input, list));

  const usage = new Map();
  for (const tag of ctx.allTags) usage.set(tag, (usage.get(tag) ?? 0) + 1);
  const known = [...new Set(ctx.allTags)];

  const redraw = () => {
    chips.replaceChildren(...tags.map((tag) => tagChip(tag, ctx.colors, h("span", { class: "tag-chip-actions" },
      h("button", { type: "button", class: "tag-mini", title: "Change color", "aria-label": `Change the color of ${tag}`,
        onclick: (e) => { e.stopPropagation(); tagColorMenu(e.currentTarget, tag, ctx, (colors) => { ctx.onColors?.(colors); redraw(); }); } }, icon("color", 11)),
      h("button", { type: "button", class: "tag-mini", title: "Remove", "aria-label": `Remove ${tag}`,
        onclick: (e) => { e.stopPropagation(); tags = tags.filter((t) => t !== tag); redraw(); input.focus(); } }, icon("close", 11))))));
    input.placeholder = tags.length ? "Add a tag…" : "Type a tag, like home or checkout";
  };
  const drawList = () => {
    const text = normalizeTag(input.value);
    const matches = known.filter((t) => !tags.includes(t) && (!text || t.includes(text)))
      .sort((a, b) => (b.startsWith(text) - a.startsWith(text)) || (usage.get(b) - usage.get(a)) || a.localeCompare(b)).slice(0, 8);
    options = matches.map((tag) => ({ tag, isNew: false }));
    if (text && !known.includes(text) && !tags.includes(text)) options.push({ tag: text, isNew: true });
    active = Math.min(active, Math.max(0, options.length - 1));
    list.hidden = !options.length || document.activeElement !== input;
    list.replaceChildren(...options.map((option, i) => h("button", {
      type: "button", role: "option", class: i === active ? "on" : "", "aria-selected": String(i === active),
      onmousedown: (e) => { e.preventDefault(); add(option.tag); },
    }, option.isNew ? [icon("plus", 12), "Create ", tagLabel(option.tag, ctx.colors)] : [tagLabel(option.tag, ctx.colors), h("span", { class: "muted small" }, `${usage.get(option.tag) ?? 0} key${usage.get(option.tag) === 1 ? "" : "s"}`)])));
  };
  const add = (raw) => {
    const tag = normalizeTag(raw);
    if (!tag) return;
    if (tags.length >= 10) return toast("A key can have up to 10 tags.", "error");
    if (!tags.includes(tag)) tags.push(tag);
    if (!known.includes(tag)) known.push(tag);
    input.value = "";
    active = 0;
    redraw();
    drawList();
  };
  input.addEventListener("focus", drawList);
  input.addEventListener("input", () => {
    if (/[,\s]$/.test(input.value)) { add(input.value); return; }
    active = 0;
    drawList();
  });
  input.addEventListener("blur", () => setTimeout(() => { list.hidden = true; if (input.value.trim()) add(input.value); }, 120));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && options.length) { e.preventDefault(); active = (active + 1) % options.length; drawList(); }
    else if (e.key === "ArrowUp" && options.length) { e.preventDefault(); active = (active - 1 + options.length) % options.length; drawList(); }
    else if (e.key === "Enter") { e.preventDefault(); if (options[active]) add(options[active].tag); else if (input.value.trim()) add(input.value); }
    else if (e.key === "Backspace" && input.value === "" && tags.length) { tags.pop(); redraw(); drawList(); }
    else if (e.key === "Escape" && !list.hidden) { e.stopPropagation(); list.hidden = true; }
  });
  redraw();
  return { el: wrap, get: () => (input.value.trim() ? [...new Set([...tags, normalizeTag(input.value)])].filter(Boolean) : [...tags]) };
}
