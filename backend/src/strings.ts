// Import and export of translated texts: SkipUpdate JSON, iOS .strings, .stringsdict and .xcstrings, Android
// strings.xml, XLIFF 1.2, Flutter ARB, and a table with a column per language (CSV or Excel).
//
// SkipUpdate placeholders are named ({name}, plurals use {count}; {{ and }} are literal braces). iOS and Android
// use printf-style ones, so those exports turn {name} into %1$@ / %1$s (numbered by first appearance) and {count}
// into %lld / %d, and imports turn them back ({arg1}, {arg2}, … and {count} in plurals). JSON, XLIFF, ARB, CSV
// and Excel keep {name} as it is.

import { decodeEntities, descendants, elements, escapeAttribute, escapeXml, localName, parseXml, textContent, xmlComment, XmlError, type XmlElement } from "./xml.ts";
import { readXlsx, xlsxFiles, XlsxError, type SheetRow } from "./xlsx.ts";
import { zip, ZipError, type ZipFile } from "./zip.ts";

export const FORMATS = ["json", "strings", "stringsdict", "xcstrings", "android", "xliff", "arb", "csv", "xlsx"] as const;
export type Format = (typeof FORMATS)[number];

/** Formats whose file holds one language. Exported for every language at once, they come as a .zip. */
export const PER_LANGUAGE_FORMATS: readonly Format[] = ["strings", "stringsdict", "android", "xliff", "arb"];

export const PLURAL_CATEGORIES = ["zero", "one", "two", "few", "many", "other"];

/** One text key: per language, a string or plural forms. */
export type TextEntry = { plural: boolean; values: Record<string, string | Record<string, string>> };
export type TextKey = TextEntry & { name: string; description: string; tags?: string[] };

export type ExportOptions = {
  /** The language of a one-language file. null: every language (a .zip for the one-language formats). */
  language: string | null;
  /** The app's languages in the order to use, main language first: the columns of CSV and Excel, the files of a .zip. */
  languages: string[];
  defaultLanguage: string;
};

export type ExportedFile = { filename: string; contentType: string; body: Uint8Array | string };

type Value = TextEntry["values"][string];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// ---------- placeholders ----------

/** {name} → %1$@ (iOS) or %1$s (Android); {count} → %lld / %d in plurals. Literal % becomes %%. */
export function toPrintf(text: string, style: "ios" | "android", plural: boolean): string {
  const order: string[] = [];
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const rest = text.slice(i);
    if (rest.startsWith("{{")) { out += "{"; i++; continue; }
    if (rest.startsWith("}}")) { out += "}"; i++; continue; }
    const match = rest.match(/^\{([A-Za-z_][A-Za-z0-9_]*)\}/);
    if (match) {
      const name = match[1];
      if (plural && name === "count") out += style === "ios" ? "%lld" : "%d";
      else {
        if (!order.includes(name)) order.push(name);
        out += `%${order.indexOf(name) + 1}$${style === "ios" ? "@" : "s"}`;
      }
      i += match[0].length - 1;
      continue;
    }
    out += text[i] === "%" ? "%%" : text[i];
  }
  return out;
}

/** The reverse: printf placeholders → {arg1}, {arg2}…; integer ones in plurals → {count}. Braces are escaped. */
export function fromPrintf(text: string, plural: boolean): string {
  let next = 1;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const rest = text.slice(i);
    if (rest.startsWith("%%")) { out += "%"; i++; continue; }
    const match = rest.match(/^%(?:(\d+)\$)?(@|s|lld|ld|d|i|u|(?:\.\d+)?f)/);
    if (match) {
      const isInteger = ["lld", "ld", "d", "i", "u"].includes(match[2]);
      if (plural && isInteger) out += "{count}";
      else out += `{arg${match[1] ? Number(match[1]) : next++}}`;
      i += match[0].length - 1;
      continue;
    }
    out += text[i] === "{" ? "{{" : text[i] === "}" ? "}}" : text[i];
  }
  return out;
}

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/y;

/** The {name} placeholders of a text, in order of first appearance. */
function placeholderNames(text: string): string[] {
  const names: string[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith("{{", i) || text.startsWith("}}", i)) { i++; continue; }
    PLACEHOLDER.lastIndex = i;
    const match = PLACEHOLDER.exec(text);
    if (match) {
      if (!names.includes(match[1])) names.push(match[1]);
      i = PLACEHOLDER.lastIndex - 1;
    }
  }
  return names;
}

// ---------- languages ----------

/** BCP 47 casing with dashes: "pt_br" → "pt-BR", "zh-hant" → "zh-Hant". */
function normalizeLanguage(code: string): string {
  const [first, ...rest] = code.trim().replace(/_/g, "-").split("-");
  return [
    first.toLowerCase(),
    ...rest.map((part) => (part.length === 2 ? part.toUpperCase() : part.length === 4 ? part[0].toUpperCase() + part.slice(1).toLowerCase() : part)),
  ].join("-");
}

/** The CLDR plural forms a language uses, so translators get a row or unit for each one. */
function pluralCategories(language: string): string[] {
  try {
    return new Intl.PluralRules(language).resolvedOptions().pluralCategories;
  } catch {
    return ["one", "other"];
  }
}

/** Android resource folders: "de" → values-de, "pt-BR" → values-pt-rBR, "zh-Hans" → values-b+zh+Hans. */
function androidFolder(language: string, defaultLanguage: string): string {
  if (language === defaultLanguage) return "values";
  const [first, ...rest] = language.split("-");
  if (/^[a-z]{2}$/.test(first) && rest.length === 0) return `values-${first}`;
  if (/^[a-z]{2}$/.test(first) && rest.length === 1 && /^[A-Za-z]{2}$/.test(rest[0])) return `values-${first}-r${rest[0].toUpperCase()}`;
  return `values-b+${[first, ...rest].join("+")}`;
}

