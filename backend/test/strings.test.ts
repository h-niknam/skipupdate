// Import and export of texts in every format: node --test test/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import {
  detectFormat, exportTexts, FORMATS, fromPrintf, importTexts, languageFromFilename, PER_LANGUAGE_FORMATS, toPrintf,
  type ExportOptions, type TextKey,
} from "../src/strings.ts";

const encode = (text: string) => new TextEncoder().encode(text);
const bytes = (body: Uint8Array | string) => (typeof body === "string" ? encode(body) : body);
const PRINTF_FORMATS = ["strings", "stringsdict", "xcstrings", "android"];

/** Reads a zip with node:zlib, independently of src/zip.ts, checking every CRC. */
function unzip(zip: Uint8Array): Map<string, Uint8Array> {
  const buf = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, "end of central directory");
  const files = new Map<string, Uint8Array>();
  let p = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLength = buf.readUInt16LE(p + 28);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLength);
    const start = offset + 30 + buf.readUInt16LE(offset + 26) + buf.readUInt16LE(offset + 28);
    const data = method === 8 ? inflateRawSync(buf.subarray(start, start + size)) : buf.subarray(start, start + size);
    assert.equal(crc32(data), buf.readUInt32LE(p + 16), `CRC of ${name}`);
    files.set(name, new Uint8Array(data));
    p += 46 + nameLength + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return files;
}

/** A zip the way Office and Google Sheets write them: deflated, with sizes in a descriptor after the data (bit 3). */
function makeZip(files: Record<string, string>): Uint8Array {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, "utf8");
    const data = deflateRawSync(raw);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0808, 6); // sizes follow the data; UTF-8 names
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(nameBytes.length, 26);
    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(crc32(raw), 4);
    descriptor.writeUInt32LE(data.length, 8);
    descriptor.writeUInt32LE(raw.length, 12);
    parts.push(local, nameBytes, data, descriptor);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(45, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0808, 8);
    header.writeUInt16LE(8, 10);
    header.writeUInt32LE(crc32(raw), 16);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(raw.length, 24);
    header.writeUInt16LE(nameBytes.length, 28);
    header.writeUInt32LE(offset, 42);
    directory.push(header, nameBytes);
    offset += 30 + nameBytes.length + data.length + 16;
  }
  const count = directory.length / 2;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(directory.reduce((size, b) => size + b.length, 0), 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, ...directory, end]));
}

const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const PACKAGE = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** A minimal workbook with one sheet of inline strings. */
function workbook(rows: string[][]): Uint8Array {
  const cell = (text: string, c: number, r: number) => `<c r="${String.fromCharCode(65 + c)}${r + 1}" t="inlineStr"><is><t>${text}</t></is></c>`;
  return makeZip({
    "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    "_rels/.rels": `<Relationships ${PACKAGE}><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook ${MAIN} xmlns:r="${RELS}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships ${PACKAGE}><Relationship Id="rId1" Type="${RELS}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${MAIN}><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((text, c) => (text ? cell(text, c, r) : "")).join("")}</row>`).join("")}</sheetData></worksheet>`,
  });
}

// ---------- placeholders and round trips ----------

test("placeholders convert to printf and back", () => {
  assert.equal(toPrintf("Hi {name}, {city} and {name} 100%", "ios", false), "Hi %1$@, %2$@ and %1$@ 100%%");
  assert.equal(toPrintf("{count} items in {place}", "android", true), "%d items in %1$s");
  assert.equal(toPrintf("Use {{braces}}", "ios", false), "Use {braces}");
  assert.equal(fromPrintf("Hi %1$@, %2$@ 100%%", false), "Hi {arg1}, {arg2} 100%");
  assert.equal(fromPrintf("%lld items in %@", true), "{count} items in {arg1}");
  assert.equal(fromPrintf("Hello %s, you have %d", false), "Hello {arg1}, you have {arg2}");
  assert.equal(fromPrintf("JSON {x}", false), "JSON {{x}}");
});

const texts: TextKey[] = [
  { name: "HOME_TITLE", description: "Title", plural: false, values: { en: "Welcome \"home\"\n", de: "Willkommen" } },
  { name: "WELCOME", description: "", plural: false, values: { en: "Hi {name}! It's 100%", de: "Hallo {name}!" } },
  { name: "CART_COUNT", description: "", plural: true, values: { en: { one: "{count} item", other: "{count} items" }, de: { one: "{count} Artikel", other: "{count} Artikel" } } },
];

test("every format round-trips texts, plurals and placeholders", async () => {
  for (const format of FORMATS) {
    const language = PER_LANGUAGE_FORMATS.includes(format) || format === "json" ? "en" : null;
    const file = await exportTexts(texts, format, { language, languages: ["en", "de"], defaultLanguage: "en" });
    const parsed = await importTexts(format, bytes(file.body), language);
    if (format !== "stringsdict") {
      assert.equal(parsed.get("HOME_TITLE")?.values.en, "Welcome \"home\"\n", format);
      // printf formats number placeholders, so names come back as argN.
      const welcome = PRINTF_FORMATS.includes(format) ? "Hi {arg1}! It's 100%" : "Hi {name}! It's 100%";
      assert.equal(parsed.get("WELCOME")?.values.en, welcome, format);
    }
    if (format !== "strings") {
      assert.deepEqual(parsed.get("CART_COUNT")?.values.en, { one: "{count} item", other: "{count} items" }, format);
      assert.equal(parsed.get("CART_COUNT")?.plural, true, format);
    }
  }
  const catalog = await exportTexts(texts, "xcstrings", { language: null, languages: ["en", "de"], defaultLanguage: "en" });
  const all = await importTexts("xcstrings", bytes(catalog.body), null);
  assert.equal(all.get("HOME_TITLE")?.values.de, "Willkommen");
});

