// Reading an .xlsx workbook into plain rows, in the browser, with no dependency.
//
// What comes out is deliberately small: every sheet in the workbook's own order, and for each one its
// rows that hold anything, each cell placed by the column its reference names. A sheet file leaves blank
// cells out altogether, so a row's cells are NOT in consecutive columns, and reading them by position
// would slide every value after a blank into the wrong column.
//
// A cell's value is a string, a number or a boolean. A time of day arrives as "HH:MM" and a date as
// "YYYY-MM-DD", the forms the rest of the site uses: a spreadsheet stores both as a bare number, and
// only the cell's number format says which it is.
import { columnOf, rangeAFormulaFills } from "./cell-names.js";
import { SlabRefusal } from "./refusal.js";
import { xmlTokens } from "./xml.js";
import { openZip } from "./zip.js";

const NOT_A_SPREADSHEET = "That file is not a readable .xlsx spreadsheet.";
const MINUTES_IN_A_DAY = 24 * 60;
const MILLISECONDS_IN_A_DAY = 24 * 60 * 60 * 1000;
/** Day zero of a spreadsheet's date numbers: 30 December 1899, or 1 January 1904 in a workbook that says so. */
const EPOCH_1900 = Date.UTC(1899, 11, 30);
const EPOCH_1904 = Date.UTC(1904, 0, 1);

/** The built-in number formats that are dates or times; every other built-in is a plain number. */
const BUILT_IN_FORMAT_KINDS = new Map([
  [14, "date"], [15, "date"], [16, "date"], [17, "date"],
  [18, "time"], [19, "time"], [20, "time"], [21, "time"],
  [22, "date-and-time"],
  [45, "time"], [46, "time"], [47, "time"],
]);

/** Whether a custom format code shows a date, a time, both or neither. Escaped characters, quoted
 *  text and bracketed sections are literal, so they are removed before looking for the letters:
 *  escapes first, because an escaped quote would otherwise pair with the next real one. The one
 *  bracket that is not literal is an elapsed time, `[h]:mm`, which is a time. */
function formatKind(formatCode) {
  const unescaped = formatCode.replace(/\\./g, "").replace(/"[^"]*"/g, "").toLowerCase();
  const showsElapsedTime = /\[(h+|m+|s+)\]/.test(unescaped);
  const letters = unescaped.replace(/\[[^\]]*\]/g, "");
  const showsTime = showsElapsedTime || /[hs]/.test(letters) || letters.includes("am/pm");
  // A lone "m" is a month unless hours or seconds sit beside it, where it is minutes.
  const showsDate = /[yd]/.test(letters) || (!showsTime && letters.includes("m"));
  if (showsDate && showsTime) return "date-and-time";
  if (showsDate) return "date";
  if (showsTime) return "time";
  return "number";
}

/** For each cell style index, what its number format shows. */
export function readStyleKinds(stylesXml) {
  const customFormats = new Map();
  const kinds = [];
  let insideCellFormats = false;
  for (const token of xmlTokens(stylesXml)) {
    if (token.type === "open" && token.name === "numFmt") {
      customFormats.set(Number(token.attributes.numFmtId), formatKind(token.attributes.formatCode ?? ""));
    } else if (token.type === "open" && token.name === "cellXfs") {
      insideCellFormats = !token.selfClosing;
    } else if (token.type === "close" && token.name === "cellXfs") {
      insideCellFormats = false;
    } else if (insideCellFormats && token.type === "open" && token.name === "xf") {
      const formatId = Number(token.attributes.numFmtId ?? 0);
      kinds.push(customFormats.get(formatId) ?? BUILT_IN_FORMAT_KINDS.get(formatId) ?? "number");
    }
  }
  return kinds;
}

/** The text of every string item (`<si>`, or a cell's inline `<is>`) in a part. A string can be split
 *  into formatted runs, which are joined; a phonetic run is a pronunciation guide beside the text, not
 *  part of it, and is left out. */
function readStringItems(xml, itemName) {
  const items = [];
  let current = null;
  let insideText = false;
  let phoneticDepth = 0;
  for (const token of xmlTokens(xml)) {
    if (token.type === "open") {
      if (token.name === itemName) current = token.selfClosing ? null : "";
      else if (token.name === "rPh" && !token.selfClosing) phoneticDepth += 1;
      else if (token.name === "t" && !token.selfClosing) insideText = true;
      if (token.name === itemName && token.selfClosing) items.push("");
    } else if (token.type === "close") {
      if (token.name === itemName && current !== null) {
        items.push(current);
        current = null;
      } else if (token.name === "rPh") phoneticDepth -= 1;
      else if (token.name === "t") insideText = false;
    } else if (insideText && current !== null && phoneticDepth === 0) {
      current += token.text;
    }
  }
  return items;
}

function twoDigits(value) {
  return String(value).padStart(2, "0");
}

