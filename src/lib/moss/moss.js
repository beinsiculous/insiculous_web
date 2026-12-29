// The moss: what a profile's fortnight holds that does not repeat. Which tasks and events are checked
// off, and the temporary ones, each on a real date.
//
// It is a file of its own beside the keep, and no slab, stone or keep holds any of it. This module is
// what it holds and how that changes: every function takes a moss and answers with another, leaving
// the one it was given as it was. It knows nothing of the page or of storage (moss-store.js).
//
// A date here is always YYYY-MM-DD text, and is compared as text. A Date on its way in goes through
// formatIsoDate, which reads UTC; read by the local clock it is a day early west of Greenwich.
import { formatIsoDate, parseIsoDate } from "../shared/fortknight-rules.js";

export const MOSS_FORMAT = "fort-knight-moss";
export const MOSS_VERSION = 1;

/** The slab tab each kind of temporary item is listed with, and whose checks are reset with it. */
const TAB_OF_KIND = Object.freeze({ task: "Tasks", event: "Events" });
const CHECKED_TABS = Object.freeze(Object.values(TAB_OF_KIND));
/** The same the other way round: the kind of temporary item a slab tab is listed with. */
export const KIND_OF_TAB = Object.freeze(Object.fromEntries(Object.entries(TAB_OF_KIND).map(([kind, tab]) => [tab, kind])));

const NOT_A_MOSS = "That is not a Fort Knight moss this site can read.";

/** A moss with nothing in it, of no fortnight yet. */
export function emptyMoss() {
  return {
    meta: { format: MOSS_FORMAT, version: MOSS_VERSION },
    fortnightStart: null,
    checked: { Tasks: [], Events: [] },
    temporary: [],
  };
}

// ----- reading -----

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFilledText(value) {
  return typeof value === "string" && value.trim() !== "";
}

/** Whether a value is a day the calendar has: 2026-02-30 would otherwise roll into March. */
function isDateText(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && formatIsoDate(parseIsoDate(value)) === value;
}