/** Flutter writes locales with underscores: app_pt_BR.arb, "@@locale": "pt_BR". */
const arbLocale = (language: string) => language.replace(/-/g, "_");

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Guesses the language of a one-language file from its name or folders: de.strings, de.lproj/…, values-de/…,
 * values-pt-rBR/…, values-b+zh+Hans/…, strings-de.json, app_de.arb, Localizable_de.xliff. Only returns one of
 * `languages`; null when nothing fits (values/ and Base.lproj don't say which language they are).
 */
export function languageFromFilename(filename: string, languages: string[]): string | null {
  const folders = filename.replace(/\\/g, "/").split("/").filter(Boolean);
  const file = folders.pop();
  if (!file) return null;
  // The file name (without its extension) first, then the folders from the inside out.
  const parts = [file.replace(/\.[^.]*$/, ""), ...folders.reverse()].map((part) => part
    .replace(/^values-b\+(.+)$/i, (_, tag: string) => `values-${tag.replace(/\+/g, "-")}`)
    .replace(/^(values-[a-z]{2,3})-r([a-z]{2})(?=-|$)/i, "$1-$2"));
  for (const part of parts) {
    let best: { language: string; at: number } | null = null;
    for (const language of languages) {
      // The code as a word of its own, with - or _ between its parts.
      const pattern = new RegExp(`(?:^|[^A-Za-z0-9])(${language.split("-").map(escapeRegExp).join("[-_]")})(?![A-Za-z0-9])`, "gi");
      for (const match of part.matchAll(pattern)) {
        const at = match.index + match[0].length - match[1].length;
        // The most specific code wins (pt-BR over pt), then the last one in the name.
        if (!best || language.length > best.language.length || (language.length === best.language.length && at > best.at)) best = { language, at };
      }
    }
    if (best) return best.language;
  }
  return null;
}

/** The format of a file, from its extension (and, for .json and .xml, its first bytes). */
export function detectFormat(filename: string, firstBytes: Uint8Array): Format | null {
  const extension = /\.([A-Za-z0-9]+)$/.exec(filename.trim())?.[1].toLowerCase();
  switch (extension) {
    case "json": {
      const head = decodeText(firstBytes);
      if (/"sourceLanguage"\s*:/.test(head) && /"strings"\s*:/.test(head)) return "xcstrings";
      if (/"@@locale"\s*:|"@[A-Za-z_][A-Za-z0-9_]*"\s*:\s*\{/.test(head)) return "arb";
      return "json";
    }
    case "xcstrings": return "xcstrings";
    case "arb": return "arb";
    case "strings": return "strings";
    case "stringsdict": return "stringsdict";
    case "xml": return /<xliff[\s>]/.test(decodeText(firstBytes)) ? "xliff" : "android";
    case "xliff": case "xlf": return "xliff";
    case "csv": case "tsv": return "csv";
    case "xlsx": return "xlsx";
    default: return null;
  }
}

// ---------- export ----------

const formsOf = (value: Value | undefined): Record<string, string> => (value === undefined ? {} : typeof value === "string" ? { other: value } : value);
const plainText = (value: Value | undefined): string => (value === undefined ? "" : typeof value === "string" ? value : value.other ?? "");

function iosEscape(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "\\t");
}

function androidEscape(text: string): string {
  let escaped = text
    .replace(/\\/g, "\\\\")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, '\\"').replace(/'/g, "\\'")
    .replace(/\n/g, "\\n").replace(/\t/g, "\\t");
  if (/^[@?]/.test(escaped)) escaped = `\\${escaped}`;
  return escaped;
}

function exportJson(keys: TextKey[], language: string | null): string {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (language) {
      const value = key.values[language];
      if (value !== undefined) out[key.name] = value;
    } else out[key.name] = key.values;
  }
  return JSON.stringify(out, null, 2) + "\n";
}

function exportStrings(keys: TextKey[], language: string): string {
  const lines = [`/* Exported from SkipUpdate (${language}). Plural texts are in the .stringsdict file. */`, ""];
  for (const key of keys) {
    const value = key.values[language];
    if (typeof value !== "string") continue;
    if (key.description) lines.push(`/* ${key.description.replace(/\*\//g, "* /")} */`);
    lines.push(`"${key.name}" = "${iosEscape(toPrintf(value, "ios", false))}";`, "");
  }
  return lines.join("\n");
}

/** iOS plurals: a plist with NSStringLocalizedFormatKey "%#@count@" and a plural rule for "count". */
function exportStringsdict(keys: TextKey[], language: string): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
  ];
  for (const key of keys) {
    const value = key.values[language];
    if (!key.plural || value === undefined) continue;
    const forms = formsOf(value);
    if (key.description) lines.push(`\t<!-- ${xmlComment(key.description)} -->`);
    lines.push(
      `\t<key>${escapeXml(key.name)}</key>`,
      "\t<dict>",
      "\t\t<key>NSStringLocalizedFormatKey</key>",
      "\t\t<string>%#@count@</string>",
      "\t\t<key>count</key>",
      "\t\t<dict>",
      "\t\t\t<key>NSStringFormatSpecTypeKey</key>",
      "\t\t\t<string>NSStringPluralRuleType</string>",
      "\t\t\t<key>NSStringFormatValueTypeKey</key>",
      "\t\t\t<string>lld</string>",
    );
    for (const category of PLURAL_CATEGORIES) {
      if (forms[category] !== undefined) lines.push(`\t\t\t<key>${category}</key>`, `\t\t\t<string>${escapeXml(toPrintf(forms[category], "ios", true))}</string>`);
    }
    lines.push("\t\t</dict>", "\t</dict>");
  }
  lines.push("</dict>", "</plist>", "");
  return lines.join("\n");
}

function exportXcstrings(keys: TextKey[], defaultLanguage: string): string {
  const strings: Record<string, unknown> = {};
  for (const key of keys) {
    const localizations: Record<string, unknown> = {};
    for (const [lang, value] of Object.entries(key.values)) {
      if (typeof value === "string") {
        localizations[lang] = { stringUnit: { state: "translated", value: toPrintf(value, "ios", false) } };
      } else {
        const plural: Record<string, unknown> = {};
        for (const [category, text] of Object.entries(value)) plural[category] = { stringUnit: { state: "translated", value: toPrintf(text, "ios", true) } };
        localizations[lang] = { variations: { plural } };
      }
    }
    strings[key.name] = { ...(key.description ? { comment: key.description } : {}), extractionState: "manual", localizations };
  }
  return JSON.stringify({ sourceLanguage: defaultLanguage, strings, version: "1.0" }, null, 2) + "\n";
}