/** The ISO date `wholeDays` after the epoch, or null when that is no date at all. */
function dateText(wholeDays, epoch) {
  const date = new Date(epoch + wholeDays * MILLISECONDS_IN_A_DAY);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getUTCFullYear()}-${twoDigits(date.getUTCMonth() + 1)}-${twoDigits(date.getUTCDate())}`;
}

function timeText(minutesIntoDay) {
  return `${twoDigits(Math.floor(minutesIntoDay / 60))}:${twoDigits(minutesIntoDay % 60)}`;
}

/** A numeric cell's value as the site writes it, given what its number format shows. A number that
 *  its format cannot make a date of stays the number it is. */
function numberValue(text, kind, epoch) {
  const number = Number(text);
  if (!Number.isFinite(number)) return text;
  if (kind === "number") return number;
  // Rounded once, to the minute, and the date taken from the same total: a time a few seconds before
  // midnight rounds up into the next day, and a date worked out separately would stay a day behind.
  const totalMinutes = Math.round(number * MINUTES_IN_A_DAY);
  const minutesIntoDay = ((totalMinutes % MINUTES_IN_A_DAY) + MINUTES_IN_A_DAY) % MINUTES_IN_A_DAY;
  if (kind === "time") return timeText(minutesIntoDay);
  const date = dateText(kind === "date" ? Math.floor(number) : (totalMinutes - minutesIntoDay) / MINUTES_IN_A_DAY, epoch);
  if (date === null) return number;
  return kind === "date" ? date : `${date}T${timeText(minutesIntoDay)}`;
}

/** A cell that holds a formula error. It is handed on as the cell's value and not refused here,
 *  because only the slab's reader knows whether the cell is in a column its fort keeps to the slab. */
export class FormulaError {
  constructor(reference, sheetName, shown) {
    this.reference = reference;
    this.sheetName = sheetName;
    this.shown = shown;
  }

  refusal() {
    return new SlabRefusal(`Cell ${this.reference} of the \`${this.sheetName}\` tab holds a formula error (${this.shown}); correct the cell and upload again.`);
  }
}

/** One sheet's rows that hold anything: `{ number, cells, formulaColumns }`, `cells` a Map from 1-based
 *  column to value and `formulaColumns` the columns whose cell holds a formula, stored result or none. */
export function readSheetRows(sheetXml, sheetName, sharedStrings, styleKinds, epoch) {
  const rows = [];
  let row = null;
  let cell = null;
  let capture = null; // "value" inside <v>, "inline" inside an inline string's <t>
  let phoneticDepth = 0;
  let previousRowNumber = 0;
  const filledRanges = [];
  let widestColumn = 0;

  function finishCell() {
    const { reference, type, style, valueText, inlineText } = cell;
    let value = null;
    // A cell can be present and hold nothing, and Number("") is 0: without the check for an empty
    // value, a blank string cell would read as the workbook's first shared string.
    if (type === "s") value = valueText === "" ? null : sharedStrings[Number(valueText)] ?? null;
    else if (type === "inlineStr") value = inlineText;
    else if (type === "str" || type === "d") value = valueText;
    else if (type === "b") value = valueText === "" ? null : valueText === "1";
    else if (type === "e") value = new FormulaError(reference, sheetName, valueText);
    else if (valueText !== "") value = numberValue(valueText, styleKinds[style] ?? "number", epoch);
    if (value !== null && value !== "") row.cells.set(cell.column, value);
  }

  for (const token of xmlTokens(sheetXml)) {
    if (token.type === "open") {
      if (token.name === "row") {
        const number = Number(token.attributes.r) || previousRowNumber + 1;
        previousRowNumber = number;
        row = { number, cells: new Map(), formulaColumns: new Set(), nextColumn: 1 };
        if (token.selfClosing) row = null;
      } else if (token.name === "c" && row) {
        const column = token.attributes.r ? columnOf(token.attributes.r) : row.nextColumn;
        row.nextColumn = column + 1;
        widestColumn = Math.max(widestColumn, column);
        cell = {
          column,
          reference: token.attributes.r ?? `in row ${row.number}`,
          type: token.attributes.t ?? "n",
          style: Number(token.attributes.s ?? 0),
          valueText: "",
          inlineText: "",
        };
        if (token.selfClosing) cell = null;
      } else if (cell && token.name === "f") {
        row.formulaColumns.add(cell.column);
        // One formula can fill a whole range, and only the cell it is written in carries it: the rest
        // of the range holds stored results that look like values someone typed.
        const range = rangeAFormulaFills(token.attributes);
        if (range) filledRanges.push(range);
      }
      else if (cell && token.name === "v" && !token.selfClosing) capture = "value";
      else if (cell && token.name === "rPh" && !token.selfClosing) phoneticDepth += 1;
      else if (cell && token.name === "t" && !token.selfClosing && phoneticDepth === 0) capture = "inline";
    } else if (token.type === "close") {
      if (token.name === "v" || token.name === "t") capture = null;
      else if (token.name === "rPh") phoneticDepth -= 1;
      else if (token.name === "c" && cell) {
        finishCell();
        cell = null;
      } else if (token.name === "row" && row) {
        if (row.cells.size > 0) rows.push({ number: row.number, cells: row.cells, formulaColumns: row.formulaColumns });
        row = null;
      }
    } else if (cell && capture === "value") cell.valueText += token.text;
    else if (cell && capture === "inline") cell.inlineText += token.text;
  }
  for (const range of filledRanges) {
    for (const filled of rows) {
      if (filled.number < range.firstRow || filled.number > range.lastRow) continue;
      // No further than the sheet's cells go: a range may name every column a sheet can have.
      for (let column = range.firstColumn; column <= Math.min(range.lastColumn, widestColumn); column += 1) filled.formulaColumns.add(column);
    }
  }
  return rows;
}

