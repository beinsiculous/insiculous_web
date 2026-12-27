// A tab of a slab as an options page edits it: its rows, what each cell takes, and what may be
// added and removed. No DOM here; row-editor.js draws what this says.
//
// A Champion edits every cell but a formula, and adds and removes rows on every tab but
// `Operations`, which must always be its fourteen days. Columns and tabs the fort keeps off the
// screen are edited here like any other: the mark says what a stone's page shows, not what a
// Champion may change. A column the fort keeps to the slab is not read, so it is not here.
//
// Two lists here say again what the slab's reader checks (read-slab.js): the cells it refuses when
// blank, and the cells that take one of a few values. They are said again so that a page can offer
// a choice and mark what is needed before Save, and tests/slab-editing.test.mjs holds the pair
// together: every choice offered must read, and every needed cell left blank must be refused.
import { DAYS_IN_A_FORTNIGHT, KEEP_TYPES, KEEP_TYPES_LOOKED_AFTER, SLAB_TABS, WEEKDAYS } from "../slab/contract.js";
import { normalizeName } from "../slab/normalize.js";
import { ROW_FORMULAS, ROW_IS_FIXED, ROW_NUMBER } from "../slab/row-facts.js";

/** The headers, by tab, whose cell the reader refuses when it is blank. */
const NEEDED_CELLS = Object.freeze({
  "Friends&Family": ["Code"],
  Operations: ["Day Key", "Weekday"],
  Events: ["Day Key", "Category"],
  Tasks: ["Day Key", "Category"],
});

const DAY_KEYS = Array.from({ length: DAYS_IN_A_FORTNIGHT }, (unused, index) => String(index + 1));
const filled = (value) => value !== null && value !== undefined && value !== "";

/** What a cell under `header` of `tab` may say, when that is one of a few things and nothing
 *  else, and otherwise null. */
function choicesOf(tab, header) {
  if (header === "Day Key" && Object.hasOwn(NEEDED_CELLS, tab) && NEEDED_CELLS[tab].includes(header)) return DAY_KEYS;
  if (tab === "Operations" && header === "Weekday") return [...WEEKDAYS];
  if (tab === "Friends&Family" && header === "Keep") return [...KEEP_TYPES];
  return null;
}

/** What a cell under `header` of `tab` is likely to say, where the reader holds it to a rule that
 *  no short list covers, and otherwise null. A `Category` or a `Responsibility` cell names a
 *  category, the fort or a person, and may also name several people joined by `&`, one of them
 *  perhaps a person whose row is being typed in the same save: so these are offered, and anything
 *  else may still be typed. */
function suggestionsOf(slab, tab, header, fortName) {
  const people = slab.tabs["Friends&Family"] ?? [];
  const alreadyThere = () => slab.tabs[tab].map((row) => row[header]).filter(filled).map(String);
  const withoutRepeats = (values) => values.filter((value, index) => values.findIndex((other) => normalizeName(other) === normalizeName(value)) === index);
  if (tab === "Friends&Family" && header === "Responsibility") {
    const lookedAfter = people.filter((row) => KEEP_TYPES_LOOKED_AFTER.includes(row.Keep)).map((row) => row.Code).filter(filled).map(String);
    return withoutRepeats([...(filled(fortName) ? [fortName] : []), ...lookedAfter, ...alreadyThere()]);
  }
  if ((tab === "Events" || tab === "Tasks") && header === "Category") {
    return withoutRepeats([...SLAB_TABS.map((contract) => contract.category), ...people.map((row) => row.Code).filter(filled).map(String), ...alreadyThere()]);
  }
  return null;
}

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

/** The `tab` of `slab`, a slab that read as the fort `fortName`, for an options page: `headers` in
 *  the slab's order, `rows` each `{ rowNumber, cells, formulas, fixed }`, `kinds` giving each header
 *  the kind a blank cell under it takes, `choices` giving a header whose cells take one of a few
 *  values the list of them, `suggestions` giving a header whose cells usually say one of a list
 *  that list, `needed` the headers whose cell cannot be left blank, whether rows
 *  `canBeAdded` and `canBeRemoved`, whether the tab `isOffScreen`, and `note`, a sentence about the
 *  whole tab or null. */
export function editableTab(slab, tab, fortName) {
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
    choices: Object.fromEntries(headers.map((header) => [header, choicesOf(tab, header)]).filter(([, choices]) => choices !== null)),
    suggestions: Object.fromEntries(headers.map((header) => [header, suggestionsOf(slab, tab, header, fortName)]).filter(([, suggestions]) => suggestions !== null)),
    needed: (Object.hasOwn(NEEDED_CELLS, tab) ? NEEDED_CELLS[tab] : []).filter((header) => headers.includes(header)),
    canBeAdded: headers.length > 0 && !isOperations,
    canBeRemoved: !isOperations,
    isOffScreen: slab.starredTabs.includes(tab),
    offScreenHeaders: [...(slab.starred[tab] ?? [])],
    note,
  };
}