/** Android strings.xml: names in lower case, as Android expects. */
function exportAndroid(keys: TextKey[], language: string): string {
  const lines = ['<?xml version="1.0" encoding="utf-8"?>', `<!-- Exported from SkipUpdate (${language}) -->`, "<resources>"];
  for (const key of keys) {
    const value = key.values[language];
    if (value === undefined) continue;
    const name = key.name.toLowerCase();
    if (key.description) lines.push(`    <!-- ${xmlComment(key.description)} -->`);
    if (typeof value === "string") {
      lines.push(`    <string name="${name}">${androidEscape(toPrintf(value, "android", false))}</string>`);
    } else {
      lines.push(`    <plurals name="${name}">`);
      for (const category of PLURAL_CATEGORIES) {
        if (value[category] !== undefined) lines.push(`        <item quantity="${category}">${androidEscape(toPrintf(value[category], "android", true))}</item>`);
      }
      lines.push("    </plurals>");
    }
  }
  lines.push("</resources>", "");
  return lines.join("\n");
}

/**
 * XLIFF 1.2 for one target language. Plural keys get a unit per form ("CART_COUNT:one"), covering the forms
 * either language has plus the ones the target language needs; a form the source lacks shows its "other" text.
 */
function exportXliff(keys: TextKey[], language: string, sourceLanguage: string): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<xliff xmlns="urn:oasis:names:tc:xliff:document:1.2" version="1.2">',
    `  <file source-language="${escapeAttribute(sourceLanguage)}" target-language="${escapeAttribute(language)}" datatype="plaintext" original="SkipUpdate">`,
    "    <body>",
  ];
  const unit = (id: string, source: string, target: string | undefined, note: string) => {
    lines.push(`      <trans-unit id="${escapeAttribute(id)}" xml:space="preserve">`, `        <source>${escapeXml(source)}</source>`);
    if (target) lines.push(`        <target state="translated">${escapeXml(target)}</target>`);
    if (note) lines.push(`        <note>${escapeXml(note)}</note>`);
    lines.push("      </trans-unit>");
  };
  const needed = pluralCategories(language);
  for (const key of keys) {
    const source = key.values[sourceLanguage];
    const target = key.values[language];
    if (!key.plural) {
      unit(key.name, plainText(source), target === undefined ? undefined : plainText(target), key.description);
      continue;
    }
    const sourceForms = formsOf(source);
    const targetForms = formsOf(target);
    for (const form of PLURAL_CATEGORIES) {
      if (!needed.includes(form) && sourceForms[form] === undefined && targetForms[form] === undefined) continue;
      unit(`${key.name}:${form}`, sourceForms[form] ?? sourceForms.other ?? "", targetForms[form], key.description);
    }
  }
  lines.push("    </body>", "  </file>", "</xliff>", "");
  return lines.join("\n");
}

// Words Dart doesn't allow as names, so Flutter can't generate a getter called that.
const DART_RESERVED = new Set("assert break case catch class const continue default do else enum extends false final finally for if in is new null rethrow return super switch this throw true try var void while with".split(" "));

/** HOME_TITLE → homeTitle */
function arbName(key: string): string {
  const name = key.toLowerCase().split("_").filter(Boolean).map((part, i) => (i === 0 ? part : part[0].toUpperCase() + part.slice(1))).join("");
  return DART_RESERVED.has(name) ? `${name}Text` : name;
}

/** homeTitle → HOME_TITLE (used when a file has no "x-key"). */
const keyFromArbName = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();

/** Flutter ARB: lowerCamelCase names, "x-key" keeps the SkipUpdate name, plurals as ICU messages. */
function exportArb(keys: TextKey[], language: string): string {
  const out: Record<string, unknown> = { "@@locale": arbLocale(language) };
  const used = new Set<string>();
  for (const key of keys) {
    const value = key.values[language];
    if (value === undefined) continue;
    let name = arbName(key.name);
    for (let n = 2; used.has(name); n++) name = `${arbName(key.name)}${n}`;
    used.add(name);
    let names: string[];
    if (key.plural || typeof value !== "string") {
      const forms = formsOf(value);
      const categories = PLURAL_CATEGORIES.filter((category) => forms[category] !== undefined);
      out[name] = `{count, plural, ${categories.map((category) => `${category}{${forms[category]}}`).join(" ")}}`;
      names = ["count", ...categories.flatMap((category) => placeholderNames(forms[category]))];
    } else {
      out[name] = value;
      names = placeholderNames(value);
    }
    const meta: Record<string, unknown> = {};
    if (key.description) meta.description = key.description;
    meta["x-key"] = key.name;
    if (names.length) {
      meta.placeholders = Object.fromEntries([...new Set(names)].map((placeholder) => [placeholder, key.plural && placeholder === "count" ? { type: "int" } : {}]));
    }
    out[`@${name}`] = meta;
  }
  return JSON.stringify(out, null, 2) + "\n";
}

/**
 * The table for CSV and Excel: Key, Form, Description, Tags, then a column per language. A plural key takes one
 * row per form: the forms any language has, plus the ones the languages' plural rules use.
 */
function tableRows(keys: TextKey[], languages: string[]): string[][] {
  const rows = [["Key", "Form", "Description", "Tags", ...languages]];
  const used = new Set(languages.flatMap(pluralCategories));
  for (const key of keys) {
    const about = [key.description ?? "", (key.tags ?? []).join(", ")];
    if (!key.plural) {
      rows.push([key.name, "", ...about, ...languages.map((language) => plainText(key.values[language]))]);
      continue;
    }
    const forms = languages.map((language) => formsOf(key.values[language]));
    for (const category of PLURAL_CATEGORIES) {
      if (!used.has(category) && forms.every((f) => f[category] === undefined)) continue;
      rows.push([key.name, category, ...about, ...forms.map((f) => f[category] ?? "")]);
    }
  }
  return rows;
}

