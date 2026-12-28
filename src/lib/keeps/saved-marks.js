// What the pages show of changes saved on the site: the rows of a keep marked with what was saved.
//
// A Champion's pages draw the saved slab while there is one, not the profile's, so that what was
// saved is seen where it will be. Every row that differs is marked: a changed row carries the row
// as the profile's slab has it, an added row says it is new, and a removed row, which the saved
// slab no longer has, rides beside the keep to be listed where its tab is drawn. The drawing code
// (keep-view.js, fortnight-view.js, stone-sections.js) reads the marks and nothing else knows of them.
//
// The marks ride under symbols: a row's keys are headers a fort typed, and no name is safe from one.
import { shownValue } from "./shown-value.js";

/** On a row: `{ kind: "changed", before }`, `before` the row's cells in the profile's slab, or
 *  `{ kind: "added" }`. */
export const SAVED_CHANGE = Symbol("the saved change of a row");
/** On a marked row, and on a removed one: `"keep"` when the change is saved over the profile's
 *  keep (saved-keep.js). A change saved over the profile's slab has none. */
export const SAVED_OVER = Symbol("what the row's change is saved over");
/** On a keep: the rows the saved changes remove, as `{ tab: [cells] }`. */
export const SAVED_REMOVALS = Symbol("the rows the saved changes remove");

/** Mark the rows of `keep`, made from the saved slab, with `changes` (changes.js), the changes
 *  between the profile's slab and the saved one. Returns the keep. */
export function markSavedChanges(keep, changes) {
  const byRow = new Map(changes.filter((change) => change.kind !== "removed").map((change) => [`${change.tab}\n${change.rowNumber}`, change]));
  for (const cut of keep.stones) {
    for (const [tab, rows] of Object.entries(cut.tabs)) {
      const numbers = cut.rowNumbers?.[tab] ?? [];
      rows.forEach((row, index) => {
        const change = byRow.get(`${tab}\n${numbers[index]}`);
        if (change !== undefined) row[SAVED_CHANGE] = change.kind === "changed" ? { kind: "changed", before: change.before } : { kind: "added" };
      });
    }
  }
  const removals = {};
  for (const change of changes.filter((candidate) => candidate.kind === "removed")) (removals[change.tab] ??= []).push(change.before);
  keep[SAVED_REMOVALS] = removals;
  return keep;
}

/** The rows of `tab` the saved changes remove, as the profile's slab has them. */
export function savedRemovalsOf(keep, tab) {
  const removals = keep[SAVED_REMOVALS];
  return removals !== undefined && Object.hasOwn(removals, tab) ? removals[tab] : [];
}

const said = (value) => (value === null || value === undefined || value === "" ? "nothing" : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value));

const isBlank = (value) => value === null || value === undefined || value === "";

/** What the profile's slab says in place of a cell of a changed row, as a screen may show it, or
 *  undefined when the row is not a changed one or the cell is the same in both. `isStarred` is
 *  whether the fort keeps the column off the screen. The two cells are compared as they are, not
 *  as they are said: a cell that says `nothing` is not a blank one. */
export function profilesCell(row, header, isStarred) {
  const mark = row[SAVED_CHANGE];
  if (mark?.kind !== "changed") return undefined;
  const [now, before] = [row[header], mark.before[header]].map((value) => shownValue(value, isStarred) ?? null);
  return now === before || (isBlank(now) && isBlank(before)) ? undefined : said(before);
}

/** The tag a marked row carries, in words, or null for a row as the profile's slab has it.
 *  `changeIsShown` is false where a changed row is drawn with none of its changed cells: the
 *  change is under a column the fort keeps off the screen, or one the page has left out. */
export function savedTagOf(row, changeIsShown = true) {
  const mark = row[SAVED_CHANGE];
  if (mark === undefined) return null;
  if (mark.kind === "added") return "Added by a saved change.";
  return changeIsShown ? "Changed by a saved change." : "Changed by a saved change, in a column not shown here.";
}

/** What a marked or removed row's change is saved over, in a word: the profile's `slab`, or its
 *  `keep`. */
export function savedOver(row) {
  return row?.[SAVED_OVER] === "keep" ? "keep" : "slab";
}

/** The words that go before what the profile's slab, or its keep, says of a marked row. */
export function profilesSays(row) {
  return `Profile’s ${savedOver(row)}: `;
}
