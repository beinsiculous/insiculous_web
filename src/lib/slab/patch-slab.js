// Changing a slab: the bytes of the fort's .xlsx in, the same file with a few cells changed out.
//
// The file stays the fort's own. A sheet is changed in its own text, at the rows and cells an edit
// names and nowhere else, so its formatting, drawings, links and validations come back as they were;
// every other part of the archive goes back byte for byte. Rows are never renumbered: a removed row
// is emptied under the headers the site reads and its line stays, and an added row goes under the
// last row that holds anything.
//
// A formula is never written over, whoever asks, and a row that holds one is not removed. A cell that
// is written loses the link it carried, which would otherwise go on opening the old address. When the
// file has a formula anywhere, the workbook is told to work everything out again when it is next
// opened, because a stored result may have been made from a cell that has since changed.
//
// Everything happens in the visitor's browser, and nothing here makes a request.
import { cellName } from "./cell-names.js";
import { cellKind, writtenForm } from "./cell-kinds.js";
import { SLAB_TABS } from "./contract.js";
import { layoutOfTab, sheetOfTab } from "./read-slab.js";
import { SlabRefusal } from "./refusal.js";
import { sheetSpans } from "./sheet-spans.js";
import { writeZip } from "./write-zip.js";
import { openWorkbook, readSheetRows } from "./xlsx.js";
import { xmlTokens } from "./xml.js";

const EMPTY = Object.freeze({ form: "empty" });
/** The workbook's elements that come after the one that says how it calculates, in the order the
 *  format gives them: a spreadsheet program refuses a workbook part whose elements are out of order. */
const AFTER_THE_CALCULATION_ELEMENT = ["oleSize", "customWorkbookViews", "pivotCaches", "smartTagPr", "smartTagTypes", "webPublishing", "fileRecoveryPr", "webPublishObjects", "extLst"];
const HAS_A_FORMULA = /<(?:[A-Za-z_][\w.-]*:)?f[\s/>]/;