const tricky: TextKey[] = [
  {
    name: "TRICKY", description: "Quotes \"and\" <tags> & -- dashes */", tags: ["home", "beta"], plural: false,
    values: { en: "Say \"hi\" & 'bye'\n<b>bold</b> 😀 100% {{braces}} \\ back\ttab", de: "Sag „hallo“ & tschüss\nZeile 2 👋 50%" },
  },
  { name: "GREETING", description: "", plural: false, values: { en: "Hello {name}, welcome to {place}!", de: "Hallo {name}, willkommen in {place}!" } },
  {
    name: "CART_COUNT", description: "Cart badge", tags: ["cart"], plural: true,
    values: { en: { zero: "No items", one: "{count} item", other: "{count} items & more <3" }, de: { one: "{count} Artikel", other: "{count} Artikel" } },
  },
];

test("every format round-trips quotes, line breaks, &, <tags>, emoji, %, placeholders and plurals", async () => {
  const options: ExportOptions = { language: null, languages: ["en", "de"], defaultLanguage: "en" };
  for (const format of FORMATS) {
    const perLanguage = PER_LANGUAGE_FORMATS.includes(format);
    // One-language formats: a file per language (German gives XLIFF a real source and target). Others: one file.
    for (const language of perLanguage ? ["en", "de"] : [null]) {
      const file = await exportTexts(tricky, format, { ...options, language });
      // XLIFF and ARB name their language inside.
      const parsed = await importTexts(format, bytes(file.body), format === "xliff" || format === "arb" ? null : language);
      const printf = PRINTF_FORMATS.includes(format);
      for (const lang of language ? [language] : ["en", "de"]) {
        const what = `${format} ${lang}`;
        if (format !== "stringsdict") {
          assert.equal(parsed.get("TRICKY")?.values[lang], tricky[0].values[lang], what);
          const greeting = (tricky[1].values[lang] as string).replace("{name}", printf ? "{arg1}" : "{name}").replace("{place}", printf ? "{arg2}" : "{place}");
          assert.equal(parsed.get("GREETING")?.values[lang], greeting, what);
        }
        if (format !== "strings") {
          assert.deepEqual(parsed.get("CART_COUNT")?.values[lang], tricky[2].values[lang], what);
          assert.equal(parsed.get("CART_COUNT")?.plural, true, what);
        }
      }
      if (language) assert.deepEqual(Object.keys(parsed.get("CART_COUNT")?.values ?? parsed.get("TRICKY")?.values ?? {}), [language], `${format}: one language`);
    }
  }
});

