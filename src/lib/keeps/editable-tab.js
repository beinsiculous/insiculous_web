// A tab of a slab as an options page edits it: its rows, what each cell takes, and what may be
// added and removed. No DOM here; row-editor.js draws what this says.
//
// A Champion edits every cell but a formula, and adds and removes rows on every tab but the one
// that holds the days, which must always be its fourteen. What a tab holds is its type
// (tab-types.js), so every rule here goes by type and finds the people and the rooms wherever the
// fort keeps them. Columns and tabs the fort keeps off the
// screen are edited here like any other: the mark says what a stone's page shows, not what a
// Champion may change. A column the fort keeps to the slab is not read, so it is not here.
//
// Two lists here say again what the slab's reader checks (read-slab.js): the cells it refuses when
// blank, and the cells that take one of a few values. They are said again so that a page can offer
// a choice and mark what is needed before Save, and tests/slab-editing.test.mjs holds the pair
// together: every choice offered must read, and every needed cell left blank must be refused.
import { DAYS_IN_A_FORTNIGHT, INSPECTION_HEADER, KEEP_TYPES, KEEP_TYPES_LOOKED_AFTER, OFF_SCREEN_MARK, SLAB_TABS, WEEKDAYS } from "../slab/contract.js";
import { changedHeaders } from "./changes.js";
import { normalizeName } from "../slab/normalize.js";
import { ROW_FORMULAS, ROW_IS_FIXED, ROW_NUMBER } from "../slab/row-facts.js";
import { writtenValue } from "./shown-value.js";
import { rhythmIn, rhythmNameOf, tabOfType } from "../slab/tab-types.js";

/** The headers, by type of tab, whose cell the reader refuses when it is blank. */
const NEEDED_CELLS = Object.freeze({
  people: ["Code"],
  days: ["Day Key", "Weekday"],
  events: ["Day Key", "Category"],
  tasks: ["Day Key", "Category"],
});

/** Where a dropdown's choices come from, for each one whose choices a Champion can change on the
 *  site, by type of tab: the type of the tab and the columns of it the reader holds the cell to. While the saved slab differs
 *  from the profile's there, the dropdown waits: what it would offer is not settled until those
 *  changes are the profile's, or are deleted. */
const CHOICES_COME_FROM = Object.freeze({
  people: { Responsibility: { type: "people", headers: ["Code", "Keep"] } },
  days: { [INSPECTION_HEADER]: { type: "rooms", headers: ["Room"] } },
  events: { Category: { type: "people", headers: ["Code"] } },
  tasks: { Category: { type: "people", headers: ["Code"] } },
});

const DAY_KEYS = Array.from({ length: DAYS_IN_A_FORTNIGHT }, (unused, index) => String(index + 1));
const filled = (value) => value !== null && value !== undefined && value !== "";

/** What a `Day Key` dropdown says for each day of `dayRows`, the rows of a days tab: the key and
 *  its weekday, as `1 Sunday`, by the key as a dropdown holds it. A day with no weekday to say has
 *  no entry, and the dropdown says its key alone. */
export function dayWordsOf(dayRows) {
  const said = dayRows.filter((row) => filled(row["Day Key"]) && typeof row.Weekday === "string" && row.Weekday.trim() !== "");
  return Object.fromEntries(said.map((row) => [String(row["Day Key"]), `${row["Day Key"]} ${row.Weekday.trim()}`]));
}

/** What a cell under `header` of `tab` of `slab` may say, when the reader holds it to a list, and
 *  otherwise null. A `Category` or a `Responsibility` cell may also name several people joined by
 *  `&`: a joining the column already holds is among the choices, and a new one is written in the
 *  spreadsheet. */