function escapeText(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** `xml` with each of `replacements`, `{ start, end, text }`, made. An insertion (`start` equal to
 *  `end`) lands before a replacement that starts where it does, and insertions at one place keep the
 *  order they were given in. */
function withReplacements(xml, replacements) {
  const ordered = replacements
    .map((replacement, index) => ({ ...replacement, index }))
    .sort((first, second) => first.start - second.start || (first.end - first.start) - (second.end - second.start) || first.index - second.index);
  let patched = "";
  let position = 0;
  for (const { start, end, text } of ordered) {
    patched += xml.slice(position, start) + text;
    position = end;
  }
  return patched + xml.slice(position);
}

/** A cell's element. A cell emptied keeps its formatting, and one that had none is not written. */
function cellXml(prefix, reference, style, written) {
  const open = `<${prefix}c r="${reference}"${style === null ? "" : ` s="${style}"`}`;
  if (written.form === "empty") return style === null ? "" : `${open}/>`;
  if (written.form === "text") {
    // The text is written in the cell and not among the shared strings: that part is another entry of
    // the archive, and every entry left alone is one more that cannot be damaged.
    return `${open} t="inlineStr"><${prefix}is><${prefix}t xml:space="preserve">${escapeText(written.text)}</${prefix}t></${prefix}is></${prefix}c>`;
  }
  return `${open}${written.form === "boolean" ? ' t="b"' : ""}><${prefix}v>${written.text}</${prefix}v></${prefix}c>`;
}

/** One sheet being patched: where its rows are, how its tab is laid out, and what is to be written. */
class SheetPatch {
  constructor(tab, xml, layout, workbook) {
    this.tab = tab;
    this.xml = xml;
    this.layout = layout;
    this.workbook = workbook;
    this.spans = sheetSpans(xml);
    if (this.spans.sheetData === null) throw new SlabRefusal("That file is not a readable .xlsx spreadsheet.");
    this.rowOf = new Map(this.spans.rows.map((row) => [row.number, row]));
    /** By row number, a map from column to what is written there. */
    this.changes = new Map();
    this.lastHeadingRow = layout.rulesRowNumber ?? layout.headerRowNumber;
    // Rows that carry formatting and hold nothing do not count as used, and are written into.
    let lastUsedRow = this.lastHeadingRow;
    for (const row of this.spans.rows) {
      if (row.number > lastUsedRow && row.cells.some((cell) => cell.hasValue || cell.hasFormula)) lastUsedRow = row.number;
    }
    this.nextRowNumber = lastUsedRow + 1;
  }

  cellAt(rowNumber, column) {
    return this.rowOf.get(rowNumber)?.cells.find((cell) => cell.column === column) ?? null;
  }

  holdsAFormula(rowNumber, column) {
    return this.cellAt(rowNumber, column)?.hasFormula === true
      || this.spans.filledRanges.some((range) => rowNumber >= range.firstRow && rowNumber <= range.lastRow && column >= range.firstColumn && column <= range.lastColumn);
  }

  rowIsFixed(rowNumber) {
    return (this.rowOf.get(rowNumber)?.cells ?? []).some((cell) => cell.hasFormula)
      || this.spans.filledRanges.some((range) => rowNumber >= range.firstRow && rowNumber <= range.lastRow);
  }

  /** The nearest cell above `rowNumber` in `column`, under the headings, that holds a value of some
   *  kind: what the column usually holds, for a cell that has no kind of its own. */
  cellAbove(rowNumber, column) {
    for (let index = this.spans.rows.length - 1; index >= 0; index -= 1) {
      const row = this.spans.rows[index];
      if (row.number >= rowNumber || row.number <= this.lastHeadingRow) continue;
      const cell = row.cells.find((candidate) => candidate.column === column);
      if (cell && cell.hasValue && !cell.hasFormula && cellKind(cell, this.workbook.styleKinds) !== null) return cell;
    }
    return null;
  }

  columnOfHeader(header) {
    const column = this.layout.columnOf.get(header);
    if (column === undefined) throw new SlabRefusal(`The \`${this.tab}\` tab has no \`${header}\` column.`);
    return column;
  }

  checkRowNumber(rowNumber) {
    if (!Number.isInteger(rowNumber) || rowNumber <= this.lastHeadingRow) {
      throw new SlabRefusal(`Row ${rowNumber} of the \`${this.tab}\` tab is not one of its rows.`);
    }
  }

  set(rowNumber, header, value) {
    this.checkRowNumber(rowNumber);
    const column = this.columnOfHeader(header);
    const where = `Cell ${cellName(column, rowNumber)} of the \`${this.tab}\` tab`;
    if (this.holdsAFormula(rowNumber, column)) {
      throw new SlabRefusal(`${where} holds a formula, which is changed in the spreadsheet and not here.`);
    }
    const own = this.cellAt(rowNumber, column);
    const ownKind = own === null ? null : cellKind(own, this.workbook.styleKinds);
    const usual = ownKind === null ? this.cellAbove(rowNumber, column) : null;
    const kind = ownKind ?? (usual === null ? null : cellKind(usual, this.workbook.styleKinds));
    const isFirm = own !== null && ownKind !== null && own.hasValue;
    const written = writtenForm(kind, isFirm, value, this.workbook.epoch, where);
    // A plain number under a date's format would be shown, and read back, as a date. So the column's
    // usual formatting is taken only with its usual kind, and a blank cell formatted for a date loses
    // that format to a number typed into it.
    const isABareNumberUnderADate = ["date", "time", "date-and-time"].includes(kind) && !written.inKind && ["number", "boolean"].includes(written.form);
    // A blank cell's own format gives way to the column's: under a plain one a date is a bare number.
    const taken = usual !== null && written.inKind && written.form !== "empty" ? usual.style : null;
    const style = isABareNumberUnderADate ? null : taken ?? own?.style ?? null;
    if (!this.changes.has(rowNumber)) this.changes.set(rowNumber, new Map());
    this.changes.get(rowNumber).set(column, { ...written, style: /^\d+$/.test(style ?? "") ? style : null });
    // A row written past the last one is a used row from here on, so a row added later goes under it.
    if (written.form !== "empty" && rowNumber >= this.nextRowNumber) this.nextRowNumber = rowNumber + 1;
    return written;
  }

  remove(rowNumber) {
    this.checkRowNumber(rowNumber);
    if (this.rowIsFixed(rowNumber)) {
      throw new SlabRefusal(`Row ${rowNumber} of the \`${this.tab}\` tab holds a formula, so it is removed in the spreadsheet and not here.`);
    }
    for (const header of this.layout.columnOf.keys()) this.set(rowNumber, header, null);
  }

  append(cells) {
    const rowNumber = this.nextRowNumber;
    const written = Object.entries(cells).map(([header, value]) => this.set(rowNumber, header, value));
    if (!written.some((cell) => cell.form !== "empty")) {
      throw new SlabRefusal(`A row added to the \`${this.tab}\` tab needs something in it.`);
    }
    return rowNumber;
  }

  /** The sheet's text with everything written. */
  patched() {
    const { prefix, sheetData } = this.spans;
    const replacements = [];
    const newRows = [];
    for (const [rowNumber, cells] of [...this.changes].sort(([first], [second]) => first - second)) {
      const columns = [...cells].sort(([first], [second]) => first - second);
      const xmlOf = ([column, written]) => cellXml(prefix, cellName(column, rowNumber), written.style, written);
      const row = this.rowOf.get(rowNumber);
      if (row === undefined) {
        const added = columns.map(xmlOf).join("");
        if (added !== "") newRows.push({ number: rowNumber, text: `<${prefix}row r="${rowNumber}">${added}</${prefix}row>` });
        continue;
      }
      // A cell that does not say its column is placed by counting, so one emptied or added before it
      // would move it: each such cell of the row is given its own reference first.
      for (const cell of row.cells) {
        if (!cell.hasReference && !cells.has(cell.column)) replacements.push({ start: cell.nameEnd, end: cell.nameEnd, text: ` r="${cellName(cell.column, rowNumber)}"` });
      }
      const inserted = [];
      for (const entry of columns) {
        const [column] = entry;
        const existing = row.cells.find((cell) => cell.column === column);
        if (existing) replacements.push({ start: existing.start, end: existing.end, text: xmlOf(entry) });
        else if (xmlOf(entry) !== "") inserted.push({ column, text: xmlOf(entry) });
      }
      if (inserted.length === 0) continue;
      // The row's `spans` is a hint of which columns it uses, and a cell added outside it makes it wrong.
      const spans = /\s(?:[A-Za-z_][\w.-]*:)?spans\s*=\s*(?:"[^"]*"|'[^']*')/.exec(row.openTag);
      if (spans) replacements.push({ start: row.start + spans.index, end: row.start + spans.index + spans[0].length, text: "" });
      if (row.selfClosing) {
        replacements.push({ start: row.end - 2, end: row.end, text: `>${inserted.map((cell) => cell.text).join("")}</${prefix}row>` });
        continue;
      }
      for (const { column, text } of inserted) {
        const next = row.cells.find((cell) => cell.column > column);
        const position = next ? next.start : row.contentEnd;
        replacements.push({ start: position, end: position, text });
      }
    }
    // A sheet with headers has a `sheetData` with something in it, so it is never one empty tag here.
    for (const { number, text } of newRows) {
      const next = this.spans.rows.find((row) => row.number > number);
      const position = next ? next.start : sheetData.contentEnd;
      replacements.push({ start: position, end: position, text });
    }
    replacements.push(...this.linksDropped());
    return withReplacements(this.xml, replacements);
  }

  /** The removals of the links of the cells written. A link is kept beside the rows, with its
   *  address in another part, so a cell given new text would go on opening the old address. The whole
   *  element goes with its last link, since the format allows no empty one. A link over several cells
   *  is left. */
  linksDropped() {
    const { hyperlinks } = this.spans;
    if (hyperlinks === null) return [];
    const isWritten = ({ range }) => range !== null && range.firstRow === range.lastRow && range.firstColumn === range.lastColumn
      && this.changes.get(range.firstRow)?.has(range.firstColumn) === true;
    const dropped = hyperlinks.links.filter(isWritten);
    if (dropped.length === 0) return [];
    if (dropped.length === hyperlinks.links.length) return [{ start: hyperlinks.start, end: hyperlinks.end, text: "" }];
    return dropped.map((link) => ({ start: link.start, end: link.end, text: "" }));
  }
}

/** The workbook part's text, saying that everything is to be calculated again when the file is opened. */
export function withRecalculation(workbookXml) {
  let depth = 0;
  let prefix = "";
  let rootClose = null;
  let follower = null;
  for (const token of xmlTokens(workbookXml)) {
    if (token.type === "open") {
      if (depth === 0) prefix = token.qualifiedName.slice(0, token.qualifiedName.length - token.name.length);
      if (depth === 1 && token.name === "calcPr") {
        const tag = workbookXml.slice(token.start, token.end);
        const nameEnd = token.start + 1 + token.qualifiedName.length;
        const said = /\sfullCalcOnLoad\s*=\s*(?:"[^"]*"|'[^']*')/.exec(tag);
        return said
          ? withReplacements(workbookXml, [{ start: token.start + said.index, end: token.start + said.index + said[0].length, text: ' fullCalcOnLoad="1"' }])
          : withReplacements(workbookXml, [{ start: nameEnd, end: nameEnd, text: ' fullCalcOnLoad="1"' }]);
      }
      if (depth === 1 && follower === null && AFTER_THE_CALCULATION_ELEMENT.includes(token.name)) follower = token.start;
      if (!token.selfClosing) depth += 1;
    } else if (token.type === "close") {
      depth -= 1;
      if (depth === 0) rootClose = token.start;
    }
  }
  const position = follower ?? rootClose;
  if (position === null) throw new SlabRefusal("That file is not a readable .xlsx spreadsheet.");
  return withReplacements(workbookXml, [{ start: position, end: position, text: `<${prefix}calcPr fullCalcOnLoad="1"/>` }]);
}

/** Change a slab. `bytes` is the .xlsx file and `edits` a list, made in order, of
 *  `{ kind: "set", tab, rowNumber, header, value }` (a value of null or nothing typed empties the cell),
 *  `{ kind: "remove", tab, rowNumber }` and `{ kind: "append", tab, cells }`, `cells` keyed by header.
 *  `tab` is one of the ten as the contract names it, `header` a header the site reads on it, without
 *  its marks, and `rowNumber` the row of the spreadsheet.
 *
 *  `appendBelow` names, for any tab, a row that added rows go under even when it is empty: a row
 *  emptied by an earlier patch is still that row to whoever compares two files by row number, and a
 *  new row written into it would read as the old one changed.
 *
 *  Resolves `{ ok: true, bytes, appended }`, `appended` the row each `append` was given, in the edits'
 *  order; or `{ ok: false, reason, editIndex }`, one sentence and the edit it is about, with nothing
 *  changed. The file that comes back has not been checked as a slab: readSlab is still the judge of that. */
export async function patchSlab(bytes, edits, { appendBelow = {} } = {}) {
  let editIndex = null;
  try {
    const workbook = await openWorkbook(bytes);
    const patches = new Map();
    async function patchOf(tab) {
      if (patches.has(tab)) return patches.get(tab);
      const sheet = SLAB_TABS.some((contract) => contract.tab === tab) ? sheetOfTab(workbook.sheets, tab) : undefined;
      if (sheet === undefined || sheet.path === null) throw new SlabRefusal(`The slab has no \`${tab}\` tab.`);
      const xml = await workbook.readText(sheet.path);
      const rows = readSheetRows(xml, sheet.name, workbook.sharedStrings, workbook.styleKinds, workbook.epoch);
      const layout = layoutOfTab(tab, { name: sheet.name, rows });
      if (layout.headerRowNumber === null) {
        throw new SlabRefusal(`The \`${tab}\` tab has no headers yet; set the tab up in the spreadsheet first.`);
      }
      const patch = new SheetPatch(tab, xml, layout, workbook);
      const floor = Object.hasOwn(appendBelow, tab) ? appendBelow[tab] : null;
      if (Number.isInteger(floor) && floor >= patch.nextRowNumber) patch.nextRowNumber = floor + 1;
      patches.set(tab, { patch, path: sheet.path });
      return patches.get(tab);
    }

    const appended = [];
    for (const [index, edit] of edits.entries()) {
      editIndex = index;
      const { patch } = await patchOf(edit.tab);
      if (edit.kind === "set") patch.set(edit.rowNumber, edit.header, edit.value);
      else if (edit.kind === "remove") patch.remove(edit.rowNumber);
      else if (edit.kind === "append") appended.push(patch.append(edit.cells));
      else throw new TypeError(`patchSlab does not know the edit ${JSON.stringify(edit.kind)}.`);
    }
    editIndex = null;

    const encoder = new TextEncoder();
    const replaced = new Map();
    for (const { patch, path } of patches.values()) replaced.set(path.toLowerCase(), patch.patched());
    let hasAFormula = false;
    for (const sheet of workbook.sheets) {
      if (hasAFormula || sheet.path === null) continue;
      hasAFormula = HAS_A_FORMULA.test(replaced.get(sheet.path.toLowerCase()) ?? await workbook.readText(sheet.path));
    }
    if (hasAFormula) replaced.set(workbook.workbookPath.toLowerCase(), withRecalculation(await workbook.readText(workbook.workbookPath)));

    const entries = workbook.archive.entries().map((entry) => {
      const text = replaced.get(entry.name.toLowerCase());
      return text === undefined ? entry : { name: entry.name, content: encoder.encode(text), modifiedTime: entry.modifiedTime, modifiedDate: entry.modifiedDate };
    });
    return { ok: true, bytes: await writeZip(entries), appended };
  } catch (error) {
    if (error instanceof SlabRefusal) return { ok: false, reason: error.message, editIndex };
    throw error;
  }
}
