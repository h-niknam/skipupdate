// Checks and normalizes everything the panel saves. Messages are shown to people as-is.
import { KEY_TYPES, PLATFORMS, type KeyType, type Platform } from "./types.ts";

export class ValidationError extends Error {}

const fail = (message: string): never => {
  throw new ValidationError(message);
};

const PLURAL_CATEGORIES = ["zero", "one", "two", "few", "many", "other"];
export const SCALES = ["fit", "fill", "stretch", "center"];
export const ASSET_ID = /^[a-f0-9]{64}\.(png|jpg|webp)$/;
const MAX_TEXT = 5000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function keyName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name) || name.endsWith("_")) {
    fail("Names use capital letters, numbers and _, and start with a letter. For example HOME_TITLE.");
  }
  return name;
}

export function keyType(raw: unknown): KeyType {
  if (!KEY_TYPES.includes(raw as KeyType)) fail("Pick a type.");
  return raw as KeyType;
}

export function description(raw: unknown): string {
  if (raw == null) return "";
  if (typeof raw !== "string") fail("The description must be text.");
  const text = (raw as string).trim();
  if (text.length > 500) fail("Keep the description under 500 characters.");
  return text;
}

export function tags(raw: unknown): string[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) fail("Tags must be a list.");
  const list = [...new Set((raw as unknown[]).map((tag) => String(tag).trim().toLowerCase().replace(/\s+/g, "-")).filter(Boolean))];
  for (const tag of list) if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(tag)) fail(`“${tag}” can't be a tag. Use letters, numbers and dashes.`);
  if (list.length > 10) fail("Use at most 10 tags.");
  return list;
}

export function options(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) fail("A choice needs at least one option.");
  const list = (raw as unknown[]).map((option) => String(option).trim());
  for (const option of list) if (!/^[a-z][a-z0-9_]{0,40}$/.test(option)) fail(`“${option}” can't be an option. Use small letters, numbers and _, starting with a letter.`);
  if (new Set(list).size !== list.length) fail("Each option can appear only once.");
  if (list.length > 50) fail("Use at most 50 options.");
  return list;
}

export function language(raw: unknown): string {
  const code = typeof raw === "string" ? raw.trim() : "";
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(code)) fail(`“${code}” isn't a language code. Use codes like en, de or pt-BR.`);
  return code;
}

export function languages(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) fail("Add at least one language.");
  const list = [...new Set((raw as unknown[]).map(language))];
  if (list.length > 100) fail("Use at most 100 languages.");
  return list;
}

