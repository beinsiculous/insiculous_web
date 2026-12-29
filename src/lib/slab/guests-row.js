// Which row of the people tab is the Guest's keep a fort hands out: the one rule, for the reader
// that holds a slab to one such row, the keep maker that makes the keep from it, and everything that
// asks who a knight looks after.
//
// Every guest of a fort is handed the same Guest's keep. Its row is the one whose `Keep` cell says
// Guest and whose `Name` cell says Guest too. Any other row that says Guest is a guest whose file the
// fort received, and no keep is made for it. A fort need not have the row, and then hands out none.
//
// The row is a file to hand out and nobody of the fort: no knight looks after it, so it is in no
// Knight's keep, and only the Champion gives a row that name.
import { writtenValue } from "../keeps/shown-value.js";
import { KEEP_TYPES_LOOKED_AFTER, NAME_HEADER } from "./contract.js";
import { normalizeName } from "./normalize.js";

const GUEST = normalizeName("Guest");

/** Whether a `Name` cell names the Guest's keep. A closing mark is not part of the name: in a column
 *  kept off the screen it only says "show this cell". */
export function namesTheGuestsKeep(name) {
  return normalizeName(writtenValue(name, true)) === GUEST;
}

/** Whether `row`, a row of the people tab, is the Guest's keep the fort hands out. */
export function isTheGuestsKeepRow(row) {
  return Object.hasOwn(row, NAME_HEADER) && normalizeName(row.Keep) === GUEST && namesTheGuestsKeep(row[NAME_HEADER]);
}

/** Whether `row`, a row of the people tab, is someone a knight may be responsible for: a royal or a
 *  guest, and never the row of the Guest's keep. */
export function isLookedAfter(row) {
  return KEEP_TYPES_LOOKED_AFTER.some((type) => normalizeName(type) === normalizeName(row.Keep)) && !isTheGuestsKeepRow(row);
}