/** Excel column widths (in widths of the digit 0), from the longest line in each column. */
function columnWidths(rows: string[][]): number[] {
  const limits = [[12, 40], [8, 10], [16, 50], [10, 30]];
  // Capitals are wider than digits; CJK characters and emoji take about two.
  const width = (line: string) => [...line].reduce((sum, c) => sum + (c.codePointAt(0)! >= 0x2e80 ? 2 : /[A-Z]/.test(c) ? 1.3 : 1), 0);
  return (rows[0] ?? []).map((_, column) => {
    const [min, max] = limits[column] ?? [20, 60];
    let longest = 0;
    for (const row of rows) for (const line of (row[column] ?? "").split("\n")) longest = Math.max(longest, width(line));
    return Math.min(max, Math.max(min, Math.ceil(longest) + 2));
  });
}

/** RFC 4180, with a byte order mark so Excel reads it as UTF-8. */
function exportCsv(rows: string[][]): string {
  const field = (text: string) => (/[",\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  return "\uFEFF" + rows.map((row) => row.map(field).join(",")).join("\r\n") + "\r\n";
}

type PerLanguageFormat = "strings" | "stringsdict" | "android" | "xliff" | "arb";
type TextFile = { filename: string; contentType: string; body: string };
type Built = TextFile | { filename: string; contentType: string; files: ZipFile[] };

const ZIP_NAMES: Record<PerLanguageFormat, string> = {
  strings: "ios-strings.zip", stringsdict: "ios-stringsdict.zip", android: "android-strings.zip", xliff: "xliff.zip", arb: "flutter-arb.zip",
};

function languageFile(keys: TextKey[], format: PerLanguageFormat, language: string, defaultLanguage: string): TextFile {
  switch (format) {
    case "strings": return { filename: `${language}.strings`, contentType: "text/plain; charset=utf-8", body: exportStrings(keys, language) };
    case "stringsdict": return { filename: `${language}.stringsdict`, contentType: "application/x-plist; charset=utf-8", body: exportStringsdict(keys, language) };
    case "android": return { filename: `strings-${language}.xml`, contentType: "application/xml; charset=utf-8", body: exportAndroid(keys, language) };
    case "xliff": return { filename: `${language}.xliff`, contentType: "application/xliff+xml; charset=utf-8", body: exportXliff(keys, language, defaultLanguage) };
    case "arb": return { filename: `app_${arbLocale(language)}.arb`, contentType: "application/json; charset=utf-8", body: exportArb(keys, language) };
  }
}

/** A language's files inside the .zip, in the folders each platform expects. */
function zipEntries(keys: TextKey[], format: PerLanguageFormat, language: string, defaultLanguage: string): ZipFile[] {
  const file = languageFile(keys, format, language, defaultLanguage);
  switch (format) {
    case "strings": {
      const files = [{ name: `${language}.lproj/Localizable.strings`, data: file.body }];
      if (keys.some((key) => key.plural && key.values[language] !== undefined)) {
        files.push({ name: `${language}.lproj/Localizable.stringsdict`, data: exportStringsdict(keys, language) });
      }
      return files;
    }
    case "stringsdict": return [{ name: `${language}.lproj/Localizable.stringsdict`, data: file.body }];
    case "android": return [{ name: `${androidFolder(language, defaultLanguage)}/strings.xml`, data: file.body }];
    default: return [{ name: file.filename, data: file.body }];
  }
}

function build(keys: TextKey[], format: Format, options: ExportOptions): Built {
  const sorted = [...keys].sort((a, b) => (a.name < b.name ? -1 : 1));
  const { language, languages, defaultLanguage } = options;
  switch (format) {
    case "json":
      return { filename: `strings-${language ?? "all"}.json`, contentType: "application/json", body: exportJson(sorted, language) };
    case "xcstrings":
      return { filename: "Localizable.xcstrings", contentType: "application/json", body: exportXcstrings(sorted, defaultLanguage) };
    case "csv":
      return { filename: "translations.csv", contentType: "text/csv; charset=utf-8", body: exportCsv(tableRows(sorted, languages)) };
    case "xlsx": {
      const rows = tableRows(sorted, languages);
      return { filename: "translations.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", files: xlsxFiles("Translations", rows, columnWidths(rows)) };
    }
  }
  if (language) return languageFile(sorted, format, language, defaultLanguage);
  return { filename: ZIP_NAMES[format], contentType: "application/zip", files: languages.flatMap((lang) => zipEntries(sorted, format, lang, defaultLanguage)) };
}

async function exportAsync(keys: TextKey[], format: Format, options: ExportOptions): Promise<ExportedFile> {
  const built = build(keys, format, options);
  if (!("files" in built)) return built;
  return { filename: built.filename, contentType: built.contentType, body: await zip(built.files) };
}

/** Builds the file to download: text, or bytes for Excel and for .zip files (one-language formats with `language: null`). */
export function exportTexts(keys: TextKey[], format: Format, options: ExportOptions): Promise<ExportedFile> {
  return exportAsync(keys, format, options);
}

// ---------- import ----------

export class ImportError extends Error {}

/** Collects parsed texts. Plural forms come out in CLDR order, so unchanged texts compare equal. */
function collector() {
  const result = new Map<string, TextEntry>();
  const entry = (name: string) => {
    let found = result.get(name);
    if (!found) {
      found = { plural: false, values: {} };
      result.set(name, found);
    }
    return found;
  };
  return {
    /** A whole value. A text for a key that already has forms in that language becomes its "other" form. */
    put(name: string, language: string, value: Value) {
      if (language === "__proto__") return;
      const found = entry(name);
      const current = found.values[language];
      if (typeof value === "string" && typeof current === "object") current.other ??= value;
      else found.values[language] = value;
      if (typeof value !== "string") found.plural = true;
    },
    form(name: string, language: string, category: string, text: string) {
      if (language === "__proto__") return;
      const found = entry(name);
      const current = found.values[language];
      const forms = typeof current === "object" ? current : typeof current === "string" ? { other: current } : {};
      forms[category] = text;
      found.values[language] = forms;
      found.plural = true;
    },
    done(): Map<string, TextEntry> {
      for (const found of result.values()) {
        for (const [language, value] of Object.entries(found.values)) {
          if (typeof value !== "object") continue;
          const order = [...PLURAL_CATEGORIES, ...Object.keys(value).filter((category) => !PLURAL_CATEGORIES.includes(category))];
          found.values[language] = Object.fromEntries(order.filter((category) => value[category] !== undefined).map((category) => [category, value[category]]));
        }
      }
      return result;
    },
  };
}

type Texts = ReturnType<typeof collector>;

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const utf8Lenient = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true });

