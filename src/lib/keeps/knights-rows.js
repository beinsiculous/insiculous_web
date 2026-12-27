// Which rows are a knight's to change: the one rule, for the keep maker, the knight's own menu and the
// Champion's check of a keep that comes back.
//
// A knight's people are the knight, and the royals and guests their `Responsibility` cell names: by
// code, several joined by `&`, or every one of them when the cell says the fort's name. A row is the
// knight's when it is the `Friends&Family` row of one of their people, or an `Events` or `Tasks` row
// whose `Category` cell names one of them, alone or among several.
import { KEEP_TYPES_LOOKED_AFTER, SLAB_TABS } from "../slab/contract.js";
import { BETWEEN_PEOPLE, normalizeName, peopleNamed } from "../slab/normalize.js";

/** The tabs whose rows each belong to someone, and the header that says whose a row is. */
export const HEADER_THAT_SAYS_WHOSE = Object.freeze({ "Friends&Family": "Code", Events: "Category", Tasks: "Category" });

const CATEGORY_NAMES = new Set(SLAB_TABS.map((contract) => normalizeName(contract.category)));

/** The `Friends&Family` rows that say whose they are: another person's row in a Knight's keep may
 *  carry only the columns its fort gave every keep, and a row with a blank code is nobody's. */
function rowsOfPeople(peopleRows) {
  return peopleRows.filter((row) => Object.hasOwn(row, "Code") && Object.hasOwn(row, "Keep") && normalizeName(row.Code) !== "");
}

/** Every code `peopleRows`, the `Friends&Family` rows, give a person, each as normalizeName reduces it. */
export function codesOf(peopleRows) {
  return new Set(rowsOfPeople(peopleRows).map((row) => normalizeName(row.Code)));
}

/** The codes of a knight's people, each as normalizeName reduces it: the knight's own, and those of the
 *  royals and guests `peopleRows` say the knight is responsible for. Nobody at all when `person` is
 *  blank, as it is in the keep of a fort that lists no people. */
export function knightsPeople(peopleRows, person, fortName) {
  const own = normalizeName(person);
  if (own === "") return new Set();
  const people = new Set([own]);
  const rows = rowsOfPeople(peopleRows);
  const lookedAfter = new Set(rows
    .filter((row) => KEEP_TYPES_LOOKED_AFTER.some((type) => normalizeName(type) === normalizeName(row.Keep)))
    .map((row) => normalizeName(row.Code)));
  const written = rows.find((row) => normalizeName(row.Code) === own)?.Responsibility ?? null;
  if (written === null) return people;
  // A code is looked for before the fort's name: in a fort named as one of its royals is coded, the
  // cell names that royal, and not everyone.
  const named = peopleNamed(written, lookedAfter) ?? (normalizeName(written) === normalizeName(fortName) ? [...lookedAfter] : []);
  for (const code of named) people.add(code);
  return people;
}

/** Whether a row of `tab` belongs to one of `people`, a set knightsPeople returned. `everyCode`, when
 *  the caller holds the whole fort's (codesOf), lets a cell that is somebody's whole code be read as
 *  that one person, though the code has an `&` in it. */
export function isOneOfTheirRows(tab, row, people, everyCode = new Set()) {
  if (!Object.hasOwn(HEADER_THAT_SAYS_WHOSE, tab)) return false;
  const header = HEADER_THAT_SAYS_WHOSE[tab];
  if (!Object.hasOwn(row, header)) return false;
  const named = normalizeName(row[header]);
  if (named === "") return false;
  if (header === "Code" || people.has(named) || everyCode.has(named)) return people.has(named);
  // A category's own name is looked for before the cell is split: two of the ten have an `&` in them,
  // and such a row is the fort's.
  if (CATEGORY_NAMES.has(named)) return false;
  return named.split(BETWEEN_PEOPLE).some((code) => code !== "" && people.has(code));
}