function choicesOf(slab, tab, header, fortName) {
  const type = slab.types[tab];
  const people = slab.tabs[tabOfType(slab.types, "people")] ?? [];
  const written = (rows, column) => rows.map((row) => row[column]).filter(filled).map(String);
  const withoutRepeats = (values) => values.filter((value, index) => values.findIndex((other) => normalizeName(other) === normalizeName(value)) === index);
  if (header === "Day Key" && Object.hasOwn(NEEDED_CELLS, type) && NEEDED_CELLS[type].includes(header)) return DAY_KEYS;
  if (type === "days" && header === "Weekday") return [...WEEKDAYS];
  if (type === "days" && header === INSPECTION_HEADER) {
    // The reader lets a fort with no rooms tab, or one with no rows, inspect any room, and holds every
    // other fort to the rooms that tab names: with rows and no room named, nothing but a blank reads.
    const rooms = slab.tabs[tabOfType(slab.types, "rooms")] ?? [];
    return rooms.length === 0 ? null : withoutRepeats(written(rooms, "Room"));
  }
  if (type === "people" && header === "Keep") return [...KEEP_TYPES];
  if (type === "people" && header === "Responsibility") {
    const lookedAfter = written(people.filter((row) => KEEP_TYPES_LOOKED_AFTER.includes(row.Keep)), "Code");
    return withoutRepeats([...(filled(fortName) ? [fortName] : []), ...lookedAfter, ...written(slab.tabs[tab], header)]);
  }
  if ((type === "events" || type === "tasks") && header === "Category") {
    return withoutRepeats([...SLAB_TABS.map((contract) => contract.category), ...written(people, "Code"), ...written(slab.tabs[tab], header)]);
  }
  return null;
}

/** The headers of `tab` of `slab` whose dropdown waits, each with what it waits on, in words that
 *  end a sentence: `changes` are the saved changes (changes.js), and a dropdown waits while one of
 *  them is to a column its choices come from. */
function waitingOf(slab, tab, headers, changes) {
  const type = slab.types[tab];
  const sources = Object.hasOwn(CHOICES_COME_FROM, type) ? CHOICES_COME_FROM[type] : {};
  // A row added or removed counts whatever it holds: the reader asks whether the rooms tab has any
  // rows at all before it holds an inspection to them.
  const touches = (change, header) => change.kind !== "changed" || changedHeaders(change).includes(header);
  const waiting = {};
  for (const header of headers.filter((candidate) => Object.hasOwn(sources, candidate))) {
    const source = sources[header];
    // A fort with no tab of that type has nothing a change could have been saved to.
    const sourceTab = tabOfType(slab.types, source.type);
    const changed = source.headers.filter((sourceHeader) => changes.some((change) => change.tab === sourceTab && touches(change, sourceHeader)));
    if (changed.length > 0) waiting[header] = `once the saved changes to ${changed.join(" and ")} on the ${sourceTab} tab are accepted or deleted.`;
  }
  return waiting;
}

/** The swap a days tab offers, or null: `{ header, names, values }`, the rhythm column, its two names
 *  and, by row number, what each row's cell says once the two have changed places. The reader holds
 *  the fourteen cells to taking turns, so one cell cannot be changed alone and the whole column is
 *  changed at once. Null when the column holds a formula, or a cell that is not text (a fort may name
 *  its days `/1/2/` or `/True/False/`, and a number's or a checkbox's cell takes no word): that
 *  column is changed in the spreadsheet. A cell that ends in the mark that shows it keeps the mark. */