function utf16(bytes: Uint8Array, littleEndian: boolean): string {
  const units = new Uint16Array(bytes.length >> 1);
  for (let i = 0; i < units.length; i++) units[i] = littleEndian ? bytes[2 * i] | (bytes[2 * i + 1] << 8) : (bytes[2 * i] << 8) | bytes[2 * i + 1];
  let out = "";
  for (let i = 0; i < units.length; i += 4096) out += String.fromCharCode(...units.subarray(i, i + 4096));
  return out;
}

/**
 * UTF-8 (a byte order mark is dropped), or UTF-16 when the file starts with one (Xcode often saves .strings so).
 * `notUtf8` is the message for anything else; without it, bad bytes become U+FFFD.
 */
function decodeText(bytes: Uint8Array, notUtf8?: string): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return utf16(bytes.subarray(2), true);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return utf16(bytes.subarray(2), false);
  // UTF-16 without a byte order mark shows as text with every other byte zero.
  if (bytes.length >= 4 && bytes[0] !== 0 && bytes[1] === 0 && bytes[2] !== 0 && bytes[3] === 0) return utf16(bytes, true);
  if (bytes.length >= 4 && bytes[0] === 0 && bytes[1] !== 0 && bytes[2] === 0 && bytes[3] !== 0) return utf16(bytes, false);
  const text = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  if (notUtf8 === undefined) return utf8Lenient.decode(text);
  try {
    return utf8.decode(text);
  } catch {
    throw new ImportError(notUtf8);
  }
}

function parseJson(text: string, message: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ImportError(message);
  }
}

function parseXmlFile(text: string, message: string): XmlElement {
  try {
    return parseXml(text);
  } catch (error) {
    if (error instanceof XmlError) throw new ImportError(message);
    throw error;
  }
}

function parseIosStrings(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  const skip = () => {
    for (;;) {
      while (i < body.length && /\s/.test(body[i])) i++;
      if (body.startsWith("/*", i)) {
        const end = body.indexOf("*/", i + 2);
        i = end < 0 ? body.length : end + 2;
      } else if (body.startsWith("//", i)) {
        const end = body.indexOf("\n", i);
        i = end < 0 ? body.length : end + 1;
      } else return;
    }
  };
  const readString = (): string => {
    if (body[i] !== '"') {
      const match = body.slice(i).match(/^[A-Za-z0-9_.-]+/);
      if (!match) throw new ImportError(`Couldn't read the .strings file near “${body.slice(i, i + 20)}”.`);
      i += match[0].length;
      return match[0];
    }
    i++;
    let text = "";
    while (i < body.length && body[i] !== '"') {
      if (body[i] === "\\") {
        const next = body[i + 1];
        if (next === "n") text += "\n";
        else if (next === "t") text += "\t";
        else if (next === "r") text += "\r";
        else if (next === "U" || next === "u") {
          text += String.fromCharCode(Number.parseInt(body.slice(i + 2, i + 6), 16));
          i += 4;
        } else text += next;
        i += 2;
      } else text += body[i++];
    }
    if (body[i] !== '"') throw new ImportError("A text in the .strings file isn't closed with a quote.");
    i++;
    return text;
  };
  skip();
  while (i < body.length) {
    const key = readString();
    skip();
    if (body[i] !== "=") throw new ImportError(`Expected = after "${key}" in the .strings file.`);
    i++;
    skip();
    const value = readString();
    skip();
    if (body[i] === ";") i++;
    out[key] = value;
    skip();
  }
  return out;
}

function androidUnescape(raw: string): string {
  // CDATA first (it looks like a tag), then drop inline tags like <b>, then decode entities.
  const withoutCdata = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner: string) =>
    inner.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
  );
  let text = decodeEntities(withoutCdata.replace(/<[^>]+>/g, "")).trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1);
  else text = text.replace(/\s+/g, " ");
  return text.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, c: string) =>
    c.length === 5 ? String.fromCharCode(Number.parseInt(c.slice(1), 16)) : c === "n" ? "\n" : c === "t" ? "\t" : c,
  );
}

function parseAndroid(body: string): Record<string, string | Record<string, string>> {
  if (!body.includes("<resources")) throw new ImportError("This isn't an Android strings.xml file (no <resources>).");
  const out: Record<string, string | Record<string, string>> = {};
  const content = body.replace(/<!--[\s\S]*?-->/g, "");
  for (const match of content.matchAll(/<string\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/string>)/g)) {
    const attrs = match[1];
    if (/translatable\s*=\s*"false"/.test(attrs)) continue;
    const name = attrs.match(/name\s*=\s*"([^"]+)"/)?.[1];
    if (name) out[name.toUpperCase()] = androidUnescape(match[2] ?? "");
  }
  for (const match of content.matchAll(/<plurals\s+([^>]*?)>([\s\S]*?)<\/plurals>/g)) {
    const name = match[1].match(/name\s*=\s*"([^"]+)"/)?.[1];
    if (!name) continue;
    const forms: Record<string, string> = {};
    for (const item of match[2].matchAll(/<item\s+quantity\s*=\s*"(\w+)"\s*>([\s\S]*?)<\/item>/g)) {
      if (PLURAL_CATEGORIES.includes(item[1])) forms[item[1]] = androidUnescape(item[2]);
    }
    out[name.toUpperCase()] = forms;
  }
  return out;
}

function importJson(text: string, language: string | null, texts: Texts) {
  const needLanguage = () => {
    if (!language) throw new ImportError("Pick the language of this file.");
    return language;
  };
  const data = parseJson(text, "This isn't valid JSON.");
  if (!isObject(data)) throw new ImportError("The JSON must be an object like { \"HOME_TITLE\": \"Welcome\" }.");
  for (const [name, value] of Object.entries(data)) {
    if (typeof value === "string") texts.put(name, needLanguage(), value);
    else if (isObject(value) && Object.keys(value).length && Object.keys(value).every((k) => PLURAL_CATEGORIES.includes(k)) && language) {
      texts.put(name, language, Object.fromEntries(Object.entries(value).map(([k, v]) => [k, String(v)])));
    } else if (isObject(value)) {
      for (const [lang, entry] of Object.entries(value)) {
        if (typeof entry === "string") texts.put(name, lang, entry);
        else if (isObject(entry)) texts.put(name, lang, Object.fromEntries(Object.entries(entry).map(([k, v]) => [k, String(v)])));
      }
    }
  }
}

