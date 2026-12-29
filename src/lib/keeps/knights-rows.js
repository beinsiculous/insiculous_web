// Which rows are a knight's to change: the one rule, for the keep maker, the knight's own menu and the
// Champion's check of a keep that comes back.
//
// A knight's people are the knight, and the royals and guests their `Responsibility` cell names: by
// code, several joined by `&`, or every one of them when the cell says the fort's name. The row of
// the Guest's keep is a file to hand out and nobody a knight looks after (guests-row.js). A row is the
// knight's when it is the row of one of their people on the people tab, or an `Events` or `Tasks` row
// whose `Category` cell names one of them, alone or among several. Which tab is which is its type
// (tab-types.js): a fort keeps its people on whichever tab suits it.
import { SLAB_TABS } from "../slab/contract.js";
import { isLookedAfter } from "../slab/guests-row.js";
import { BETWEEN_PEOPLE, normalizeName, peopleNamed } from "../slab/normalize.js";

/** The types of tab whose rows each belong to someone, and the header that says whose a row is. */
const HEADER_THAT_SAYS_WHOSE = Object.freeze({ people: "Code", events: "Category", tasks: "Category" });

/** The header that says whose a row is on a tab of `type`, or null on a tab whose rows are the fort's. */
export function headerThatSaysWhose(type) {
  return Object.hasOwn(HEADER_THAT_SAYS_WHOSE, type) ? HEADER_THAT_SAYS_WHOSE[type] : null;
}

const CATEGORY_NAMES = new Set(SLAB_TABS.map((contract) => normalizeName(contract.category)));

/** The rows of the people tab that say whose they are: another person's row in a Knight's keep may
 *  carry only the columns its fort gave every keep, and a row with a blank code is nobody's. */
function rowsOfPeople(peopleRows) {
  return peopleRows.filter((row) => Object.hasOwn(row, "Code") && Object.hasOwn(row, "Keep") && normalizeName(row.Code) !== "");
}

/** Every code `peopleRows`, the rows of the people tab, give a person, each as normalizeName reduces it. */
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
  const lookedAfter = new Set(rows.filter(isLookedAfter).map((row) => normalizeName(row.Code)));
  const written = rows.find((row) => normalizeName(row.Code) === own)?.Responsibility ?? null;
  if (written === null) return people;
  // A code is looked for before the fort's name: in a fort named as one of its royals is coded, the
  // cell names that royal, and not everyone.
  const named = peopleNamed(written, lookedAfter) ?? (normalizeName(written) === normalizeName(fortName) ? [...lookedAfter] : []);
  for (const code of named) people.add(code);
  return people;
}

/** Whether a row of a tab of `type` belongs to one of `people`, a set knightsPeople returned. `everyCode`, when
 *  the caller holds the whole fort's (codesOf), lets a cell that is somebody's whole code be read as
 *  that one person, though the code has an `&` in it. */
export function isOneOfTheirRows(type, row, people, everyCode = new Set()) {
  const header = headerThatSaysWhose(type);
  if (header === null || !Object.hasOwn(row, header)) return false;
  const named = normalizeName(row[header]);
  if (named === "") return false;
  if (header === "Code" || people.has(named) || everyCode.has(named)) return people.has(named);
  // A category's own name is looked for before the cell is split: two of the ten have an `&` in them,
  // and such a row is the fort's.
  if (CATEGORY_NAMES.has(named)) return false;
  return named.split(BETWEEN_PEOPLE).some((code) => code !== "" && people.has(code));
}
