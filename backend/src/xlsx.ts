// Excel (.xlsx) files for the texts table: a writer for one sheet of text cells, and a reader for the first
// worksheet of files saved by Excel, Numbers or Google Sheets (shared strings, rich text, inline strings,
// numbers, booleans, formula results, cells with gaps).

import { descendants, elements, escapeAttribute, escapeXml, localName, parseXml, textContent, type XmlElement } from "./xml.ts";
import { readZip, type ZipFile } from "./zip.ts";

export class XlsxError extends Error {}

export type SheetRow = { /** 1-based, as Excel shows it */ number: number; cells: string[] };

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const PACKAGE_RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAX_PART = 32 * 1024 * 1024;

/** 0 → A, 25 → Z, 26 → AA. */
export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function columnIndex(reference: string): number {
  let index = 0;
  for (const letter of /^[A-Za-z]*/.exec(reference)?.[0].toUpperCase() ?? "") index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

// Excel writes characters XML can't hold (and carriage returns) as _xHHHH_, and a literal "_x0041_" as "_x005F_x0041_".
const toExcel = (text: string) => text
  .replace(/_(x[0-9A-Fa-f]{4}_)/g, "_x005F_$1")
  .replace(/[\u0000-\u0008\u000B-\u001F￾￿]/g, (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`);
const fromExcel = (text: string) => text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));

// ---------- writing ----------

// Fonts: regular, bold. Fills: the two Excel requires, then light grey. Borders: none, thin line below.
// Cell formats: 0 default, 1 header (bold, grey, line below), 2 body; 1 and 2 are text (@), wrapped, top-aligned.
const STYLES = HEAD + `<styleSheet xmlns="${MAIN}">`
  + '<fonts count="2"><font><sz val="12"/><name val="Arial"/><family val="2"/></font><font><b/><sz val="12"/><name val="Arial"/><family val="2"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>'
  + '<border><left/><right/><top/><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'
  + '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
  + "</styleSheet>";

/**
 * The parts of a workbook with one sheet: the first row is a bold, frozen header; every cell is text
 * (kept in sharedStrings, so Excel never reads a text as a number or formula). Widths are in characters.
 */
export function xlsxFiles(sheetName: string, rows: string[][], widths: number[]): ZipFile[] {
  const strings = new Map<string, number>();
  let references = 0;
  const shared = (text: string) => {
    references++;
    let index = strings.get(text);
    if (index === undefined) {
      index = strings.size;
      strings.set(text, index);
    }
    return index;
  };
  const sheetData = rows.map((cells, r) => {
    const style = r === 0 ? 1 : 2;
    const xml = cells.map((text, c) => (text === "" ? "" : `<c r="${columnName(c)}${r + 1}" s="${style}" t="s"><v>${shared(text)}</v></c>`)).join("");
    return `<row r="${r + 1}">${xml}</row>`;
  }).join("");
  const columns = Math.max(1, rows[0]?.length ?? 0, widths.length);
  const cols = Array.from({ length: columns }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${widths[i] ?? 20}" customWidth="1" style="2"/>`).join("");
  const sheet = HEAD + `<worksheet xmlns="${MAIN}" xmlns:r="${RELS}">`
    + `<dimension ref="A1:${columnName(columns - 1)}${Math.max(rows.length, 1)}"/>`
    + '<sheetViews><sheetView tabSelected="1" workbookViewId="0">'
    + '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>'
    + "</sheetView></sheetViews>"
    + '<sheetFormatPr defaultRowHeight="16"/>'
    + `<cols>${cols}</cols>`
    + `<sheetData>${sheetData}</sheetData>`
    + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>'
    + "</worksheet>";
  const sharedStrings = HEAD + `<sst xmlns="${MAIN}" count="${references}" uniqueCount="${strings.size}">`
    + [...strings.keys()].map((text) => `<si><t xml:space="preserve">${escapeXml(toExcel(text))}</t></si>`).join("")
    + "</sst>";
  return [
    {
      name: "[Content_Types].xml",
      data: HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + `<Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/>`
        + `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/>`
        + `<Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/>`
        + `<Override PartName="/xl/sharedStrings.xml" ContentType="${TYPE}.sharedStrings+xml"/>`
        + "</Types>",
    },
    {
      name: "_rels/.rels",
      data: HEAD + `<Relationships xmlns="${PACKAGE_RELS}"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      data: HEAD + `<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><bookViews><workbookView/></bookViews>`
        + `<sheets><sheet name="${escapeAttribute(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: HEAD + `<Relationships xmlns="${PACKAGE_RELS}">`
        + `<Relationship Id="rId1" Type="${RELS}/worksheet" Target="worksheets/sheet1.xml"/>`
        + `<Relationship Id="rId2" Type="${RELS}/styles" Target="styles.xml"/>`
        + `<Relationship Id="rId3" Type="${RELS}/sharedStrings" Target="sharedStrings.xml"/>`
        + "</Relationships>",
    },
    { name: "xl/styles.xml", data: STYLES },
    { name: "xl/sharedStrings.xml", data: sharedStrings },
    { name: "xl/worksheets/sheet1.xml", data: sheet },
  ];
}

// ---------- reading ----------

type Relationship = { id: string; type: string; target: string };

function relationships(xml: XmlElement | null, folder: string): Relationship[] {
  if (!xml) return [];
  return elements(xml, "Relationship")
    .filter((r) => r.attrs.TargetMode !== "External")
    .map((r) => ({ id: r.attrs.Id ?? "", type: r.attrs.Type ?? "", target: resolvePath(folder, r.attrs.Target ?? "") }));
}

/** A relationship target, relative to the folder of the part that points to it ("/…" is from the root). */
function resolvePath(folder: string, target: string): string {
  const out: string[] = [];
  for (const part of (target.startsWith("/") ? target : folder + target).split("/")) {
    if (part === "..") out.pop();
    else if (part !== "." && part !== "") out.push(part);
  }
  return out.join("/");
}

/** Text of a shared string or inline string: plain <t>, or rich-text runs <r><t>; phonetic hints (<rPh>) are skipped. */
function richText(element: XmlElement): string {
  let out = "";
  for (const node of elements(element)) {
    const name = localName(node.name);
    if (name === "t") out += textContent(node);
    else if (name === "r") for (const t of elements(node, "t")) out += textContent(t);
  }
  return fromExcel(out);
}

function cellText(cell: XmlElement, shared: string[]): string {
  const v = elements(cell, "v")[0];
  const raw = v ? textContent(v) : "";
  switch (cell.attrs.t ?? "n") {
    case "s":
      return shared[Number(raw)] ?? "";
    case "inlineStr": {
      const inline = elements(cell, "is")[0];
      return inline ? richText(inline) : raw;
    }
    case "str":
      return fromExcel(raw);
    case "b":
      return raw === "1" ? "TRUE" : raw === "0" ? "FALSE" : raw;
    case "e":
      return "";
    case "n": {
      const number = Number(raw);
      return raw.trim() !== "" && Number.isFinite(number) ? String(number) : raw;
    }
    default:
      return raw; // "d": an ISO date
  }
}

/** The rows of the workbook's first worksheet (the first visible one, if the first is hidden). */
export async function readXlsx(bytes: Uint8Array): Promise<SheetRow[]> {
  const zip = readZip(bytes);
  const decoder = new TextDecoder();
  const read = async (path: string): Promise<XmlElement | null> => {
    const data = await zip.read(path, MAX_PART);
    return data ? parseXml(decoder.decode(data)) : null;
  };
  const workbookPath = relationships(await read("_rels/.rels"), "").find((r) => r.type.endsWith("/officeDocument"))?.target ?? "xl/workbook.xml";
  const workbook = await read(workbookPath);
  if (!workbook) throw new XlsxError("no workbook");
  const folder = workbookPath.slice(0, workbookPath.lastIndexOf("/") + 1);
  const rels = relationships(await read(`${folder}_rels/${workbookPath.slice(folder.length)}.rels`), folder);
  const sheets = descendants(workbook, "sheet").map((sheet) => {
    const id = Object.entries(sheet.attrs).find(([name]) => localName(name) === "id")?.[1];
    return { hidden: sheet.attrs.state === "hidden" || sheet.attrs.state === "veryHidden", target: rels.find((r) => r.id === id && r.type.endsWith("/worksheet"))?.target };
  }).filter((sheet) => sheet.target);
  const sheetPath = (sheets.find((sheet) => !sheet.hidden) ?? sheets[0])?.target
    ?? zip.names.find((name) => /^xl\/worksheets\/[^/]+\.xml$/i.test(name));
  const sheet = sheetPath ? await read(sheetPath) : null;
  if (!sheet) throw new XlsxError("no sheet");
  const sharedPath = rels.find((r) => r.type.endsWith("/sharedStrings"))?.target ?? `${folder}sharedStrings.xml`;
  const sst = await read(sharedPath);
  const shared = sst ? elements(sst, "si").map(richText) : [];

  const rows: SheetRow[] = [];
  let number = 0;
  for (const row of descendants(sheet, "row")) {
    number = Number(row.attrs.r) || number + 1;
    const cells: string[] = [];
    let column = -1;
    for (const cell of elements(row, "c")) {
      const index = cell.attrs.r ? columnIndex(cell.attrs.r) : -1;
      column = index >= 0 ? index : column + 1;
      if (column > 16383) break;
      const text = cellText(cell, shared);
      if (text !== "") cells[column] = text;
    }
    rows.push({ number, cells: Array.from(cells, (cell) => cell ?? "") });
  }
  return rows;
}