function importXcstrings(text: string, texts: Texts) {
  const data = parseJson(text, "This isn't a valid .xcstrings file.");
  const strings = isObject(data) && isObject(data.strings) ? data.strings : null;
  if (!strings) throw new ImportError("This isn't a String Catalog (.xcstrings) file.");
  for (const [name, entry] of Object.entries(strings)) {
    const localizations = isObject(entry) && isObject(entry.localizations) ? entry.localizations : {};
    for (const [lang, loc] of Object.entries(localizations)) {
      if (!isObject(loc)) continue;
      const unit = isObject(loc.stringUnit) ? loc.stringUnit : null;
      const plural = isObject(loc.variations) && isObject(loc.variations.plural) ? loc.variations.plural : null;
      if (unit && typeof unit.value === "string") texts.put(name, lang, fromPrintf(unit.value, false));
      else if (plural) {
        const forms: Record<string, string> = {};
        for (const [category, variant] of Object.entries(plural)) {
          const value = isObject(variant) && isObject(variant.stringUnit) ? variant.stringUnit.value : undefined;
          if (typeof value === "string" && PLURAL_CATEGORIES.includes(category)) forms[category] = fromPrintf(value, true);
        }
        if (Object.keys(forms).length) texts.put(name, lang, forms);
      }
    }
  }
}

function plistValue(element: XmlElement, depth = 0): unknown {
  if (depth > 20) return null;
  switch (localName(element.name)) {
    case "dict": {
      const out: Record<string, unknown> = {};
      let key: string | null = null;
      for (const child of elements(element)) {
        if (child.name === "key") key = textContent(child);
        else if (key !== null) {
          if (key !== "__proto__") out[key] = plistValue(child, depth + 1);
          key = null;
        }
      }
      return out;
    }
    case "array": return elements(element).map((child) => plistValue(child, depth + 1));
    case "true": return true;
    case "false": return false;
    case "integer": case "real": return Number(textContent(element));
    default: return textContent(element);
  }
}

/** iOS plurals. The format key may have text around the variable ("Found %#@files@"); it goes into every form. */
function importStringsdict(text: string, language: string, texts: Texts) {
  const root = parseXmlFile(text, "This .stringsdict file isn't valid XML.");
  const top = localName(root.name) === "plist" && elements(root)[0] ? plistValue(elements(root)[0]) : null;
  if (!isObject(top)) throw new ImportError("This isn't a .stringsdict file.");
  const variable = /%#@([A-Za-z_][A-Za-z0-9_]*)@/g;
  for (const [name, entry] of Object.entries(top)) {
    if (!isObject(entry) || typeof entry.NSStringLocalizedFormatKey !== "string") continue;
    const format = entry.NSStringLocalizedFormatKey;
    const rule = (v: string) => {
      const value = entry[v];
      return isObject(value) && value.NSStringFormatSpecTypeKey === "NSStringPluralRuleType" ? value : null;
    };
    const counted = [...format.matchAll(variable)].map((match) => match[1]).find((v) => rule(v));
    const forms = counted ? rule(counted) : null;
    if (!counted || !forms) continue;
    const result: Record<string, string> = {};
    for (const category of PLURAL_CATEGORIES) {
      const form = forms[category];
      if (typeof form !== "string") continue;
      // Other variables in the format key become their own "other" form.
      const composed = format.replace(variable, (match: string, v: string) => {
        if (v === counted) return form;
        const other = rule(v)?.other;
        return typeof other === "string" ? other : match;
      });
      result[category] = fromPrintf(composed, true);
    }
    if (Object.keys(result).length) texts.put(name, language, result);
  }
}

const UNIT_FORM = /^(.+):(zero|one|two|few|many|other)$/;
const XCODE_PLURAL = /^(.+)\|==\|(?:.*\.)?plural\.(zero|one|two|few|many|other)$/;
const XCODE_STRINGSDICT = /^\/(.+?):dict\/[^/]+:dict\/(zero|one|two|few|many|other):dict\/:string$/;

/** A trans-unit id: SkipUpdate's "KEY" and "KEY:one", or Xcode's "KEY|==|plural.one" and "/KEY:dict/var:dict/one:dict/:string". */
function xliffUnit(id: string): { name: string; form: string | null } | null {
  const match = UNIT_FORM.exec(id) ?? XCODE_PLURAL.exec(id) ?? XCODE_STRINGSDICT.exec(id);
  if (match) return { name: match[1], form: match[2] };
  if (id.includes("|==|")) return null; // other variations, by device for example
  if (id.startsWith("/") && id.includes(":dict/")) return null; // the rest of a .stringsdict entry
  return { name: id, form: null };
}

/**
 * XLIFF 1.2: the targets, in the file's target language (or `language`). Files from Xcode have printf
 * placeholders, which become SkipUpdate ones; their InfoPlist texts (app name, permission prompts) are skipped.
 */
function importXliff(text: string, language: string | null, texts: Texts) {
  const root = parseXmlFile(text, "This XLIFF file isn't valid XML.");
  if (localName(root.name) !== "xliff") throw new ImportError("This isn't an XLIFF file.");
  if (root.attrs.version?.startsWith("2")) throw new ImportError("This is an XLIFF 2 file. Export it as XLIFF 1.2 and try again.");
  for (const file of descendants(root, "file")) {
    const original = file.attrs.original ?? "";
    if (/(^|\/)InfoPlist\.(strings|xcstrings)$/i.test(original)) continue;
    const targetLanguage = file.attrs["target-language"];
    const lang = language ?? (targetLanguage ? normalizeLanguage(targetLanguage) : null);
    if (!lang) throw new ImportError("Pick the language of this file.");
    const fromXcode = descendants(file, "tool").some((tool) => tool.attrs["tool-id"] === "com.apple.dt.xcode") || /\.(strings|stringsdict|xcstrings)$/i.test(original);
    for (const unit of descendants(file, "trans-unit")) {
      const id = unit.attrs.resname || unit.attrs.id;
      const target = elements(unit, "target")[0];
      const value = target ? textContent(target) : "";
      const parsed = id && value !== "" ? xliffUnit(id) : null;
      if (!parsed) continue;
      const converted = fromXcode ? fromPrintf(value, parsed.form !== null) : value;
      if (parsed.form) texts.form(parsed.name, lang, parsed.form, converted);
      else texts.put(parsed.name, lang, converted);
    }
  }
}