test("exports put descriptions and tags where each format has room for them", async () => {
  const options: ExportOptions = { language: "de", languages: ["en", "de"], defaultLanguage: "en" };
  const body = async (format: (typeof FORMATS)[number], language: string | null = "de") => {
    const file = await exportTexts(tricky, format, { ...options, language });
    return typeof file.body === "string" ? file.body : new TextDecoder().decode(file.body);
  };
  const csv = await body("csv", null);
  assert.ok(csv.startsWith("﻿Key,Form,Description,Tags,en,de\r\n"));
  assert.match(csv, /\r\nCART_COUNT,zero,Cart badge,cart,No items,\r\n/);
  assert.match(csv, /\r\nTRICKY,,"Quotes ""and"" <tags> & -- dashes \*\/","home, beta","Say ""hi"" & 'bye'\n<b>bold<\/b>/);
  const xliff = await body("xliff");
  assert.match(xliff, /<file source-language="en" target-language="de" datatype="plaintext" original="SkipUpdate">/);
  assert.match(xliff, /<note>Quotes "and" &lt;tags&gt; &amp; -- dashes \*\/<\/note>/);
  // A form German doesn't have yet: the English text as source, no target.
  assert.match(xliff, /<trans-unit id="CART_COUNT:zero" xml:space="preserve">\n {8}<source>No items<\/source>\n {8}<note>/);
  assert.match(xliff, /<target state="translated">Hallo \{name\}, willkommen in \{place\}!<\/target>/);
  const arb = JSON.parse(await body("arb"));
  assert.deepEqual(arb["@tricky"], { description: "Quotes \"and\" <tags> & -- dashes */", "x-key": "TRICKY" });
  assert.deepEqual(arb["@greeting"].placeholders, { name: {}, place: {} });
  assert.match(await body("strings"), /\/\* Quotes "and" <tags> & -- dashes \* \/ \*\/\n"TRICKY" = /);
  assert.match(await body("android"), /<!-- Quotes "and" <tags> & - - dashes \*\/ -->/);
  assert.match(await body("stringsdict"), /<!-- Cart badge -->\n\t<key>CART_COUNT<\/key>/);
});

test("one-language formats export every language as a .zip in each platform's folders", async () => {
  const languages = ["en", "de", "pt-BR", "zh-Hans"];
  const keys: TextKey[] = [
    { name: "HOME_TITLE", description: "", plural: false, values: { en: "Welcome", de: "Willkommen", "pt-BR": "Bem-vindo", "zh-Hans": "欢迎" } },
    { name: "CART_COUNT", description: "", plural: true, values: { en: { one: "{count} item", other: "{count} items" }, de: { one: "{count} Artikel", other: "{count} Artikel" } } },
  ];
  const expected: Record<string, string[]> = {
    strings: ["en.lproj/Localizable.strings", "en.lproj/Localizable.stringsdict", "de.lproj/Localizable.strings", "de.lproj/Localizable.stringsdict", "pt-BR.lproj/Localizable.strings", "zh-Hans.lproj/Localizable.strings"],
    stringsdict: ["en.lproj/Localizable.stringsdict", "de.lproj/Localizable.stringsdict", "pt-BR.lproj/Localizable.stringsdict", "zh-Hans.lproj/Localizable.stringsdict"],
    android: ["values/strings.xml", "values-de/strings.xml", "values-pt-rBR/strings.xml", "values-b+zh+Hans/strings.xml"],
    xliff: ["en.xliff", "de.xliff", "pt-BR.xliff", "zh-Hans.xliff"],
    arb: ["app_en.arb", "app_de.arb", "app_pt_BR.arb", "app_zh_Hans.arb"],
  };
  for (const format of PER_LANGUAGE_FORMATS) {
    const file = await exportTexts(keys, format, { language: null, languages, defaultLanguage: "en" });
    assert.equal(file.contentType, "application/zip", format);
    assert.match(file.filename, /^[a-z-]+\.zip$/, format);
    const files = unzip(bytes(file.body));
    assert.deepEqual([...files.keys()], expected[format], format);
    for (const [path, data] of files) {
      const fileFormat = detectFormat(path, data);
      assert.ok(fileFormat, path);
      // values/ is the main language, which the folder doesn't name.
      const language = path.startsWith("values/") ? "en" : languageFromFilename(path, languages);
      assert.ok(language, path);
      // XLIFF and ARB say their language inside.
      const parsed = await importTexts(fileFormat, data, fileFormat === "xliff" || fileFormat === "arb" ? null : language);
      if (fileFormat === "stringsdict") {
        assert.deepEqual(parsed.get("CART_COUNT")?.values[language], keys[1].values[language], path);
        if (!keys[1].values[language]) assert.equal(parsed.size, 0, path);
      } else {
        assert.equal(parsed.get("HOME_TITLE")?.values[language], keys[0].values[language], path);
        if (fileFormat !== "strings") assert.deepEqual(parsed.get("CART_COUNT")?.values[language], keys[1].values[language], path);
      }
    }
  }
  assert.equal(languageFromFilename("values/strings.xml", languages), null);
});

// ---------- Excel ----------

test("Excel export is a real workbook: Translations sheet, frozen bold header, text cells", async () => {
  const file = await exportTexts(tricky, "xlsx", { language: null, languages: ["en", "de"], defaultLanguage: "en" });
  assert.equal(file.filename, "translations.xlsx");
  assert.equal(file.contentType, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const files = unzip(bytes(file.body));
  const part = (name: string) => new TextDecoder().decode(files.get(name));
  assert.deepEqual([...files.keys()], [
    "[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/sharedStrings.xml", "xl/worksheets/sheet1.xml",
  ]);
  assert.match(part("[Content_Types].xml"), /PartName="\/xl\/worksheets\/sheet1.xml" ContentType="application\/vnd.openxmlformats-officedocument.spreadsheetml.worksheet\+xml"/);
  assert.match(part("xl/workbook.xml"), /<sheet name="Translations" sheetId="1" r:id="rId1"\/>/);
  const sheet = part("xl/worksheets/sheet1.xml");
  assert.match(sheet, /<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/);
  assert.match(sheet, /<row r="1"><c r="A1" s="1" t="s"><v>0<\/v><\/c><c r="B1" s="1" t="s">/);
  assert.match(sheet, /<col min="1" max="1" width="\d+" customWidth="1" style="2"\/>/);
  assert.match(part("xl/styles.xml"), /<font><b\/>/);
  assert.match(part("xl/styles.xml"), /wrapText="1"/);
  assert.match(part("xl/sharedStrings.xml"), /<si><t xml:space="preserve">Say "hi" &amp; 'bye'\n&lt;b&gt;bold&lt;\/b&gt; 😀 100% \{\{braces\}\} \\ back\ttab<\/t><\/si>/);
});

test("Excel import reads the first sheet the way Excel saves it", async () => {
  const file = makeZip({
    "[Content_Types].xml": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships ${PACKAGE}><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    // The first sheet lives in sheet2.xml: the order comes from workbook.xml, not from file names.
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook ${MAIN} xmlns:r="${RELS}"><bookViews><workbookView xWindow="0" yWindow="0"/></bookViews><sheets><sheet name="Texts" sheetId="2" r:id="rId2"/><sheet name="Old" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships ${PACKAGE}><Relationship Id="rId3" Type="${RELS}/theme" Target="theme/theme1.xml"/><Relationship Id="rId1" Type="${RELS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${RELS}/worksheet" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="rId4" Type="${RELS}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    "xl/sharedStrings.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst ${MAIN} count="9" uniqueCount="9">
  <si><t>Key</t></si>
  <si><t>Notes</t></si>
  <si><t>EN</t></si>
  <si><t>de (German)</t></si>
  <si><t>HOME_TITLE</t></si>
  <si><r><t xml:space="preserve">Welcome </t></r><r><rPr><b/><sz val="11"/><rFont val="Calibri"/></rPr><t>"home" &amp; &lt;you&gt;</t></r></si>
  <si><t>Willkommen</t><rPh sb="0" eb="10"><t>ヴィルコメン</t></rPh><phoneticPr fontId="1" type="noConversion"/></si>
  <si><t>Line 1_x000D_
Line 2 &#x1F600; _x005F_x0041_</t></si>
  <si><t>just a note</t></si>
</sst>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${MAIN}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Key</t></is></c><c r="B1" t="inlineStr"><is><t>en</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>WRONG_SHEET</t></is></c><c r="B2" t="inlineStr"><is><t>x</t></is></c></row></sheetData></worksheet>`,
    "xl/worksheets/sheet2.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet ${MAIN} xmlns:r="${RELS}"><dimension ref="A1:D7"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetData>
  <row r="1" spans="1:4"><c r="A1" s="1" t="s"><v>0</v></c><c r="B1" s="1" t="s"><v>1</v></c><c r="C1" s="1" t="s"><v>2</v></c><c r="D1" s="1" t="s"><v>3</v></c></row>
  <row r="2" spans="1:4"><c r="A2" t="s"><v>4</v></c><c r="B2" t="s"><v>8</v></c><c r="C2" t="s"><v>5</v></c><c r="D2" t="s"><v>6</v></c></row>
  <row r="4" spans="1:4"><c r="A4" t="inlineStr"><is><r><t>COU</t></r><r><t>NT</t></r></is></c><c r="C4"><v>42</v></c><c r="D4" t="b"><v>1</v></c></row>
  <row r="5" spans="1:4"><c r="A5" t="str"><f>UPPER("multi")</f><v>MULTI</v></c><c r="C5" t="s"><v>7</v></c><c r="D5" t="e"><v>#N/A</v></c></row>
  <row r="6"><c r="A6" t="s"><v>4</v></c></row>
  <row><c t="inlineStr"><is><t>SEQUENTIAL</t></is></c><c/><c t="inlineStr"><is><t>no references</t></is></c></row>
</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`,
  });
  const parsed = await importTexts("xlsx", file, null);
  assert.deepEqual([...parsed.keys()], ["HOME_TITLE", "COUNT", "MULTI", "SEQUENTIAL"]);
  assert.deepEqual(parsed.get("HOME_TITLE")?.values, { en: "Welcome \"home\" & <you>", de: "Willkommen" });
  assert.deepEqual(parsed.get("COUNT")?.values, { en: "42", de: "TRUE" });
  assert.deepEqual(parsed.get("MULTI")?.values, { en: "Line 1\r\nLine 2 😀 _x0041_" });
  assert.deepEqual(parsed.get("SEQUENTIAL")?.values, { en: "no references" });
  assert.equal(parsed.get("HOME_TITLE")?.plural, false);
  // A language picks its column.
  assert.deepEqual((await importTexts("xlsx", file, "de")).get("HOME_TITLE")?.values, { de: "Willkommen" });
});

test("Excel import groups plural rows by a Form column", async () => {
  const file = workbook([
    ["ID", "Plural", "Notes", "en", "pt-BR (Brasil)"],
    ["CART", "one", "x", "{count} item", "{count} item"],
    ["CART", "other", "", "{count} items", "{count} itens"],
    ["CART", "=0", "", "Empty", ""],
    ["TITLE", "", "", "Hi &amp; bye", "Oi"],
  ]);
  const parsed = await importTexts("xlsx", file, null);
  assert.deepEqual(parsed.get("CART"), {
    plural: true,
    values: { en: { zero: "Empty", one: "{count} item", other: "{count} items" }, "pt-BR": { one: "{count} item", other: "{count} itens" } },
  });
  assert.deepEqual(parsed.get("TITLE"), { plural: false, values: { en: "Hi & bye", "pt-BR": "Oi" } });
  // Forms come out in CLDR order whatever the row order, so unchanged texts compare equal.
  assert.deepEqual(Object.keys(parsed.get("CART")?.values.en as object), ["zero", "one", "other"]);
  await assert.rejects(importTexts("xlsx", workbook([["Key", "Form", "en"], ["A", "several", "x"]]), null), /Row 2: “several” isn't a plural form/);
});

test("Excel files that can't be read get a clear message", async () => {
  await assert.rejects(importTexts("xlsx", encode("Key,en\nA,b"), null), /isn't an Excel \(\.xlsx\) file/);
  await assert.rejects(importTexts("xlsx", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), null), /old \.xls file or a password-protected one/);
  await assert.rejects(importTexts("xlsx", makeZip({ "_rels/.rels": "<Relationships><Relationship" }), null), /seems damaged/);
  const damaged = makeZip({ "_rels/.rels": `<Relationships ${PACKAGE}><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>` });
  damaged[30 + "_rels/.rels".length + 5] ^= 0xff;
  await assert.rejects(importTexts("xlsx", damaged, null), /seems damaged/);
  await assert.rejects(importTexts("xlsx", makeZip({ "docProps/app.xml": "<Properties/>" }), null), /no sheet/);
  await assert.rejects(importTexts("xlsx", workbook([["Key", "Notes"], ["A", "b"]]), null), /language columns/);
});

// ---------- CSV ----------

test("CSV import: commas, semicolons, tabs, quoted line breaks and a byte order mark", async () => {
  // Excel in many European locales saves with semicolons; "CSV UTF-8" adds a byte order mark.
  const semicolons = "﻿Key;Form;de (German);en;Tags\r\nHOME_TITLE;;\"Willkommen; schön\";Welcome;a, b\r\nCART;one;1 Artikel;1 item;\r\nCART;other;\"{count} Artikel\";\"{count} items\";\r\n";
  const parsed = await importTexts("csv", encode(semicolons), null);
  assert.deepEqual(parsed.get("HOME_TITLE"), { plural: false, values: { de: "Willkommen; schön", en: "Welcome" } });
  assert.deepEqual(parsed.get("CART"), { plural: true, values: { de: { one: "1 Artikel", other: "{count} Artikel" }, en: { one: "1 item", other: "{count} items" } } });
  assert.deepEqual((await importTexts("csv", encode(semicolons), "en")).get("HOME_TITLE")?.values, { en: "Welcome" });

  const tabs = "key\tNotes\tfr\r\nBYE\tignored, really\tAu revoir\r\n\r\nEMPTY\t\t  \r\n";
  const tabbed = await importTexts("csv", encode(tabs), null);
  assert.deepEqual([...tabbed.keys()], ["BYE"]);
  assert.equal(tabbed.get("BYE")?.values.fr, "Au revoir");

  const quoted = 'Name,en\nMULTI,"Line 1\nLine ""2"", with a comma"\nNEXT,  spaced  \n"QUOTED KEY",""';
  const multi = await importTexts("csv", encode(quoted), null);
  assert.equal(multi.get("MULTI")?.values.en, 'Line 1\nLine "2", with a comma');
  assert.equal(multi.get("NEXT")?.values.en, "  spaced  ");
  assert.equal(multi.has("QUOTED KEY"), false, "empty cells are skipped");

  // Excel's "sep=" first line, and a file with only a key and a value column.
  assert.equal((await importTexts("csv", encode("sep=;\nKey;Value\nA;x, y"), "de")).get("A")?.values.de, "x, y");
});

test("CSV export quotes what needs quoting and imports back", async () => {
  const file = await exportTexts(tricky, "csv", { language: null, languages: ["en", "de"], defaultLanguage: "en" });
  assert.equal(file.filename, "translations.csv");
  assert.equal(file.contentType, "text/csv; charset=utf-8");
  assert.deepEqual([...bytes(file.body).subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const parsed = await importTexts("csv", bytes(file.body), null);
  assert.equal(parsed.get("TRICKY")?.values.en, tricky[0].values.en);
  assert.deepEqual(parsed.get("CART_COUNT")?.values.de, tricky[2].values.de);
});

test("CSV problems get a clear message", async () => {
  await assert.rejects(importTexts("csv", encode('Key,en\nA,"open'), null), /quoted cell in the CSV file isn't closed/);
  await assert.rejects(importTexts("csv", encode("Key,Notes\nA,b"), null), /Couldn't find the language columns/);
  await assert.rejects(importTexts("csv", encode("en,de\nHi,Hallo"), null), /Couldn't find the Key column/);
  await assert.rejects(importTexts("csv", encode("Key,en\nA,x"), "fr"), /no “fr” column/);
  await assert.rejects(importTexts("csv", encode("\n\n"), null), /empty/);
  // Latin-1 (Excel's plain "CSV" on Windows) isn't UTF-8.
  await assert.rejects(importTexts("csv", new Uint8Array([...encode("Key,en\nA,caf"), 0xe9]), null), /save it as “CSV UTF-8”/);
});

// ---------- other formats ----------

test(".strings files in UTF-16, as Xcode often saves them, and with a UTF-8 byte order mark", async () => {
  const text = '/* Title */\n"HOME_TITLE" = "Grüße 😀";\nCOUNT = "%d Äpfel";\n';
  const littleEndian = new Uint8Array([0xff, 0xfe, ...Buffer.from(text, "utf16le")]);
  const bigEndian = new Uint8Array([0xfe, 0xff, ...Buffer.from(text, "utf16le").swap16()]);
  const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...encode(text)]);
  for (const body of [littleEndian, bigEndian, withBom]) {
    const parsed = await importTexts("strings", body, "de");
    assert.equal(parsed.get("HOME_TITLE")?.values.de, "Grüße 😀");
    assert.equal(parsed.get("COUNT")?.values.de, "{arg1} Äpfel");
  }
  await assert.rejects(importTexts("strings", encode("bplist00\u0001binary"), "de"), /compiled file/);
});

test("imports understand hand-written files", async () => {
  const strings = await importTexts("strings", encode(`/* comment */\n"A" = "One \\"quoted\\"";\n// line comment\nB = "Two\\nlines";\n"C" = "Hello %@";`), "en");
  assert.equal(strings.get("A")?.values.en, 'One "quoted"');
  assert.equal(strings.get("B")?.values.en, "Two\nlines");
  assert.equal(strings.get("C")?.values.en, "Hello {arg1}");
  const android = await importTexts("android", encode(`<?xml version="1.0"?>
<resources>
  <string name="home_title">Don\\'t &amp; &lt;stop&gt;</string>
  <string name="quoted">"  keep   spaces  "</string>
  <string name="cdata"><![CDATA[<b>bold</b> & more]]></string>
  <string name="skip" translatable="false">x</string>
  <!-- <string name="commented">no</string> -->
  <plurals name="songs"><item quantity="one">%d song</item><item quantity="other">%d songs</item></plurals>
</resources>`), "en");
  assert.equal(android.get("HOME_TITLE")?.values.en, "Don't & <stop>");
  assert.equal(android.get("QUOTED")?.values.en, "  keep   spaces  ");
  assert.equal(android.get("CDATA")?.values.en, "<b>bold</b> & more");
  assert.equal(android.has("SKIP"), false);
  assert.equal(android.has("COMMENTED"), false);
  assert.deepEqual(android.get("SONGS")?.values.en, { one: "{count} song", other: "{count} songs" });
  const json = await importTexts("json", encode(JSON.stringify({ A: { en: "Hi", de: "Hallo" }, B: { one: "1", other: "n" } })), "en");
  assert.deepEqual(json.get("A")?.values, { en: "Hi", de: "Hallo" });
  assert.deepEqual(json.get("B")?.values.en, { one: "1", other: "n" });
  await assert.rejects(importTexts("json", encode("{"), "en"), /valid JSON/);
  await assert.rejects(importTexts("strings", encode(`"A" = "x"`), null), /language/);
});

test("XLIFF from Xcode: targets in the file's language, printf placeholders converted, InfoPlist skipped", async () => {
  const tool = '<header>\n      <tool tool-id="com.apple.dt.xcode" tool-name="Xcode" tool-version="15.0" build-num="15A240d"/>\n    </header>';
  const xliff = `<?xml version="1.0" encoding="UTF-8"?>
<xliff xmlns="urn:oasis:names:tc:xliff:document:1.2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="1.2" xsi:schemaLocation="urn:oasis:names:tc:xliff:document:1.2 http://docs.oasis-open.org/xliff/v1.2/os/xliff-core-1.2-strict.xsd">
  <file original="Shop/en.lproj/InfoPlist.strings" source-language="en" target-language="de" datatype="plaintext">
    ${tool}
    <body>
      <trans-unit id="CFBundleDisplayName" xml:space="preserve">
        <source>Shop</source>
        <target>Laden</target>
        <note>Bundle display name</note>
      </trans-unit>
    </body>
  </file>
  <file original="Shop/Localizable.xcstrings" source-language="en" target-language="de" datatype="plaintext">
    ${tool}
    <body>
      <trans-unit id="HOME_TITLE" xml:space="preserve">
        <source>Welcome &amp; hello</source>
        <target state="translated">Willkommen &amp; hallo &lt;3</target>
        <note>Title on the home screen</note>
      </trans-unit>
      <trans-unit id="GREETING" xml:space="preserve">
        <source>Hello %@, you have %lld points (100%%)</source>
        <target state="translated">Hallo %@, du hast %lld Punkte (100%%)</target>
        <note/>
      </trans-unit>
      <trans-unit id="CART_COUNT|==|plural.one" xml:space="preserve">
        <source>%lld item</source>
        <target state="translated">%lld Artikel</target>
      </trans-unit>
      <trans-unit id="CART_COUNT|==|plural.other" xml:space="preserve">
        <source>%lld items</source>
        <target state="needs-review-l10n">%lld Artikel</target>
      </trans-unit>
      <trans-unit id="SHARE|==|device.iphone" xml:space="preserve">
        <source>Share</source>
        <target>Teilen</target>
      </trans-unit>
      <trans-unit id="LATER" xml:space="preserve">
        <source>Later</source>
      </trans-unit>
      <trans-unit id="EMPTY" xml:space="preserve">
        <source>Empty</source>
        <target/>
      </trans-unit>
      <trans-unit id="MULTILINE" xml:space="preserve">
        <source>One
Two</source>
        <target><![CDATA[Eins & <b>]]>
Zwei</target>
      </trans-unit>
    </body>
  </file>
  <file original="Shop/en.lproj/Localizable.stringsdict" source-language="en" target-language="de" datatype="plaintext">
    ${tool}
    <body>
      <trans-unit id="/SONGS:dict/NSStringLocalizedFormatKey:dict/:string" xml:space="preserve"><source>%#@songs@</source><target>%#@songs@</target></trans-unit>
      <trans-unit id="/SONGS:dict/songs:dict/one:dict/:string" xml:space="preserve"><source>%d song</source><target>%d Lied</target></trans-unit>
      <trans-unit id="/SONGS:dict/songs:dict/other:dict/:string" xml:space="preserve"><source>%d songs</source><target>%d Lieder</target></trans-unit>
    </body>
  </file>
</xliff>`;
  const parsed = await importTexts("xliff", encode(xliff), null);
  assert.deepEqual([...parsed.keys()], ["HOME_TITLE", "GREETING", "CART_COUNT", "MULTILINE", "SONGS"]);
  assert.deepEqual(parsed.get("HOME_TITLE"), { plural: false, values: { de: "Willkommen & hallo <3" } });
  assert.equal(parsed.get("GREETING")?.values.de, "Hallo {arg1}, du hast {arg2} Punkte (100%)");
  assert.deepEqual(parsed.get("CART_COUNT"), { plural: true, values: { de: { one: "{count} Artikel", other: "{count} Artikel" } } });
  assert.equal(parsed.get("MULTILINE")?.values.de, "Eins & <b>\nZwei");
  assert.deepEqual(parsed.get("SONGS")?.values.de, { one: "{count} Lied", other: "{count} Lieder" });
  // The language argument wins over the file's.
  assert.equal((await importTexts("xliff", encode(xliff), "de-AT")).get("HOME_TITLE")?.values["de-AT"], "Willkommen & hallo <3");

  // A tool's file without Xcode: placeholders and % stay as written.
  const plain = `<xliff version="1.2"><file source-language="en" target-language="pt-br" datatype="plaintext" original="SkipUpdate"><body>
    <trans-unit id="A"><source>100%d {name}</source><target>100%d {name}</target></trans-unit>
    <trans-unit id="B" resname="RES_NAME"><source>x</source><target>y</target></trans-unit>
  </body></file></xliff>`;
  const tool2 = await importTexts("xliff", encode(plain), null);
  assert.deepEqual(tool2.get("A")?.values, { "pt-BR": "100%d {name}" });
  assert.deepEqual(tool2.get("RES_NAME")?.values, { "pt-BR": "y" });

  await assert.rejects(importTexts("xliff", encode("<xliff><file><body>"), null), /isn't valid XML/);
  await assert.rejects(importTexts("xliff", encode('<xliff version="1.2"><file><body/></file></xliff>'), null), /Pick the language/);
  await assert.rejects(importTexts("xliff", encode('<xliff version="2.0" srcLang="en" trgLang="de"/>'), null), /XLIFF 2/);
  await assert.rejects(importTexts("xliff", encode("<resources/>"), null), /isn't an XLIFF file/);
});

test("ARB: ICU plurals, x-key, lowerCamelCase names and @@locale", async () => {
  const arb = JSON.stringify({
    "@@locale": "pt_BR",
    "@@last_modified": "2026-11-01",
    homeTitle: "Bem-vindo, {name}!",
    "@homeTitle": { description: "Title", placeholders: { name: { type: "String" } } },
    cartCount: "{n, plural, =0{Nenhum item} =1{Um item} one{{n} item} other{{n} itens}}",
    "@cartCount": { placeholders: { n: { type: "int" } } },
    inbox: "Você tem {count, plural, offset:0 one{uma mensagem} other{{count} mensagens}}!",
    "@inbox": { "x-key": "INBOX_MESSAGE" },
    choice: "{gender, select, male{Ele} female{Ela} other{Elu}}",
    item2Count: "Escaped {{braces}}",
  });
  const parsed = await importTexts("arb", encode(arb), null);
  assert.deepEqual([...parsed.keys()], ["HOME_TITLE", "CART_COUNT", "INBOX_MESSAGE", "CHOICE", "ITEM2_COUNT"]);
  assert.deepEqual(parsed.get("HOME_TITLE"), { plural: false, values: { "pt-BR": "Bem-vindo, {name}!" } });
  // =1 and one are the same form; the keyword wins.
  assert.deepEqual(parsed.get("CART_COUNT"), { plural: true, values: { "pt-BR": { zero: "Nenhum item", one: "{count} item", other: "{count} itens" } } });
  assert.deepEqual(parsed.get("INBOX_MESSAGE")?.values["pt-BR"], { one: "Você tem uma mensagem!", other: "Você tem {count} mensagens!" });
  assert.equal(parsed.get("CHOICE")?.values["pt-BR"], "{gender, select, male{Ele} female{Ela} other{Elu}}", "not a plural: kept as written");
  assert.equal(parsed.get("ITEM2_COUNT")?.values["pt-BR"], "Escaped {{braces}}");
  assert.equal((await importTexts("arb", encode(arb), "pt")).get("HOME_TITLE")?.values.pt, "Bem-vindo, {name}!");
  await assert.rejects(importTexts("arb", encode('{"title": "x"}'), null), /Pick the language/);
  await assert.rejects(importTexts("arb", encode("[1]"), "de"), /JSON object/);

  // Export: Flutter's names (Dart keywords get a suffix), metadata and plural syntax.
  const keys: TextKey[] = [
    { name: "CONTINUE", description: "", plural: false, values: { "pt-BR": "Continuar" } },
    { name: "CART_COUNT", description: "Badge", plural: true, values: { "pt-BR": { zero: "Nada", one: "{count} item", other: "{count} itens de {store}" } } },
  ];
  const file = await exportTexts(keys, "arb", { language: "pt-BR", languages: ["en", "pt-BR"], defaultLanguage: "en" });
  assert.equal(file.filename, "app_pt_BR.arb");
  const data = JSON.parse(file.body as string);
  assert.equal(data["@@locale"], "pt_BR");
  assert.equal(data.continueText, "Continuar");
  assert.equal(data.cartCount, "{count, plural, zero{Nada} one{{count} item} other{{count} itens de {store}}}");
  assert.deepEqual(data["@cartCount"], { description: "Badge", "x-key": "CART_COUNT", placeholders: { count: { type: "int" }, store: {} } });
  const back = await importTexts("arb", bytes(file.body), null);
  assert.deepEqual(back.get("CART_COUNT")?.values["pt-BR"], keys[1].values["pt-BR"]);
  assert.equal(back.get("CONTINUE")?.values["pt-BR"], "Continuar");
});

test(".stringsdict: other variable names, text around the plural, entries that aren't plurals", async () => {
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>FILES</key>
  <dict>
    <key>NSStringLocalizedFormatKey</key>
    <string>Found %#@files@ in %@</string>
    <key>files</key>
    <dict>
      <key>NSStringFormatSpecTypeKey</key>
      <string>NSStringPluralRuleType</string>
      <key>NSStringFormatValueTypeKey</key>
      <string>d</string>
      <key>zero</key>
      <string>no files</string>
      <key>one</key>
      <string>%d file</string>
      <key>other</key>
      <string>%d files &amp; folders</string>
    </dict>
  </dict>
  <key>NOT_PLURAL</key>
  <string>ignored</string>
</dict>
</plist>`;
  const parsed = await importTexts("stringsdict", encode(plist), "en");
  assert.deepEqual([...parsed.keys()], ["FILES"]);
  assert.deepEqual(parsed.get("FILES")?.values.en, { zero: "Found no files in {arg1}", one: "Found {count} file in {arg1}", other: "Found {count} files & folders in {arg1}" });
  await assert.rejects(importTexts("stringsdict", encode("<plist><dict>"), "en"), /isn't valid XML/);
  await assert.rejects(importTexts("stringsdict", encode("<resources/>"), "en"), /isn't a \.stringsdict file/);
  await assert.rejects(importTexts("stringsdict", encode(plist), null), /Pick the language/);
});

// ---------- guessing format and language ----------

test("detectFormat: by extension, and by content for .json and .xml", () => {
  const sniff = (name: string, content = "") => detectFormat(name, encode(content));
  assert.equal(sniff("Localizable.strings"), "strings");
  assert.equal(sniff("de.lproj/Localizable.stringsdict"), "stringsdict");
  assert.equal(sniff("Localizable.xcstrings"), "xcstrings");
  assert.equal(sniff("export.json", '{\n  "sourceLanguage" : "en",\n  "strings" : {\n'), "xcstrings");
  assert.equal(sniff("app_de.arb"), "arb");
  assert.equal(sniff("intl_de.json", '{ "@@locale": "de", "title": "Hallo" }'), "arb");
  assert.equal(sniff("texts.json", '{ "title": "Hallo", "@title": { "description": "x" } }'), "arb");
  assert.equal(sniff("strings-all.json", '{ "HOME_TITLE": { "en": "Hi" } }'), "json");
  assert.equal(sniff("values-de/strings.xml", '<?xml version="1.0"?>\n<resources>'), "android");
  assert.equal(sniff("export.xml", '<?xml version="1.0"?>\n<xliff version="1.2">'), "xliff");
  assert.equal(sniff("de.xliff"), "xliff");
  assert.equal(sniff("Localizable_de.XLF"), "xliff");
  assert.equal(sniff("Translations.CSV"), "csv");
  assert.equal(sniff("texts.tsv"), "csv");
  assert.equal(sniff("translations.xlsx"), "xlsx");
  assert.equal(sniff("Info.plist"), null);
  assert.equal(sniff("texts.zip"), null);
  assert.equal(sniff("README"), null);
  assert.equal(detectFormat("x.json", new Uint8Array([0xff, 0xfe, ...Buffer.from('{"@@locale":"de"}', "utf16le")])), "arb");
  assert.equal(detectFormat("x.json", encode('{"sourceLanguage":"en","strings":{"A":{"comment":"cut off mid-wo').subarray(0, 40)), "xcstrings");
});

test("languageFromFilename: file names and folders of each platform", () => {
  const languages = ["en", "de", "es", "pt", "pt-BR", "zh-Hans"];
  const cases: [string, string | null][] = [
    ["de.strings", "de"],
    ["DE.strings", "de"],
    ["de.lproj/Localizable.strings", "de"],
    ["Shop/pt-BR.lproj/Localizable.stringsdict", "pt-BR"],
    ["pt_BR.lproj/Localizable.strings", "pt-BR"],
    ["zh-Hans.lproj/Localizable.strings", "zh-Hans"],
    ["Base.lproj/Main.strings", null],
    ["res/values-de/strings.xml", "de"],
    ["app/src/main/res/values-pt-rBR/strings.xml", "pt-BR"],
    ["values-b+zh+Hans/strings.xml", "zh-Hans"],
    ["values-pt/strings.xml", "pt"],
    ["values/strings.xml", null],
    ["values-night/strings.xml", null],
    ["strings-de.xml", "de"],
    ["strings-de.json", "de"],
    ["app_de.arb", "de"],
    ["app_pt_BR.arb", "pt-BR"],
    ["lib/l10n/intl_es.arb", "es"],
    ["Localizable_de.xliff", "de"],
    ["de.xcloc/Localized Contents/de.xliff", "de"],
    ["exports\\es\\Localizable.strings", "es"],
    ["messages.json", null],
    ["app_fr.arb", null],
    ["Localizable.strings", null],
  ];
  for (const [name, expected] of cases) assert.equal(languageFromFilename(name, languages), expected, name);
});