function isTimeText(value) {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** A temporary task or event with its own fields and no others, as `{ item }`, or `{ refusal, field }`:
 *  one sentence, and the name of the field it is about, or null for one that is about no single field.
 *  The one place its rules are written: a file and a form are both held to them. */
function readTemporary(written) {
  const refuse = (field, refusal) => ({ refusal, field });
  if (!isPlainObject(written) || typeof written.kind !== "string" || !Object.hasOwn(TAB_OF_KIND, written.kind)) {
    return refuse(null, "A temporary item is either a task or an event.");
  }
  const { id, kind, date, description, done } = written;
  if (!Number.isSafeInteger(id) || id < 1) return refuse(null, `A temporary ${kind} needs a number of its own.`);
  if (!isDateText(date)) return refuse("date", `A temporary ${kind} needs a real date.`);
  if (!isFilledText(description)) return refuse("description", `A temporary ${kind} needs a description.`);
  if (typeof done !== "boolean") return refuse(null, `A temporary ${kind} is either done or not done.`);
  if (kind === "task") {
    const subject = written.subject ?? null;
    if (subject !== null && !isFilledText(subject)) return refuse("subject", "A temporary task's subject is words, or is left out.");
    return { item: { id, kind, date, description, subject, done } };
  }
  const start = written.start ?? null;
  const end = written.end ?? null;
  for (const [field, time] of [["start", start], ["end", end]]) {
    if (time !== null && !isTimeText(time)) return refuse(field, "A temporary event's times are written like 14:30.");
  }
  if (end !== null && start === null) return refuse("start", "An end time needs a start time.");
  if (end !== null && end < start) return refuse("end", "An end time cannot be before its start time.");
  return { item: { id, kind, date, description, start, end, done } };
}

function isACheck(value) {
  return isPlainObject(value) && isFilledText(value.mark)
    && (value.rowNumber === null || (Number.isSafeInteger(value.rowNumber) && value.rowNumber >= 1))
    && Number.isSafeInteger(value.place) && value.place >= 0;
}

function readMoss(parsed) {
  const refuse = (reason) => ({ ok: false, reason });
  if (!isPlainObject(parsed) || !isPlainObject(parsed.meta)) return refuse(NOT_A_MOSS);
  const { format, version } = parsed.meta;
  if (format !== MOSS_FORMAT || !Number.isInteger(version) || version < 1) return refuse(NOT_A_MOSS);
  if (version > MOSS_VERSION) return refuse("That moss was made by a newer version of this site than the one open here; reload the page and try again.");
  const { fortnightStart, checked, temporary } = parsed;
  if (fortnightStart !== null && !isDateText(fortnightStart)) return refuse("That moss cannot be read: the fortnight it is from does not start on a real date.");
  if (!isPlainObject(checked) || !CHECKED_TABS.every((tab) => Array.isArray(checked[tab]) && checked[tab].every(isACheck))) {
    return refuse("That moss cannot be read: its list of what is checked off is damaged.");
  }
  if (!Array.isArray(temporary)) return refuse("That moss cannot be read: its list of temporary tasks and events is damaged.");
  const items = [];
  for (const written of temporary) {
    const { item, refusal } = readTemporary(written);
    if (refusal) return refuse(`That moss cannot be read: ${refusal[0].toLowerCase()}${refusal.slice(1)}`);
    if (items.some((earlier) => earlier.id === item.id)) return refuse("That moss cannot be read: two of its temporary tasks and events have the same number.");
    items.push(item);
  }
  const checksOf = (tab) => checked[tab].map(({ mark, rowNumber, place }) => ({ mark, rowNumber, place }));
  return { ok: true, moss: { ...emptyMoss(), fortnightStart, checked: { Tasks: checksOf("Tasks"), Events: checksOf("Events") }, temporary: items } };
}

/** Read a moss from its text, whoever wrote it. Returns `{ ok: true, moss }`, with only the fields
 *  this site knows, or `{ ok: false, reason }`, one sentence. It never throws: storage, a loaded file
 *  and a profile's file all come through here, and a person may have edited any of them. */
export function readMossText(text) {
  try {
    return readMoss(JSON.parse(text));
  } catch {
    return { ok: false, reason: NOT_A_MOSS };
  }
}

// ----- checks on the slab's rows -----

/** What a check holds on to its row by: the tab and what the row says on the screen. `shownCells` is
 *  `[[header, value], ...]`, only the cells a screen may show, blanks left out. Sorted by header, so a
 *  column moved changes nothing. Spaces inside a value stay: without them `Buy milk` and `Buymilk`
 *  would be one task. */
export function rowMark(tab, shownCells) {
  const pairs = shownCells.map(([header, value]) => [header, String(value).trim()]);
  pairs.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return JSON.stringify([tab, pairs]);
}

/** The check that is `rows[index]`'s own. Rows that read the same are told apart by their slab row
 *  number, and those with none by their place among each other. */
function checkFor(rows, index) {
  const { mark, rowNumber } = rows[index];
  if (rowNumber !== null) return { mark, rowNumber, place: 0 };
  const place = rows.slice(0, index).filter((row) => row.mark === mark && row.rowNumber === null).length;
  return { mark, rowNumber: null, place };
}

function isSameCheck(left, right) {
  return left.mark === right.mark && left.rowNumber === right.rowNumber && (left.rowNumber !== null || left.place === right.place);
}

/** Which of `checks` are on a row and which are on none: `{ indexes, withoutARow }`. Checks whose own
 *  rows are gone move to the unchecked rows that read the same when there are enough of them for every
 *  such row, as when a slab is replaced and each row has a new number. With fewer checks than rows,
 *  which rows they were on would be a guess, so none of them is drawn. */
function placeChecks(checks, rows) {
  const indexes = new Set();
  const astray = [];
  const ownChecks = rows.map((row, index) => checkFor(rows, index));
  for (const check of checks) {
    const index = ownChecks.findIndex((own) => isSameCheck(own, check));
    if (index === -1) astray.push(check);
    else indexes.add(index);
  }
  const withoutARow = [];
  for (const mark of new Set(astray.map((check) => check.mark))) {
    const astrayOfMark = astray.filter((check) => check.mark === mark);
    const candidates = [...rows.keys()].filter((index) => rows[index].mark === mark && !indexes.has(index));
    if (astrayOfMark.length < candidates.length) {
      withoutARow.push(...astrayOfMark);
      continue;
    }
    for (const index of candidates) indexes.add(index);
    withoutARow.push(...astrayOfMark.slice(candidates.length));
  }
  return { indexes, withoutARow };
}

/** The indexes of the rows that are checked, in order. `rows` is every row of the tab, each
 *  `{ mark, rowNumber }`, in the order the page draws them. */
export function checkedIndexes(moss, tab, rows) {
  return [...placeChecks(moss.checked[tab], rows).indexes].sort((left, right) => left - right);
}

/** Whether `rows[index]` is checked. A page that draws a whole tab asks checkedIndexes once instead. */
export function isChecked(moss, tab, rows, index) {
  return checkedIndexes(moss, tab, rows).includes(index);
}

/** The moss with `rows[index]` checked or unchecked, and every other row as it was.
 *
 *  The checks of the rows that read the same are written again as they now stand. A check with no row
 *  is kept for a slab edit that is undone, unless this change would land it on a row: a box would then
 *  check itself, or could not be unchecked. */
export function withCheck(moss, tab, rows, index, shouldBeChecked) {
  const { mark } = rows[index];
  const { indexes, withoutARow } = placeChecks(moss.checked[tab], rows);
  if (indexes.has(index) === shouldBeChecked) return moss;
  if (shouldBeChecked) indexes.add(index);
  else indexes.delete(index);
  const others = moss.checked[tab].filter((check) => check.mark !== mark);
  const drawn = [...indexes].filter((drawnIndex) => rows[drawnIndex].mark === mark).sort((left, right) => left - right).map((drawnIndex) => checkFor(rows, drawnIndex));
  const rowless = withoutARow.filter((check) => check.mark === mark);
  const staysRowless = placeChecks([...drawn, ...rowless], rows).withoutARow.length === rowless.length;
  return { ...moss, checked: { ...moss.checked, [tab]: [...others, ...drawn, ...(staysRowless ? rowless : [])] } };
}

// ----- temporary tasks and events -----

const NOT_HERE_ANY_MORE = "That temporary task or event is not here any more, so it was not changed.";

/** The moss with a temporary task or event added, or changed when `item` carries the `id` of one:
 *  `{ moss }`, or `{ refusal, field }` as readTemporary gives it. One being changed stays done, or not,
 *  unless `item` says. `tasksOfTheSlab` is what the slab's own tasks say on the day of the item's date,
 *  `[{ description, subject }]`: a day does not hold the same task twice, whichever file it is in. */
export function withTemporary(moss, item, tasksOfTheSlab = []) {
  const isNew = item.id === undefined || item.id === null;
  const earlier = moss.temporary.find((other) => other.id === item.id);
  if (!isNew && !earlier) return { refusal: NOT_HERE_ANY_MORE, field: null };
  const id = isNew ? Math.max(0, ...moss.temporary.map((other) => other.id)) + 1 : item.id;
  const read = readTemporary({ done: earlier?.done ?? false, ...item, id });
  if (read.refusal) return read;
  const saysWhatThisDoes = (other) => String(other.description ?? "").trim() === read.item.description.trim() && String(other.subject ?? "").trim() === (read.item.subject ?? "").trim();
  const isAnotherOnItsDay = (other) => other.id !== id && other.kind === "task" && other.date === read.item.date;
  if (read.item.kind === "task" && moss.temporary.some((other) => isAnotherOnItsDay(other) && saysWhatThisDoes(other))) return { refusal: "There is already a temporary task that says that on that day.", field: "description" };
  if (read.item.kind === "task" && tasksOfTheSlab.some(saysWhatThisDoes)) return { refusal: "The slab already has a task that says that on that day.", field: "description" };
  const temporary = isNew ? [...moss.temporary, read.item] : moss.temporary.map((other) => (other.id === id ? read.item : other));
  return { moss: { ...moss, temporary } };
}

/** The moss with the temporary task or event of that `id` done or not, or `{ refusal }` when it is gone. */
export function withTemporaryDone(moss, id, done) {
  if (!moss.temporary.some((item) => item.id === id)) return { refusal: NOT_HERE_ANY_MORE };
  return { ...moss, temporary: moss.temporary.map((item) => (item.id === id ? { ...item, done } : item)) };
}

/** The moss without the temporary task or event of that `id`. */
export function withoutTemporary(moss, id) {
  return { ...moss, temporary: moss.temporary.filter((item) => item.id !== id) };
}

/** By date, then by start time with the untimed last, then in the order they were added. */
function inOrder(items) {
  const sortText = (item) => `${item.date} ${item.start ?? "untimed"}`;
  return [...items].sort((left, right) => (sortText(left) < sortText(right) ? -1 : sortText(left) > sortText(right) ? 1 : left.id - right.id));
}

/** The temporary ones of a kind, `task` or `event`, on a date. */
export function listOf(moss, kind, date) {
  return inOrder(moss.temporary.filter((item) => item.kind === kind && item.date === date));
}

/** The temporary ones of a kind on none of `dates`, the days showing. With no dates that is all of them. */
export function outsideTheseDays(moss, kind, dates) {
  return inOrder(moss.temporary.filter((item) => item.kind === kind && !dates.includes(item.date)));
}

/** How much a moss holds: `checked`, the temporary ones that are done included, and `temporary`. */
export function countsOf(moss) {
  const checksOnRows = CHECKED_TABS.reduce((count, tab) => count + moss.checked[tab].length, 0);
  return { checked: checksOnRows + moss.temporary.filter((item) => item.done).length, temporary: moss.temporary.length };
}

// ----- which fortnight it is from -----

/** Whether a moss still holds something of a fortnight before the one that starts on `currentStart`:
 *  a check, or a temporary one dated before it. One whose fortnight is not known never does. */
export function isStale(moss, currentStart) {
  if (moss.fortnightStart === null || currentStart === null || moss.fortnightStart >= currentStart) return false;
  return CHECKED_TABS.some((tab) => moss.checked[tab].length > 0) || moss.temporary.some((item) => item.date < currentStart);
}

/** The moss as one of the fortnight that starts on `currentStart`, or as it was when it is stale, when
 *  the days have no dates, or when it is from a later fortnight. */
export function movedUpTo(moss, currentStart) {
  if (currentStart === null || isStale(moss, currentStart)) return moss;
  if (moss.fortnightStart !== null && moss.fortnightStart >= currentStart) return moss;
  return { ...moss, fortnightStart: currentStart };
}

// ----- resets -----

function resetKind(moss, kind) {
  return {
    ...moss,
    checked: { ...moss.checked, [TAB_OF_KIND[kind]]: [] },
    temporary: moss.temporary.map((item) => (item.kind === kind ? { ...item, done: false } : item)),
  };
}

/** The moss with every task unchecked, temporary ones too. None is erased. */
export function resetTasks(moss) {
  return resetKind(moss, "task");
}

/** The moss with every event unchecked, temporary ones too. None is erased. */
export function resetEvents(moss) {
  return resetKind(moss, "event");
}

/** The moss with everything unchecked and what is over erased, now of the fortnight showing.
 *
 *  `currentStart` and `lastDate` are that fortnight's first and last days, both null while the days
 *  have no dates. What is erased is dated before its first day when the moss `isStale`, up to its last
 *  day when it is not, and up to `today` with no dates to go by. */
export function resetFortnight(moss, { isStale: isFromAnEarlierOne, lastDate, currentStart, today }) {
  const isOver = (date) => {
    if (currentStart === null) return date <= today;
    return isFromAnEarlierOne ? date < currentStart : date <= lastDate;
  };
  const unchecked = resetEvents(resetTasks(moss));
  return { ...unchecked, fortnightStart: currentStart, temporary: unchecked.temporary.filter((item) => !isOver(item.date)) };
}

// ----- what was not done -----

/** What is not checked off, of the `kinds` asked for. `days` is `[{ label, items: [{ name, kind,
 *  isChecked }] }]`, and so is the answer, without the days that have nothing left. */
export function notDone(days, kinds) {
  return days
    .map((day) => ({ ...day, items: day.items.filter((item) => !item.isChecked && kinds.includes(item.kind)) }))
    .filter((day) => day.items.length > 0);
}

/** What notDone answered as text to paste: each day's label, then a line for each item. A name that
 *  runs over several lines in its cell is put on one. */
export function notDoneAsText(days) {
  return days
    .map((day) => [day.label, ...day.items.map((item) => `- ${item.name.replace(/\s+/g, " ").trim()}`)].join("\n"))
    .join("\n\n");
}