/** {n} → {count} when an ICU plural counts a variable with another name. */
function renameCount(text: string, variable: string): string {
  if (variable === "count") return text;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith("{{", i) || text.startsWith("}}", i)) {
      out += text.slice(i, i + 2);
      i++;
    } else if (text.startsWith(`{${variable}}`, i)) {
      out += "{count}";
      i += variable.length + 1;
    } else out += text[i];
  }
  return out;
}

/**
 * Reads an ICU plural, "{count, plural, =0{none} one{1 item} other{{count} items}}", into forms. Text around it
 * goes into every form; =0, =1 and =2 count as zero, one and two. null when the message has no plural.
 */
function icuPlural(message: string): Record<string, string> | null {
  const head = /\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*,\s*plural\s*,/y;
  let start = -1;
  let variable = "";
  for (let i = 0; i < message.length && start < 0; i++) {
    if (message.startsWith("{{", i)) { i++; continue; }
    head.lastIndex = i;
    const match = head.exec(message);
    if (match) {
      start = i;
      variable = match[1];
    }
  }
  if (start < 0) return null;
  let i = head.lastIndex;
  const branches: [string, string][] = [];
  const selector = /\s*(offset:\s*\d+|=\d+|[A-Za-z]+)\s*/y;
  for (;;) {
    while (/\s/.test(message[i] ?? "")) i++;
    if (i >= message.length) return null;
    if (message[i] === "}") {
      i++;
      break;
    }
    selector.lastIndex = i;
    const match = selector.exec(message);
    if (!match) return null;
    i = selector.lastIndex;
    if (match[1].startsWith("offset:")) continue;
    if (message[i] !== "{") return null;
    const from = i + 1;
    let depth = 0;
    for (; i < message.length; i++) {
      if (message[i] === "{") depth++;
      else if (message[i] === "}" && --depth === 0) break;
    }
    if (depth !== 0) return null;
    branches.push([match[1], message.slice(from, i)]);
    i++;
  }
  const prefix = message.slice(0, start);
  const suffix = message.slice(i);
  const forms: Record<string, string> = {};
  // =0/=1/=2 first, so a keyword for the same form wins.
  for (const [key, text] of [...branches.filter(([k]) => k.startsWith("=")), ...branches.filter(([k]) => !k.startsWith("="))]) {
    const category = key === "=0" ? "zero" : key === "=1" ? "one" : key === "=2" ? "two" : key;
    if (PLURAL_CATEGORIES.includes(category)) forms[category] = renameCount(prefix + text + suffix, variable);
  }
  return Object.keys(forms).length ? forms : null;
}

/** Flutter ARB: the key from "x-key" when there is one, else homeTitle → HOME_TITLE; ICU plurals become forms. */
function importArb(text: string, language: string | null, texts: Texts) {
  const data = parseJson(text, "This isn't valid JSON.");
  if (!isObject(data)) throw new ImportError("An ARB file must be a JSON object.");
  const locale = data["@@locale"];
  const lang = language ?? (typeof locale === "string" && locale.trim() ? normalizeLanguage(locale) : null);
  if (!lang) throw new ImportError("Pick the language of this file.");
  for (const [name, message] of Object.entries(data)) {
    if (name.startsWith("@") || typeof message !== "string") continue;
    const meta = data[`@${name}`];
    const key = isObject(meta) && typeof meta["x-key"] === "string" && meta["x-key"] ? meta["x-key"] : keyFromArbName(name);
    texts.put(key, lang, icuPlural(message) ?? message);
  }
}

/** Splits CSV text into rows: comma, semicolon or tab (whichever the header row uses most), RFC 4180 quoting. */
function parseCsv(text: string): SheetRow[] {
  let body = text;
  let delimiter = "";
  const sep = /^sep=([,;\t|])\r?\n/i.exec(body); // a first line Excel understands
  if (sep) {
    delimiter = sep[1];
    body = body.slice(sep[0].length);
  }
  if (!delimiter) {
    const counts = new Map([[",", 0], [";", 0], ["\t", 0]]);
    let quoted = false;
    let started = false;
    for (const c of body) {
      if (c === '"') quoted = !quoted;
      else if (quoted) continue;
      else if (c === "\n" || c === "\r") {
        if (started) break;
      } else {
        started = true;
        const count = counts.get(c);
        if (count !== undefined) counts.set(c, count + 1);
      }
    }
    delimiter = [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
  }
  const rows: SheetRow[] = [];
  let cells: string[] = [];
  let field = "";
  let quoted = false;
  const endRow = () => {
    cells.push(field);
    rows.push({ number: rows.length + 1, cells });
    cells = [];
    field = "";
  };
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (body[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delimiter) {
      cells.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && body[i + 1] === "\n") i++;
      endRow();
    } else field += c;
  }
  if (quoted) throw new ImportError("A quoted cell in the CSV file isn't closed.");
  if (field !== "" || cells.length) endRow();
  return rows;
}

const KEY_HEADERS = ["key", "name", "id", "key name", "string key", "string id", "identifier"];
const FORM_HEADERS = ["form", "plural", "plural form", "quantity"];
const VALUE_HEADERS = ["value", "text", "translation", "target"];
// A language code, optionally followed by a note in parentheses: "de", "pt-BR", "de (German)".
const LANGUAGE_HEADER = /^([a-z]{2,3}(?:[-_][a-z0-9]{2,8})*)(?:\s*\(.*\))?$/i;
// Short headers that look like language codes but aren't.
const NOT_LANGUAGES = new Set(["key", "tag", "ref", "url", "max", "min", "len", "row", "col", "new", "old", "all", "str", "txt", "val", "var", "msg", "src"]);

function pluralForm(raw: string): string | null {
  const form = raw.toLowerCase();
  if (PLURAL_CATEGORIES.includes(form)) return form;
  return form === "=0" ? "zero" : form === "=1" ? "one" : form === "=2" ? "two" : null;
}

