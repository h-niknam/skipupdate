// node reference.mjs [seed] [count]: random cases and what cli/build.mjs makes of them, as JSON on stdout, for
// ReferenceTests.swift. The Xcode plugin is a Swift copy of build.mjs and must make the very same: this finds where
// the copy differs (key order, number and string printing, Unicode case mapping, URL reading, odd payloads).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const cli = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "cli");
const build = await import(pathToFileURL(join(cli, "build.mjs")).href);
const code = await import(pathToFileURL(join(cli, "skipupdate.mjs")).href);

let state = Number(process.argv[2] ?? 1) >>> 0;
const count = Number(process.argv[3] ?? 300);

/** mulberry32: the same cases for the same seed. */
function random() {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (n) => Math.floor(random() * n);
const pick = (items) => items[int(items.length)];
const chance = (p) => random() < p;
const shuffle = (items) => {
  for (let i = items.length - 1; i > 0; i--) {
    const j = int(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
};

// ---------- random values, written as JSON text (so both sides parse the same text) ----------

/** A number as written in the JSON text. */
class Num {
  constructor(text) {
    this.text = text;
  }
}
/** An object as a list of [key, value], so the order and duplicate keys are ours. */
class Obj {
  constructor(entries) {
    this.entries = entries;
  }
}

const PIECES = [
  "a", "b", "Z", "x1", "_", "__", " ", "  ", "\t", "\n", "\r\n", "\u000b", " ", " ", "　", "﻿", "᠎",
  "é", "é", "Σ", "ΑΣ", "σ", "ΟΔΟΣ", "İ", "ß", "ŉ", "ǅ", "ﬃ", "😀", "𐐨", "\ud800", "\udc00", "\u0000", "\u001f",
  "\u007f", '"', "\\", "/", "{", "}", "{{", "}}", "{name}", "{count}", "{x_1}", "{1x}", "{ a }", "#", '"#', "\\#", "##",
  '"##', "%", "@", ":", "class", "default", "self", "Type", "String", "1", "0", "-", ".", "ͅ", "̇",
];
const text = (max = 4) => Array.from({ length: int(max + 1) }, () => pick(PIECES)).join("");
// Node 25's JSON.parse (V8 14.1) misreads an escaped key (like "\n") as the key it saw in the same place in an earlier
// object when that one ends with \: after {"a":1,"\\":2}, {"a":1,"\n":2} gives the key \. So keys never end with \
// here, or the JS side would read some texts wrong.
const keyText = (max) => {
  let out = text(max);
  while (out.endsWith("\\")) out = text(max);
  return out;
};

const NUMBERS = [
  "0", "-0", "1", "1.0", "1.5", "-2", "10", "1e2", "1E+2", "1e-7", "0.000001", "123456789012345678901", "1e21", "1e400",
  "-1e400", "5e-324", "0.1", "4.35", "2.5e-7", "100.25", "9007199254740993", "0.30000000000000004", "1.7976931348623157e308",
];
const num = () => new Num(pick(NUMBERS));

function quote(value) {
  let out = '"';
  for (let i = 0; i < value.length; i++) {
    const unit = value.charCodeAt(i);
    const hex = () => `\\u${unit.toString(16).padStart(4, "0")}`;
    const lead = unit >= 0xd800 && unit <= 0xdbff;
    const trail = unit >= 0xdc00 && unit <= 0xdfff;
    const paired = (lead && i + 1 < value.length && value.charCodeAt(i + 1) >= 0xdc00 && value.charCodeAt(i + 1) <= 0xdfff)
      || (trail && i > 0 && value.charCodeAt(i - 1) >= 0xd800 && value.charCodeAt(i - 1) <= 0xdbff);
    if (unit === 0x22) out += '\\"';
    else if (unit === 0x5c) out += "\\\\";
    else if (unit === 0x2f && chance(0.2)) out += "\\/";
    else if (unit < 0x20) out += { 8: "\\b", 9: "\\t", 10: "\\n", 12: "\\f", 13: "\\r" }[unit] ?? hex();
    else if ((lead || trail) && !paired) out += chance(0.5) ? hex() : hex().toUpperCase().replace("\\U", "\\u");
    else if (unit > 0x7e && chance(0.3) && !(lead || trail)) out += hex();
    else out += value[i];
  }
  return `${out}"`;
}

function writeJSON(value) {
  const space = () => (chance(0.08) ? pick([" ", "\n", "\t", "\r\n  "]) : "");
  if (value instanceof Num) return value.text;
  if (value === null) return "null";
  if (value === true || value === false) return String(value);
  if (typeof value === "string") return quote(value);
  if (Array.isArray(value)) return `[${space()}${value.map((item) => space() + writeJSON(item) + space()).join(",")}]`;
  return `{${space()}${value.entries.map(([key, item]) => `${space()}${quote(key)}${space()}:${space()}${writeJSON(item)}`).join(",")}${space()}}`;
}

// "__proto__" is never a key's name: build.mjs sets keys with keys[name] = …, where it would set the prototype.
const KEY_NAMES = [
  "HOME_TITLE", "CART_COUNT", "A", "B_C", "_X_", "X__Y", "10", "9", "0", "01", "4294967294", "4294967295", "É_TITLE",
  "ΑΣ_X", "ΟΔΟΣ", "ŉ_A", "ß", "𐐨_X", "CLASS", "STRING", "TYPE", "URL", "DOUBLE", "ANY", "SELF", "name", "a b", "x y",
  "\ud800", "", "_", "İ_A", "ǅ_X", "constructor", "toString",
];
const keyName = () => (chance(0.85) ? pick(KEY_NAMES) : keyText(2));
const LANGUAGES = ["en", "de", "ru", "en-US", "0", "1", "length"];
const languages = () => Array.from({ length: int(4) }, () => (chance(0.8) ? pick(LANGUAGES) : keyText(1)));
const OPTIONS = ["classic", "compact", "bold", "big_sale", "_x_", "a__b", "default", "class", "self", "Self", "ñ_x", "ß_z", "x_ß", "𐐨_a", "a_𐐨", "İ_i"];

function options() {
  if (chance(0.03)) return pick([text(1), num(), new Obj([["0", "a"]]), [num()], [null]]); // JavaScript stops on these
  if (chance(0.1)) return pick([null, []]);
  return Array.from({ length: 1 + int(4) }, () => (chance(0.8) ? pick(OPTIONS) : text(2)));
}

function value(type) {
  if (type === "text") {
    if (chance(0.15)) return pick([text(3), num(), null, [text(2), null]]);
    if (chance(0.3)) return new Obj(languages().map((language) => [language, new Obj([["one", text(3)], ["few", text(2)], ["other", text(3)]])]));
    return new Obj(languages().map((language) => [language, chance(0.9) ? text(4) : num()]));
  }
  if (type === "enum") return pick([text(1), "classic", "big_sale", null, num(), [text(1)]]);
  return pick([text(2), num(), true, null, new Obj([["light", text(1)], ["dark", text(1)]]), [num()]]);
}

function entry() {
  if (chance(0.05)) return pick([text(2), num(), null, true, [num(), text(1)], new Obj([])]);
  const type = pick(["text", "text", "text", "string", "url", "bool", "int", "float", "color", "size", "scale", "enum", "enum", "image", "other", null, num()]);
  const fields = [];
  if (!chance(0.05)) fields.push(["type", type]);
  fields.push(["value", value(type)]);
  if (chance(0.5)) fields.push(["description", chance(0.8) ? text(5) : pick(["", num(), null, new Obj([["a", "b"]]), [num(), null, [text(1)]], true, false])]);
  if (chance(0.2)) fields.push(["deprecated", pick([true, false, num(), "", "yes", null])]);
  if (type === "text" && chance(0.4)) fields.push(["plural", pick([true, false, num(), ""])]);
  if (chance(0.2)) fields.push(["tags", [text(1), text(1)]]);
  if (chance(0.15)) fields.push(["apply", pick(["next_launch", "instant", null])]);
  if (type === "enum" || chance(0.05)) fields.push(["options", options()]);
  if (chance(0.04)) fields.push(["name", pick([keyText(2), num(), null, "HOME_TITLE"])]);
  if (chance(0.03)) fields.push(["__proto__", new Obj([["x", num()]])]);
  if (chance(0.03)) fields.push(["7", text(1)]);
  if (chance(0.05) && fields.length) fields.push([pick(fields)[0], value(type)]);
  return new Obj(chance(0.3) ? shuffle(fields) : fields);
}

function payload() {
  const fields = [];
  if (!chance(0.03)) fields.push(["schema", pick([new Num("1"), new Num("1"), new Num("1.0"), new Num("1e0"), "1", new Num("2")])]);
  if (chance(0.9)) fields.push(["app", chance(0.9) ? text(4) : pick([num(), null, new Obj([]), [text(1), null]])]);
  fields.push(["environment", pick(["test", "live", text(1)])]);
  if (chance(0.9)) fields.push(["release", pick([num(), new Num(String(int(50))), "3", null])]);
  if (chance(0.8)) fields.push(["defaultLanguage", pick(["en", "en", "de", null, num(), new Obj([]), ["en"], "length", "0", "constructor", "__proto__", text(1)])]);
  if (chance(0.7)) fields.push(["languages", languages()]);
  const keys = Array.from({ length: int(12) }, () => [keyName(), entry()]);
  if (!chance(0.03)) fields.push(["keys", chance(0.97) ? new Obj(keys) : pick([[], null, "x"])]);
  if (chance(0.1)) fields.push(["extra", new Obj([["nested", [num(), text(1)]]])]);
  return new Obj(shuffle(fields));
}

function newKeysText() {
  if (chance(0.1)) return pick(["{", "[]", "null", '"x"', '{"keys": []}', '{"keys": "x"}', '{"keys": null}', '﻿{"keys": {}}', "5"]);
  const fields = [];
  if (chance(0.5)) fields.push(["about", text(3)]);
  if (chance(0.8)) fields.push(["defaultLanguage", pick(["en", "de", num(), null])]);
  fields.push(["keys", new Obj(Array.from({ length: int(5) }, () => [keyName(), entry()]))]);
  return writeJSON(new Obj(shuffle(fields)));
}

// Hosts that need IDNA (non-ASCII, or xn-- labels that aren't Punycode) are left out: the Swift copy doesn't read them.
function urlText() {
  const scheme = pick(["http", "https", "HTTP", "hTTps", "ftp", "ws", "http2", "", "h"]);
  const colon = pick([":", ":", "", "::"]);
  const slashes = pick(["//", "//", "/", "///", "\\\\", "/\\", "", "\\"]);
  const user = pick([
    "su_test_abc", "su_live_x1", "su_test_", "su_test_ABC", "SU_TEST_A", "su_test_%61b", "su_test_%6", "su_test_%zz", "su_test_a%40",
    "su_te%73t_a", "su_test_a:pw", "su_test_a:", ":su_test_a", "a@su_test_b", "su_test_é", "su_test_a b", "su_test_\u0000a", "su_test_%C3%A9", "",
  ]);
  const at = user === "" ? pick(["", "@"]) : pick(["@", "@", "@@", ""]);
  const host = pick([
    "api.example.com", "API.Example.COM", "localhost", "127.0.0.1", "127.1", "0x7f.0.0.1", "0177.0.0.1", "1.2.3.256", "256.1", "1.2.3.4.5",
    "1.2.3.4.", "4294967295", "4294967296", "0x", "0x1g", "09", "08.1", "[::1]", "[::]", "[1:2:3:4:5:6:7:8]", "[::ffff:1.2.3.4]",
    "[1::2::3]", "[::1", "[fe80::1%25en0]", "[0:0:0:0:0:0:0:1]", "[1:0:0:2:0:0:0:3]", "[1:2:3:4:5:6:1.2.3.4]", "[::1.2.3]",
    "[::01.2.3.4]", "[12345::]", "%41pi.com", "a%2eb", "%zz.com", "a b.com", "a<b", "", ".", "..", "a..b", "xn--bcher-kva.de",
    "a_b.com", "a*b", "a%00b", "a%7Fb", "x.0x10", "x.09",
  ]);
  const port = pick(["", "", ":8788", ":80", ":443", ":0", ":00443", ":65535", ":65536", ":", ":8a", ":-1", ": 80"]);
  const rest = pick(["", "", "/", "/path", "?q=1", "#f", "/a?b#c", "\\x", " /x", "/é"]);
  let result = pick(["", "", " ", "\t", "\n", "\u0001"]) + scheme + colon + slashes + user + at + host + port + rest + pick(["", "", " ", "\u0000"]);
  if (chance(0.1)) {
    const i = int(result.length + 1);
    result = result.slice(0, i) + pick(["\t", "\n", "\r"]) + result.slice(i);
  }
  return result;
}

function keyValue() {
  if (chance(0.15)) return undefined;
  if (chance(0.1)) return pick([null, 5, true, [], ["https://su_test_abc@x.com"], {}, ""]);
  return chance(0.5) ? pick(["https://su_test_abc@x.com", " http://su_live_x@localhost:8788 ", "https://su_live_q@api.example.com"]) : urlText();
}

function randomDouble() {
  const view = new DataView(new ArrayBuffer(8));
  view.setUint32(0, int(2 ** 32));
  view.setUint32(4, int(2 ** 32));
  return view.getFloat64(0);
}

function numberText() {
  if (chance(0.5)) {
    const value = randomDouble();
    return Number.isFinite(value) ? String(value) : "0";
  }
  const digits = (n) => Array.from({ length: n }, () => int(10)).join("");
  const whole = chance(0.3) ? "0" : `${1 + int(9)}${digits(int(20))}`;
  const fraction = chance(0.5) ? `.${digits(1 + int(25))}` : "";
  const exponent = chance(0.5) ? `e${pick(["", "+", "-"])}${int(330)}` : "";
  return `${chance(0.3) ? "-" : ""}${whole}${fraction}${exponent}`;
}

// ---------- the cases ----------

const folder = mkdtempSync(join(tmpdir(), "su-reference-"));
const cases = { files: [], keys: [], checks: [], numbers: [], lower: [], oneLine: [], placeholders: [], raw: [] };
const where = "Put them somewhere.";

for (let i = 0; i < count; i++) {
  const testText = chance(0.08) ? pick(["<html>", "{}", '{"schema":1}', "null"]) : writeJSON(payload());
  const live = pick(["payload", "payload", "missing", "nokey"]);
  const liveText = live === "payload" ? writeJSON(payload()) : null;
  const newKeys = chance(0.5) ? newKeysText() : null;
  const keys = {
    test: chance(0.9) ? "https://su_test_abc@x.com" : text(3),
    live: chance(0.7) ? "https://su_live_abc@x.com" : chance(0.5) ? undefined : text(2),
  };
  const autoStart = chance(0.8);
  let read = { newKeys: null };
  if (newKeys !== null) {
    writeFileSync(join(folder, build.NEW_KEYS_FILE), newKeys);
    read = build.readNewKeys(folder);
  }
  let expected;
  try {
    const combined = build.combineBuild({
      platforms: ["ios"],
      testPayloads: [build.parsePayload(testText)],
      livePayloads: live === "nokey" ? null : [liveText === null ? null : build.parsePayload(liveText)],
      newKeys: read.newKeys,
    });
    expected = {
      text: build.swiftFile(combined, { keys, autoStart }),
      warnings: [...(read.warning ? [read.warning] : []), ...combined.warnings],
      releaseWarnings: combined.releaseWarnings,
    };
  } catch (error) {
    expected = { crash: String(error) };
  }
  cases.files.push({ testText, liveText, hasLiveKey: live !== "nokey", newKeys, keys, autoStart, expected });
}
rmSync(folder, { recursive: true, force: true });

for (let i = 0; i < count * 10; i++) {
  const input = urlText();
  const key = build.readKey(input);
  cases.keys.push({ input, expected: key && { token: key.token, base: key.base, live: key.live } });
}

for (let i = 0; i < count * 3; i++) {
  const testKey = keyValue();
  const liveKey = keyValue();
  const warnings = [];
  let expected;
  try {
    const keys = build.checkKeys({ testKey, liveKey, where, warnings });
    expected = { test: keys.test.text, live: keys.live?.text ?? null, warnings };
  } catch (error) {
    expected = { problem: error.message };
  }
  // Missing stays missing: JSON.stringify leaves undefined out.
  cases.checks.push({ testKey: testKey === undefined ? undefined : JSON.stringify(testKey), liveKey: liveKey === undefined ? undefined : JSON.stringify(liveKey), expected });
}

for (let i = 0; i < count * 10; i++) {
  const input = numberText();
  const parsed = JSON.parse(input);
  cases.numbers.push({ input, string: String(parsed), json: JSON.stringify(parsed) });
}

for (let i = 0; i < count * 3; i++) {
  const input = chance(0.5) ? text(6) : keyName();
  cases.lower.push({ input, lower: input.toLowerCase(), pascal: code.pascalCase(input) });
}

for (let i = 0; i < count * 3; i++) {
  const input = writeJSON(pick([text(6), num(), null, true, [text(2), null, [num(), new Obj([])]], new Obj([["a", text(1)]])]));
  cases.oneLine.push({ input, expected: code.oneLine(JSON.parse(input)) });
}

for (let i = 0; i < count * 3; i++) {
  const key = entry();
  if (!(key instanceof Obj)) continue;
  const keyText = writeJSON(key);
  const language = chance(0.8) ? writeJSON(pick(["en", "de", null, num(), new Obj([]), ["en"], "length", "0", "constructor", "__proto__", text(1)])) : undefined;
  cases.placeholders.push({ key: keyText, defaultLanguage: language, expected: code.placeholders(JSON.parse(keyText), language === undefined ? undefined : JSON.parse(language)) });
}

for (let i = 0; i < count * 3; i++) {
  const input = Array.from({ length: int(8) }, () => pick(['"', "\\", "#", "##", "###", "a", "\\#", '"##'])).join("");
  cases.raw.push({ input, expected: build.swiftRawString(input) });
}

process.stdout.write(JSON.stringify(cases));