function swapOf(slab, tab, rhythm) {
  const rows = slab.tabs[tab];
  if (rows.some((row) => row[ROW_FORMULAS].includes(rhythm.header) || typeof row[rhythm.header] !== "string")) return null;
  const isOffScreen = (slab.starred[tab] ?? []).includes(rhythm.header);
  const values = {};
  for (const row of rows) {
    const cell = row[rhythm.header];
    const written = writtenValue(cell, isOffScreen);
    const name = rhythmNameOf(rhythm, written);
    if (name === null) return null;
    const other = rhythm.names.find((candidate) => candidate !== name);
    values[row[ROW_NUMBER]] = written === cell ? other : `${other}${OFF_SCREEN_MARK}`;
  }
  return { header: rhythm.header, names: [...rhythm.names], values };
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
export function kindOfColumn(rows, header) {
  const kinds = new Set(rows.map((row) => kindOfValue(row[header])).filter((kind) => kind !== null));
  const [only] = kinds;
  return kinds.size === 1 && ["checkbox", "date", "time", "date-and-time"].includes(only) ? only : "text";
}

/** The `tab` of `slab`, a slab that read as the fort `fortName`, for an options page: `headers` in
 *  the slab's order, `rows` each `{ rowNumber, cells, formulas, fixed }`, `kinds` giving each header
 *  the kind a blank cell under it takes, `choices` giving a header whose cells take one of a few
 *  values the list of them, `choiceWords` giving a header whose dropdown says more than the value
 *  it writes what it says for each value (the days of an events or tasks tab, each with its
 *  weekday), `waiting` giving a header whose dropdown waits on saved changes the
 *  sentence that says so, `needed` the headers whose cell cannot be left blank, whether rows
 *  `canBeAdded` and `canBeRemoved`, whether the tab `isOffScreen`, and `note`, a sentence about the
 *  whole tab or null, `swap` what a days tab's rhythm column becomes when its two names change
 *  places (swapOf) or null, and `locked` the headers shown and not offered, each with the sentence
 *  that says why. `changes` are the changes saved on the site and not yet the profile's
 *  (changes.js). */
export function editableTab(slab, tab, fortName, changes = []) {
  const headers = slab.headers[tab];
  const rows = slab.tabs[tab];
  const type = slab.types[tab];
  const holdsTheDays = type === "days";
  const needed = (Object.hasOwn(NEEDED_CELLS, type) ? NEEDED_CELLS[type] : []).filter((header) => headers.includes(header));
  const waitsOn = waitingOf(slab, tab, headers, changes);
  const rhythm = holdsTheDays ? rhythmIn(headers) : null;
  const swap = rhythm === null ? null : swapOf(slab, tab, rhythm);
  const turns = rhythm === null ? null : `The days take turns, so ${rhythm.names[0]} and ${rhythm.names[1]} are swapped on all fourteen days at once`;
  // A new row needs every needed cell, and a dropdown that waits cannot be given one.
  const neededAndWaiting = needed.find((header) => Object.hasOwn(waitsOn, header));
  let note = null;
  if (headers.length === 0) note = `The ${tab} tab has no headers in the slab yet. Set the tab up in the spreadsheet first, then upload the slab again.`;
  else if (holdsTheDays) note = `${tab} is always its fourteen days, so rows are not added or removed here.`;
  else if (neededAndWaiting !== undefined) note = `A new row needs a ${neededAndWaiting}, so rows are added to ${tab} ${waitsOn[neededAndWaiting]}`;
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
    choices: Object.fromEntries(headers.map((header) => [header, choicesOf(slab, tab, header, fortName)]).filter(([, choices]) => choices !== null)),
    // The days tab's own rows say their weekday in the box beside the key, where it is changed.
    choiceWords: !holdsTheDays && headers.includes("Day Key") && needed.includes("Day Key") ? { "Day Key": dayWordsOf(slab.tabs[tabOfType(slab.types, "days")] ?? []) } : {},
    waiting: Object.fromEntries(Object.entries(waitsOn).map(([header, what]) => [header, `Changed here ${what}`])),
    needed,
    canBeAdded: headers.length > 0 && !holdsTheDays && neededAndWaiting === undefined,
    canBeRemoved: !holdsTheDays,
    isOffScreen: slab.starredTabs.includes(tab),
    offScreenHeaders: [...(slab.starred[tab] ?? [])],
    swap,
    locked: rhythm === null ? {} : { [rhythm.header]: swap === null ? `${turns}, in the spreadsheet.` : `${turns}, with the button above the rows.` },
    note,
  };
}