/**
 * A table with a header row (CSV or Excel): Key (or Name or ID), an optional Form column for plural rows, and a
 * column per language headed by its code. Other columns (Description, Tags, Notes…) and empty cells are ignored.
 * With `language`, only that language's column is read.
 */
function importTable(rows: SheetRow[], language: string | null, texts: Texts) {
  const headerAt = rows.findIndex((row) => row.cells.some((cell) => cell.trim() !== ""));
  if (headerAt < 0) throw new ImportError("The file is empty.");
  const header = rows[headerAt].cells.map((cell) => cell.trim().toLowerCase());
  const find = (names: string[]) => names.map((name) => header.indexOf(name)).find((column) => column >= 0) ?? -1;
  const formColumn = find(FORM_HEADERS);
  let keyColumn = find(KEY_HEADERS);
  const languageColumns = new Map<string, number>();
  header.forEach((cell, column) => {
    const match = LANGUAGE_HEADER.exec(cell);
    if (!match || column === keyColumn || column === formColumn || NOT_LANGUAGES.has(match[1].split(/[-_]/)[0])) return;
    const code = normalizeLanguage(match[1]);
    if (!languageColumns.has(code)) languageColumns.set(code, column);
  });
  if (keyColumn < 0) {
    // No header says Key: the first column holds the keys, unless it's a language.
    if (formColumn === 0 || [...languageColumns.values()].includes(0)) throw new ImportError("Couldn't find the Key column. Head the column with the key names “Key”.");
    keyColumn = 0;
  }
  let columns: [string, number][];
  if (language) {
    const column = [...languageColumns].find(([code]) => code.toLowerCase() === language.toLowerCase())?.[1] ?? find(VALUE_HEADERS);
    if (column < 0) throw new ImportError(`This file has no “${language}” column.`);
    columns = [[language, column]];
  } else {
    if (!languageColumns.size) throw new ImportError("Couldn't find the language columns. Head them with language codes like en or de.");
    columns = [...languageColumns];
  }
  for (const row of rows.slice(headerAt + 1)) {
    const name = (row.cells[keyColumn] ?? "").trim();
    if (!name) continue;
    const rawForm = formColumn >= 0 ? (row.cells[formColumn] ?? "").trim() : "";
    const form = rawForm ? pluralForm(rawForm) : null;
    if (rawForm && !form) throw new ImportError(`Row ${row.number}: “${rawForm}” isn't a plural form. Use zero, one, two, few, many or other.`);
    for (const [code, column] of columns) {
      const text = row.cells[column] ?? "";
      if (text.trim() === "") continue;
      if (form) texts.form(name, code, form, text);
      else texts.put(name, code, text);
    }
  }
}

async function readSpreadsheet(body: Uint8Array): Promise<SheetRow[]> {
  if (body[0] === 0xd0 && body[1] === 0xcf && body[2] === 0x11 && body[3] === 0xe0) {
    throw new ImportError("This is an old .xls file or a password-protected one. Save it as a regular .xlsx file and try again.");
  }
  try {
    return await readXlsx(body);
  } catch (error) {
    if (error instanceof ZipError) {
      if (error.message === "not a zip") throw new ImportError("This isn't an Excel (.xlsx) file.");
      if (error.message === "too big" || error.message === "zip64") throw new ImportError("This spreadsheet is too big to import.");
      throw new ImportError("This Excel file seems damaged. Save it again and retry.");
    }
    if (error instanceof XmlError) throw new ImportError("This Excel file seems damaged. Save it again and retry.");
    if (error instanceof XlsxError) throw new ImportError("This Excel file has no sheet to import.");
    throw error;
  }
}

/** Parses text in any format but Excel. `language` is required for one-language formats without a language inside. */
function importText(format: Format, text: string, language: string | null): Map<string, TextEntry> {
  const texts = collector();
  const needLanguage = () => {
    if (!language) throw new ImportError("Pick the language of this file.");
    return language;
  };
  switch (format) {
    case "json":
      importJson(text, language, texts);
      break;
    case "strings": {
      const lang = needLanguage();
      for (const [name, value] of Object.entries(parseIosStrings(text))) texts.put(name, lang, fromPrintf(value, false));
      break;
    }
    case "stringsdict":
      importStringsdict(text, needLanguage(), texts);
      break;
    case "xcstrings":
      importXcstrings(text, texts);
      break;
    case "android": {
      const lang = needLanguage();
      for (const [name, value] of Object.entries(parseAndroid(text))) {
        texts.put(name, lang, typeof value === "string" ? fromPrintf(value, false) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fromPrintf(v, true)])));
      }
      break;
    }
    case "xliff":
      importXliff(text, language, texts);
      break;
    case "arb":
      importArb(text, language, texts);
      break;
    case "csv":
      importTable(parseCsv(text), language, texts);
      break;
    case "xlsx":
      throw new ImportError("Couldn't read this Excel file.");
  }
  return texts.done();
}

async function importBytes(format: Format, body: Uint8Array, language: string | null): Promise<Map<string, TextEntry>> {
  if (format !== "xlsx") {
    if ((format === "strings" || format === "stringsdict") && new TextDecoder().decode(body.subarray(0, 6)) === "bplist") {
      throw new ImportError("This is a compiled file from an app bundle. Use the one from your Xcode project.");
    }
    const notUtf8 = format === "csv"
      ? "This file isn't UTF-8 text. In Excel, save it as “CSV UTF-8” and try again."
      : "This file isn't UTF-8 text. Save it as UTF-8 and try again.";
    return importText(format, decodeText(body, notUtf8), language);
  }
  const texts = collector();
  importTable(await readSpreadsheet(body), language, texts);
  return texts.done();
}

/**
 * Parses a file into text keys. Bytes are UTF-8 (or UTF-16 with a byte order mark); Excel files are read as
 * they are. `language` is needed for one-language formats that don't name their language (.strings, .stringsdict,
 * Android, JSON with plain texts); XLIFF and ARB fall back to the language inside; for CSV and Excel it picks one
 * column. Problems come as ImportError with a message to show.
 */
export function importTexts(format: Format, body: Uint8Array, language: string | null): Promise<Map<string, TextEntry>> {
  return importBytes(format, body, language);
}
