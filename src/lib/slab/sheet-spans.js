// Where a sheet's rows and cells are in its own text.
//
// A slab that is changed on the site stays the fort's own file: patch-slab.js replaces, inserts or
// empties only the rows and cells it means to, and leaves every other character of the part as it was
// written. So it needs to know where each one starts and stops, which the reader (xlsx.js) never did.
import { columnOf, rangeAFormulaFills, rangeOf } from "./cell-names.js";
import { xmlTokens } from "./xml.js";

/** The rows and cells of a sheet part, by position in `xml`. Resolves to
 *  `{ sheetData, prefix, rows, filledRanges, hyperlinks }`.
 *
 *  `sheetData` is null when the part has none, and otherwise `{ start, end, selfClosing, contentEnd }`:
 *  `contentEnd` is where its closing tag starts. `prefix` is what the part writes before a tag's name,
 *  `x:` or nothing. Each row is `{ number, start, end, selfClosing, contentEnd, openTag, cells,
 *  }`, and each cell `{ column, start, end, nameEnd, hasReference, type, style, hasFormula,
 *  hasValue }`: `nameEnd` is where its tag's name stops, `hasReference` whether it says its own
 *  column, `type` and `style` its `t` and `s` as written (`"n"` and null when it has none).
 *  `filledRanges` are the ranges one formula fills from the single cell it is written in
 *  (cell-names.js rangeAFormulaFills). `hyperlinks` is null when the sheet has none, and otherwise
 *  `{ start, end, links }`, the element that holds them and each link as `{ start, end, range }`,
 *  `range` null when its `ref` cannot be read. A row and a cell are numbered as xlsx.js
 *  numbers them, so one with no reference of its own follows the one before it. */
export function sheetSpans(xml) {
  let sheetData = null;
  let prefix = "";
  const rows = [];
  const filledRanges = [];
  let row = null;
  let cell = null;
  let insideText = false;
  let previousRowNumber = 0;
  let hyperlinks = null;
  let linkBeingRead = null;

  for (const token of xmlTokens(xml)) {
    if (token.type === "open" && sheetData?.contentEnd != null) {
      // The links come after the rows, in an element of their own.
      if (token.name === "hyperlinks" && hyperlinks === null) hyperlinks = { start: token.start, end: token.end, links: [] };
      else if (token.name === "hyperlink" && hyperlinks !== null) {
        const link = { start: token.start, end: token.end, range: rangeOf(token.attributes.ref) };
        hyperlinks.links.push(link);
        if (!token.selfClosing) linkBeingRead = link;
      }
    } else if (token.type === "close" && sheetData?.contentEnd != null) {
      if (token.name === "hyperlinks" && hyperlinks !== null) hyperlinks.end = token.end;
      else if (token.name === "hyperlink" && linkBeingRead !== null) {
        linkBeingRead.end = token.end;
        linkBeingRead = null;
      }
    } else if (token.type === "open") {
      if (token.name === "sheetData" && sheetData === null) {
        sheetData = { start: token.start, end: token.end, selfClosing: token.selfClosing, contentEnd: null };
        prefix = token.qualifiedName.slice(0, token.qualifiedName.length - token.name.length);
      } else if (sheetData === null || sheetData.selfClosing || sheetData.contentEnd !== null) {
        continue;
      } else if (token.name === "row" && row === null) {
        const number = Number(token.attributes.r) || previousRowNumber + 1;
        previousRowNumber = number;
        const opened = {
          number, start: token.start, end: token.end, selfClosing: token.selfClosing, contentEnd: null,
          openTag: xml.slice(token.start, token.end), cells: [], nextColumn: 1,
        };
        rows.push(opened);
        if (!token.selfClosing) row = opened;
      } else if (token.name === "c" && row !== null && cell === null) {
        const column = token.attributes.r ? columnOf(token.attributes.r) : row.nextColumn;
        row.nextColumn = column + 1;
        const opened = {
          column, start: token.start, end: token.end, nameEnd: token.start + 1 + token.qualifiedName.length,
          hasReference: Boolean(token.attributes.r),
          type: token.attributes.t ?? "n", style: token.attributes.s ?? null, hasFormula: false, hasValue: false,
        };
        row.cells.push(opened);
        if (!token.selfClosing) cell = opened;
      } else if (cell !== null && token.name === "f") {
        cell.hasFormula = true;
        const range = rangeAFormulaFills(token.attributes);
        if (range) filledRanges.push(range);
      } else if (cell !== null && (token.name === "v" || token.name === "t") && !token.selfClosing) {
        insideText = true;
      }
    } else if (token.type === "close") {
      if (token.name === "v" || token.name === "t") insideText = false;
      else if (token.name === "c" && cell !== null) {
        cell.end = token.end;
        cell = null;
      } else if (token.name === "row" && row !== null) {
        row.contentEnd = token.start;
        row.end = token.end;
        row = null;
      } else if (token.name === "sheetData" && sheetData !== null && sheetData.contentEnd === null) {
        sheetData.contentEnd = token.start;
        sheetData.end = token.end;
      }
    } else if (cell !== null && insideText && token.text !== "") {
      cell.hasValue = true;
    }
  }
  return { sheetData, prefix, rows, filledRanges, hyperlinks };
}
