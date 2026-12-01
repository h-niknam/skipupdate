// A small XML reader and the escaping shared by the XML formats (XLIFF, .stringsdict, Excel).
// Enough for files made by tools: elements, attributes, text, CDATA, comments, the five XML entities and
// character references. A DOCTYPE is skipped and entities it defines are never expanded.

export class XmlError extends Error {}

export type XmlElement = { name: string; attrs: Record<string, string>; children: XmlNode[] };
export type XmlNode = XmlElement | string;

const ENTITY = /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|(lt|gt|amp|quot|apos));/g;
const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(ENTITY, (match: string, hex?: string, decimal?: string, name?: string) => {
    if (name) return NAMED[name];
    const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

const NAME = /[^\s/>=]+/y;
const ATTRIBUTE = /\s+([^\s/>=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
const TAG_END = /\s*(\/?)>/y;

/** Parses a document and returns its root element. Throws XmlError when the XML isn't well-formed. */
export function parseXml(source: string): XmlElement {
  const src = source.replace(/\r\n?/g, "\n"); // XML line-end handling
  const document: XmlElement = { name: "", attrs: {}, children: [] };
  const stack = [document];
  const addText = (text: string) => {
    if (text) stack[stack.length - 1].children.push(text);
  };
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf("<", i);
    if (open < 0) {
      addText(decodeEntities(src.slice(i)));
      break;
    }
    if (open > i) addText(decodeEntities(src.slice(i, open)));
    if (src.startsWith("<!--", open)) {
      i = after(src, "-->", open + 4);
    } else if (src.startsWith("<![CDATA[", open)) {
      i = after(src, "]]>", open + 9);
      addText(src.slice(open + 9, i - 3));
    } else if (src.startsWith("<?", open)) {
      i = after(src, "?>", open + 2);
    } else if (src.startsWith("<!", open)) {
      i = skipDeclaration(src, open + 2);
    } else if (src[open + 1] === "/") {
      i = after(src, ">", open + 2);
      const name = src.slice(open + 2, i - 1).trim();
      const element = stack.pop();
      if (stack.length === 0 || element?.name !== name) throw new XmlError(`</${name}> doesn't match an open tag.`);
    } else {
      NAME.lastIndex = open + 1;
      const name = NAME.exec(src)?.[0];
      if (!name) throw new XmlError("A tag has no name.");
      const element: XmlElement = { name, attrs: {}, children: [] };
      let j = NAME.lastIndex;
      for (;;) {
        ATTRIBUTE.lastIndex = j;
        const attribute = ATTRIBUTE.exec(src);
        if (!attribute) break;
        element.attrs[attribute[1]] = decodeEntities((attribute[2] ?? attribute[3]).replace(/[\t\n]/g, " "));
        j = ATTRIBUTE.lastIndex;
      }
      TAG_END.lastIndex = j;
      const end = TAG_END.exec(src);
      if (!end) throw new XmlError(`<${name}> isn't closed.`);
      stack[stack.length - 1].children.push(element);
      if (!end[1]) stack.push(element);
      i = TAG_END.lastIndex;
    }
  }
  if (stack.length > 1) throw new XmlError(`<${stack[stack.length - 1].name}> isn't closed.`);
  const root = document.children.find((node): node is XmlElement => typeof node !== "string");
  if (!root) throw new XmlError("There's no XML in this file.");
  return root;
}

function after(src: string, token: string, from: number): number {
  const index = src.indexOf(token, from);
  if (index < 0) throw new XmlError("The file ends in the middle of a tag.");
  return index + token.length;
}

/** Skips <!DOCTYPE …> and similar, including an internal [ … ] part. */
function skipDeclaration(src: string, from: number): number {
  let depth = 0;
  let quote = "";
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "[") depth++;
    else if (c === "]") depth--;
    else if (c === ">" && depth <= 0) return i + 1;
  }
  throw new XmlError("The file ends in the middle of a declaration.");
}

// ---------- reading the tree ----------

/** The name without a namespace prefix: "x:sheet" → "sheet". */
export const localName = (name: string): string => name.slice(name.indexOf(":") + 1);

/** Child elements, optionally only those with this local name. */
export function elements(parent: XmlElement, name?: string): XmlElement[] {
  const out: XmlElement[] = [];
  for (const node of parent.children) {
    if (typeof node !== "string" && (name === undefined || localName(node.name) === name)) out.push(node);
  }
  return out;
}

/** All elements below `root` with this local name, in document order. */
export function descendants(root: XmlElement, name: string): XmlElement[] {
  const out: XmlElement[] = [];
  const stack: XmlNode[] = [...root.children].reverse();
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (typeof node === "string") continue;
    if (localName(node.name) === name) out.push(node);
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
  }
  return out;
}

/** All text inside an element, inline elements included. */
export function textContent(element: XmlElement): string {
  let out = "";
  const stack: XmlNode[] = [...element.children].reverse();
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (typeof node === "string") out += node;
    else for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
  }
  return out;
}

// ---------- writing ----------

// Characters XML 1.0 can't hold at all, not even as &#…; references.
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

export function escapeXml(text: string): string {
  return text.replace(NOT_XML, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "&#13;");
}

export function escapeAttribute(text: string): string {
  return escapeXml(text).replace(/"/g, "&quot;").replace(/\n/g, "&#10;").replace(/\t/g, "&#9;");
}

/** Text for inside <!-- … -->, which can't contain "--". */
export function xmlComment(text: string): string {
  return text.replace(NOT_XML, "").replace(/-(?=-)/g, "- ");
}