export function placeholdersOf(text: string): string[] {
  const names: string[] = [];
  for (const match of text.replace(/\{\{|\}\}/g, "").matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

export function normalizeColor(raw: unknown): string {
  const text = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  let hex = text.startsWith("#") ? text.slice(1) : text;
  if (/^[0-9A-F]{3}$/.test(hex)) hex = hex.split("").map((c) => c + c).join("");
  if (!/^([0-9A-F]{6}|[0-9A-F]{8})$/.test(hex)) fail(`“${text}” isn't a color. Use #RRGGBB or #RRGGBBAA.`);
  if (hex.length === 8 && hex.endsWith("FF")) hex = hex.slice(0, 6); // fully opaque: keep it short
  return `#${hex}`;
}

export type ValueContext = {
  languages: string[];
  defaultLanguage: string;
  plural: boolean;
  options: string[] | null;
  /** Overrides may set only part of a text, color or image; the rest comes from the default. */
  partial: boolean;
  assetExists: (id: string) => boolean;
};

function textValue(raw: unknown, context: ValueContext): Record<string, unknown> {
  if (!isPlainObject(raw)) fail("Text needs one entry per language.");
  const result: Record<string, unknown> = {};
  for (const [lang, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!context.languages.includes(lang)) fail(`${lang} isn't one of this app's languages.`);
    if (context.plural) {
      if (typeof entry === "string") {
        if (entry !== "") result[lang] = { other: entry };
        continue;
      }
      if (!isPlainObject(entry)) fail(`The ${lang} plural forms must be a list of forms.`);
      const forms: Record<string, string> = {};
      for (const [category, text] of Object.entries(entry as Record<string, unknown>)) {
        if (!PLURAL_CATEGORIES.includes(category)) fail(`“${category}” isn't a plural form. Use zero, one, two, few, many or other.`);
        if (typeof text !== "string") fail(`The ${lang} “${category}” form must be text.`);
        if ((text as string).length > MAX_TEXT) fail(`Keep each text under ${MAX_TEXT} characters.`);
        if (text !== "") forms[category] = text as string;
      }
      if (Object.keys(forms).length === 0) continue;
      if (!forms.other) fail(`Add the ${lang} “other” form. It's used when no other form fits.`);
      result[lang] = forms;
    } else {
      if (typeof entry !== "string") fail(`The ${lang} text must be text.`);
      if ((entry as string).length > MAX_TEXT) fail(`Keep each text under ${MAX_TEXT} characters.`);
      if (entry !== "") result[lang] = entry;
    }
  }
  if (!context.partial && result[context.defaultLanguage] === undefined) {
    fail(`Write the ${context.defaultLanguage} text. It's the fallback for every other language.`);
  }
  if (context.partial && Object.keys(result).length === 0) fail("Write the text for at least one language.");
  return result;
}

function pairValue(raw: unknown, context: ValueContext, check: (value: unknown) => string, what: string): Record<string, string> {
  if (!isPlainObject(raw)) fail(`The ${what} needs a light value, and optionally a dark one.`);
  const input = raw as Record<string, unknown>;
  const result: Record<string, string> = {};
  for (const mode of ["light", "dark"]) {
    if (input[mode] != null && input[mode] !== "") result[mode] = check(input[mode]);
  }
  for (const extra of Object.keys(input)) if (extra !== "light" && extra !== "dark") fail(`Unknown ${what} part: ${extra}.`);
  if (!context.partial && !result.light) fail(`Set the light ${what}. Dark is optional and falls back to light.`);
  if (context.partial && Object.keys(result).length === 0) fail(`Set at least the light or the dark ${what}.`);
  return result;
}

/** Returns the value in its stored form, or throws a ValidationError with a friendly message. */
export function value(type: KeyType, raw: unknown, context: ValueContext): unknown {
  switch (type) {
    case "text":
      return textValue(raw, context);
    case "string": {
      if (typeof raw !== "string") fail("The value must be text.");
      if ((raw as string).length > MAX_TEXT) fail(`Keep the text under ${MAX_TEXT} characters.`);
      return raw;
    }
    case "url": {
      const text = typeof raw === "string" ? raw.trim() : "";
      try {
        const url = new URL(text);
        if (!/^[a-z][a-z0-9+.-]*:$/.test(url.protocol)) throw new Error();
      } catch {
        fail(`“${text}” isn't a full URL. For example https://example.com/terms or myapp://home.`);
      }
      return text;
    }
    case "bool":
      if (typeof raw !== "boolean") fail("A flag is on or off.");
      return raw;
    case "int": {
      const number = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
      if (typeof number !== "number" || !Number.isSafeInteger(number)) fail("Use a whole number, like 5 or -2.");
      return number;
    }
    case "float": {
      const number = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
      if (typeof number !== "number" || !Number.isFinite(number)) fail("Use a number, like 1.5.");
      return number;
    }
    case "color":
      return pairValue(raw, context, normalizeColor, "color");
    case "size": {
      if (raw === "fill" || raw === "wrap") return raw;
      const number = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
      if (typeof number !== "number" || !Number.isFinite(number) || number < 0 || number > 100000) {
        fail("A size is a number of points (0 or more), Fill or Wrap.");
      }
      return Math.round((number as number) * 100) / 100;
    }
    case "scale":
      if (!SCALES.includes(raw as string)) fail("Pick Fit, Fill, Stretch or Center.");
      return raw;
    case "enum":
      if (typeof raw !== "string" || !(context.options ?? []).includes(raw)) fail("Pick one of the options.");
      return raw;
    case "image":
      return pairValue(raw, context, (id) => {
        if (typeof id !== "string" || !ASSET_ID.test(id) || !context.assetExists(id)) fail("That image isn't uploaded to this app.");
        return id as string;
      }, "image");
  }
}

export type Conditions = {
  platforms: Platform[];
  minVersion: string | null;
  maxVersion: string | null;
  minBuild: string | null;
  maxBuild: string | null;
  countries: string[];
  rollout: number | null;
};

/** Colors people can give a tag in the panel. */
export const TAG_COLORS = ["gray", "red", "orange", "amber", "green", "teal", "cyan", "blue", "indigo", "purple", "pink"];

export function tagColor(raw: unknown): string {
  if (!TAG_COLORS.includes(raw as string)) fail(`Pick one of these colors: ${TAG_COLORS.join(", ")}.`);
  return raw as string;
}

function countryList(raw: unknown): string[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) fail("Countries must be a list.");
  const list = [...new Set((raw as unknown[]).map((code) => String(code).trim().toUpperCase()))].sort();
  for (const code of list) if (!/^[A-Z]{2}$/.test(code)) fail(`“${code}” isn't a country code. Use two letters, like DE or US.`);
  if (list.length > 250) fail("That's more countries than there are.");
  return list;
}

/** A percentage of users from 0.01 to 100. 100 means everyone, which is the same as no rollout. */
function rolloutPercent(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const number = typeof raw === "string" ? Number(raw) : raw;
  if (typeof number !== "number" || !Number.isFinite(number) || number <= 0 || number > 100) {
    fail("The share of users is a percentage from 0.01 to 100.");
  }
  const percent = Math.round((number as number) * 100) / 100;
  if (percent === 0) fail("The share of users is a percentage from 0.01 to 100.");
  return percent >= 100 ? null : percent;
}

function versionText(raw: unknown, what: string): string | null {
  if (raw == null || raw === "") return null;
  const text = String(raw).trim();
  if (!/^\d+(\.\d+){0,3}$/.test(text)) fail(`“${text}” isn't a ${what}. Use numbers and dots, like 2.4 or 2.4.1.`);
  return text;
}

export function conditions(raw: unknown, compare: (a: string, b: string) => number): Conditions {
  if (!isPlainObject(raw)) fail("Missing the conditions.");
  const input = raw as Record<string, unknown>;
  const platforms = Array.isArray(input.platforms) ? [...new Set(input.platforms as unknown[])] : [];
  for (const platform of platforms) if (!PLATFORMS.includes(platform as Platform)) fail(`Unknown platform: ${String(platform)}.`);
  const result: Conditions = {
    platforms: PLATFORMS.filter((p) => platforms.includes(p)),
    minVersion: versionText(input.minVersion, "version"),
    maxVersion: versionText(input.maxVersion, "version"),
    minBuild: versionText(input.minBuild, "build number"),
    maxBuild: versionText(input.maxBuild, "build number"),
    countries: countryList(input.countries),
    rollout: rolloutPercent(input.rollout),
  };
  if (result.platforms.length === PLATFORMS.length) result.platforms = []; // all of them = no condition
  if (result.minVersion && result.maxVersion && compare(result.minVersion, result.maxVersion) > 0) fail("The first version must not be after the last one.");
  if (result.minBuild && result.maxBuild && compare(result.minBuild, result.maxBuild) > 0) fail("The first build must not be after the last one.");
  if (!result.platforms.length && !result.minVersion && !result.maxVersion && !result.minBuild && !result.maxBuild &&
      !result.countries.length && result.rollout == null) {
    fail("Choose who gets this value: platforms, app versions, builds, countries or a share of users. To change it for everyone, change the default value instead.");
  }
  return result;
}
