// A tab of a slab as an options page edits it: its rows, what each cell takes, and what may be
// added and removed. No DOM here; row-editor.js draws what this says.
//
// A Champion edits every cell but a formula, and adds and removes rows on every tab but
// `Operations`, which must always be its fourteen days. Columns and tabs the fort keeps off the
// screen are edited here like any other: the mark says what a stone's page shows, not what a
// Champion may change. A column the fort keeps to the slab is not read, so it is not here.
import { ROW_FORMULAS, ROW_IS_FIXED, ROW_NUMBER } from "../slab/row-facts.js";

/** Whether `text`, shaped 2026-12-31, is a day the calendar has. */
function isADate(text) {
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Whether `text`, shaped 14:30, is a time of day. */
function isATime(text) {
  const [hours, minutes] = text.split(":").map(Number);
  return hours < 24 && minutes < 60;
}

/** What kind of input a value is edited with, or null for a blank cell: the reader hands out a
 *  checkbox as true or false, a date as 2026-12-31, a time as 14:30 and the two joined by T. Text
 *  that only looks like one of those, a thirteenth month or a twenty-fifth hour, is text: a date
 *  input would show it as blank, and blank is not what the cell holds. */
export function kindOfValue(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return "checkbox";
  if (typeof value === "number") return "number";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return isADate(value) ? "date" : "text";
  if (/^\d{2}:\d{2}$/.test(value)) return isATime(value) ? "time" : "text";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    const [date, time] = value.split("T");
    return isADate(date) && isATime(time) ? "date-and-time" : "text";
  }
  return "text";
}

/** Whether a cell's text runs over more than one line, which a one-line input cannot hold. */
export function hasSeveralLines(value) {
  return typeof value === "string" && /[\r\n]/.test(value);
}

/** What was typed into a control: `undefined` when it holds what it held when it was drawn, so a
 *  cell nobody touched is never written, whatever the browser made of its value on the way in;
 *  null when it was emptied; and otherwise the text, without the spaces round it. `asDrawn` is the
 *  control's value straight after it was given the cell's, and `now` its value at this moment. */
export function typedText(asDrawn, now) {
  if (now === asDrawn) return undefined;
  const text = now.trim();
  if (text === asDrawn.trim()) return undefined;
  return text === "" ? null : text;
}

/** What a blank cell of a column is edited with: the kind every filled cell of the column has, when
 *  they all have one that needs an input of its own, and otherwise plain text. */
function kindOfColumn(rows, header) {
  const kinds = new Set(rows.map((row) => kindOfValue(row[header])).filter((kind) => kind !== null));
  const [only] = kinds;
  return kinds.size === 1 && ["checkbox", "date", "time", "date-and-time"].includes(only) ? only : "text";
}

/** The `tab` of `slab`, a slab that read, for an options page: `headers` in the slab's order,
 *  `rows` each `{ rowNumber, cells, formulas, fixed }`, `kinds` giving each header the kind a blank
 *  cell under it takes, whether rows `canBeAdded` and `canBeRemoved`, whether the tab `isOffScreen`,
 *  and `note`, a sentence about the whole tab or null. */
export function editableTab(slab, tab) {
  const headers = slab.headers[tab];
  const rows = slab.tabs[tab];
  const isOperations = tab === "Operations";
  let note = null;
  if (headers.length === 0) note = `The ${tab} tab has no headers in the slab yet. Set the tab up in the spreadsheet first, then upload the slab again.`;
  else if (isOperations && rows.length === 0) note = "The slab’s Operations tab has no days, so the site shows fourteen default ones. Lay the fourteen days out in the spreadsheet first, then upload the slab again.";
  else if (isOperations) note = "Operations is always its fourteen days, so rows are not added or removed here.";
  return {
    tab,
    headers: [...headers],
    rows: rows.map((row) => ({
      rowNumber: row[ROW_NUMBER],
      cells: Object.fromEntries(Object.entries(row)),
      formulas: [...row[ROW_FORMULAS]],
      fixed: row[ROW_IS_FIXED] === true,
    })),
    kinds: Object.fromEntries(headers.map((header) => [header, kindOfColumn(rows, header)])),
    canBeAdded: headers.length > 0 && !isOperations,
    canBeRemoved: !isOperations,
    isOffScreen: slab.starredTabs.includes(tab),
    offScreenHeaders: [...(slab.starred[tab] ?? [])],
    note,
  };
}
