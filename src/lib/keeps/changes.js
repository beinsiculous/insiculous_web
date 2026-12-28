// The changes between two sets of rows.
//
// A change is never recorded: it is worked out, as what differs between the rows as they were and
// the rows as they are. So a change made anywhere shows up, on the site or in the file itself, and
// there is no list that can disagree with the rows.
//
// Rows are paired by their row number in the slab, which never changes: a removed row leaves its
// line and an added row goes under the last one.
import { SLAB_TABS } from "../slab/contract.js";
import { ROW_NUMBER } from "../slab/row-facts.js";

const isBlank = (value) => value === null || value === undefined || value === "";

/** A row's cell under `header`, or null when the row has no such header. A header is a fort's own
 *  text, so only a row's own keys count. */
function cellUnder(cells, header) {
  return Object.hasOwn(cells, header) ? cells[header] : null;
}

/** Whether two cells hold the same thing. A cell with nothing in it is blank however that is written. */
export function sameValue(first, second) {
  return (isBlank(first) && isBlank(second)) || first === second;
}

/** Whether a row is as it was: every header of the older one has the same value in both. A header
 *  the newer one lacks counts as empty. */
export function rowsAreEqual(older, newer) {
  return Object.keys(older).every((header) => sameValue(older[header], cellUnder(newer, header)));
}

/** The headers of a changed row whose cells differ. */
export function changedHeaders(change) {
  return Object.keys(change.before).filter((header) => !sameValue(change.before[header], cellUnder(change.after, header)));
}

/** The rows of a slab that read, as changesBetween takes them: for each of the ten tabs a list of
 *  `{ rowNumber, cells }`, `cells` keyed by the tab's headers. */
export function rowsOfSlab(slab) {
  return Object.fromEntries(SLAB_TABS.map(({ tab }) => [
    tab,
    // Object.entries leaves behind what a row knows of itself under a symbol.
    slab.tabs[tab].map((row) => ({ rowNumber: row[ROW_NUMBER], cells: Object.fromEntries(Object.entries(row)) })),
  ]));
}

/** What differs between `before` and `after`, each a map from tab to a list of
 *  `{ rowNumber, cells }`. Resolves a list, in the tabs' order, of
 *  `{ kind: "changed", tab, rowNumber, before, after }`, `{ kind: "removed", tab, rowNumber, before }`
 *  and `{ kind: "added", tab, rowNumber, after }`, each of `before` and `after` a row's cells.
 *
 *  A row in both that differs is changed, a row only in `before` is removed, and a row in `after`
 *  with no row number is added. A row of `after` whose number `before` does not have is added too
 *  when `rowsWithNewNumbersAreAdded` says so, which is right between two slabs; between a keep and
 *  what it was handed, such a row was never its holder's and is no change at all. */
export function changesBetween(before, after, { rowsWithNewNumbersAreAdded = false } = {}) {
  const changes = [];
  const tabs = [...new Set([...SLAB_TABS.map(({ tab }) => tab), ...Object.keys(before), ...Object.keys(after)])];
  for (const tab of tabs) {
    const rowsBefore = Object.hasOwn(before, tab) ? before[tab] : [];
    const rowsAfter = Object.hasOwn(after, tab) ? after[tab] : [];
    const afterOfNumber = new Map(rowsAfter.filter((row) => row.rowNumber !== null).map((row) => [row.rowNumber, row]));
    const numbersBefore = new Set(rowsBefore.map((row) => row.rowNumber));
    for (const row of rowsBefore) {
      const now = afterOfNumber.get(row.rowNumber);
      if (now === undefined) changes.push({ kind: "removed", tab, rowNumber: row.rowNumber, before: row.cells });
      else if (!rowsAreEqual(row.cells, now.cells)) changes.push({ kind: "changed", tab, rowNumber: row.rowNumber, before: row.cells, after: now.cells });
    }
    for (const row of rowsAfter) {
      const isNew = row.rowNumber === null || (rowsWithNewNumbersAreAdded && !numbersBefore.has(row.rowNumber));
      if (isNew) changes.push({ kind: "added", tab, rowNumber: row.rowNumber, after: row.cells });
    }
  }
  return changes;
}

function said(value) {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return typeof value === "string" ? `“${value}”` : String(value);
}

/** A row's filled cells in words: `Day Key 3, Description “Sweep”`. */
function cellsInWords(cells) {
  const filled = Object.keys(cells).filter((header) => !isBlank(cells[header]));
  return filled.length === 0 ? "nothing in it" : filled.map((header) => `${header} ${said(cells[header])}`).join(", ");
}

/** One change as one plain line, for a person to read, approve, or copy into a message. */
export function describeChange(change) {
  if (change.kind === "added") return `${change.tab}: a row added, with ${cellsInWords(change.after)}.`;
  if (change.kind === "removed") return `${change.tab}, row ${change.rowNumber}: removed. It had ${cellsInWords(change.before)}.`;
  const parts = changedHeaders(change).map((header) => {
    const was = change.before[header];
    const is = cellUnder(change.after, header);
    if (isBlank(was)) return `${header} set to ${said(is)}`;
    if (isBlank(is)) return `${header} emptied, which was ${said(was)}`;
    return `${header} changed from ${said(was)} to ${said(is)}`;
  });
  return `${change.tab}, row ${change.rowNumber}: ${parts.join("; ")}.`;
}
