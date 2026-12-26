// The people of a fort, as its `Friends&Family` tab lists them: which row is the keep's own person,
// and every row sorted by the keep it receives.
import { normalizeName } from "../slab/normalize.js";

/** The groups in the order a fort reads them, and what each is called. A knight with no other title is
 *  a fort knight. */
const GROUPS = Object.freeze([
  { type: "Champion", title: "Champion fort knights" },
  { type: "Guest", title: "Guest fort knights" },
  { type: "Royal", title: "Royal fort knights" },
  { type: "Knight", title: "Fort knights" },
]);
const TITLE_WITH_NO_KEEP = "No keep";
/** Another person's row in a keep that is not theirs: only the columns the fort gave to every keep,
 *  so it says neither whose it is nor which keep they receive. */
const TITLE_OF_SHARED_ROWS = "Shared with every keep";
// A fort may give every keep the code itself, so a whole row is told by its keep type as well.
const isAPersonsRow = (row) => Object.hasOwn(row, "Code") && Object.hasOwn(row, "Keep");

/** The row of `rows` that is `person`'s own, or null when none is or the keep names nobody. */
export function ownFortKnightRow(rows, person) {
  if (person === null || person === undefined || normalizeName(person) === "") return null;
  return rows.find((row) => normalizeName(row.Code) === normalizeName(person)) ?? null;
}

/** The types of keep that have a group of their own. */
export const FORT_KNIGHT_GROUP_TYPES = Object.freeze(GROUPS.map((group) => group.type));

/** `rows` as `[{ title, rows, sharedOnly }]`, one group per type of keep that has a row, then the rows
 *  that receive no keep, then the rows that carry only what every keep is given. No row is left out. */
export function fortKnightGroups(everyRow) {
  const rows = everyRow.filter(isAPersonsRow);
  const typeOf = (row) => GROUPS.find((group) => normalizeName(group.type) === normalizeName(row.Keep))?.type ?? null;
  const groups = GROUPS.map((group) => ({ title: group.title, rows: rows.filter((row) => typeOf(row) === group.type) }));
  groups.push({ title: TITLE_WITH_NO_KEEP, rows: rows.filter((row) => typeOf(row) === null) });
  groups.push({ title: TITLE_OF_SHARED_ROWS, rows: everyRow.filter((row) => !isAPersonsRow(row)), sharedOnly: true });
  return groups.filter((group) => group.rows.length > 0);
}