/** Where a workbook relationship's target lives inside the archive. A target is relative to `xl/`
 *  unless it starts with a slash, which makes it relative to the archive's root; either way it may
 *  step through `.` and `..`. */
function partPath(target) {
  const segments = [];
  for (const segment of (target.startsWith("/") ? target : `xl/${target}`).split("/")) {
    if (segment === "..") segments.pop();
    else if (segment !== "" && segment !== ".") segments.push(segment);
  }
  return segments.join("/");
}

/** Open a workbook held in the bytes of an .xlsx file, without reading any sheet. Resolves
 *  `{ archive, readText, sheets, workbookPath, sharedStrings, styleKinds, epoch }`: `sheets` lists
 *  `{ name, path }` in the workbook's tab order, `path` the sheet's part of the archive or null when
 *  the file has none for it, and `readText(path)` resolves a part's text. Throws a SlabRefusal when
 *  the file is not a readable workbook. */
export async function openWorkbook(bytes) {
  const archive = openZip(bytes);
  // ignoreBOM keeps a byte order mark in the text, so a part written back starts as it started.
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const readText = async (name) => decoder.decode(await archive.read(name));
  const workbookPath = "xl/workbook.xml";
  if (!archive.has(workbookPath) || !archive.has("xl/_rels/workbook.xml.rels")) {
    throw new SlabRefusal(NOT_A_SPREADSHEET);
  }

  // The shared strings and the styles are found the way the sheets are, through the workbook's
  // relationships, because a writer may name those parts as it likes.
  const targets = new Map();
  const partOfType = { sharedStrings: "xl/sharedStrings.xml", styles: "xl/styles.xml" };
  for (const token of xmlTokens(await readText("xl/_rels/workbook.xml.rels"))) {
    if (token.type !== "open" || token.name !== "Relationship") continue;
    const target = token.attributes.Target ?? "";
    targets.set(token.attributes.Id, target);
    const type = (token.attributes.Type ?? "").split("/").at(-1);
    if (Object.hasOwn(partOfType, type) && target) partOfType[type] = partPath(target);
  }

  const sheets = [];
  let epoch = EPOCH_1900;
  for (const token of xmlTokens(await readText(workbookPath))) {
    if (token.type !== "open") continue;
    if (token.name === "workbookPr" && ["1", "true"].includes(token.attributes.date1904)) epoch = EPOCH_1904;
    if (token.name === "sheet") {
      const target = targets.get(token.attributes.id);
      const path = target ? partPath(target) : null;
      sheets.push({ name: token.attributes.name ?? "", path: path !== null && archive.has(path) ? path : null });
    }
  }

  const sharedStrings = archive.has(partOfType.sharedStrings)
    ? readStringItems(await readText(partOfType.sharedStrings), "si")
    : [];
  const styleKinds = archive.has(partOfType.styles) ? readStyleKinds(await readText(partOfType.styles)) : [];
  return { archive, readText, sheets, workbookPath, sharedStrings, styleKinds, epoch };
}

/** Read a workbook from the bytes of an .xlsx file. Resolves `{ sheets: [{ name, rows }] }` in the
 *  workbook's tab order; throws a SlabRefusal when the file is not a readable workbook. A cell that
 *  holds a formula error has a FormulaError for its value. A sheet whose name `isLeftUnread` accepts is
 *  listed with no rows, and its part of the file is never opened. */
export async function readWorkbook(bytes, { isLeftUnread = () => false } = {}) {
  const workbook = await openWorkbook(bytes);
  const sheets = [];
  for (const entry of workbook.sheets) {
    if (isLeftUnread(entry.name)) {
      sheets.push({ name: entry.name, rows: [] });
      continue;
    }
    if (entry.path === null) throw new SlabRefusal(NOT_A_SPREADSHEET);
    const sheetXml = await workbook.readText(entry.path);
    sheets.push({ name: entry.name, rows: readSheetRows(sheetXml, entry.name, workbook.sharedStrings, workbook.styleKinds, workbook.epoch) });
  }
  return { sheets };
}
