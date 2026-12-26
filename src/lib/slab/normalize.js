// The one way two names are compared, anywhere a slab or a keep is read.
//
// A Champion types "Friends & Family" in one cell and "friends&family" in the next, and means the same
// thing both times. Every check that asks "is this the same name" goes through here, so the reader that
// accepts a slab and the code that later looks a person up in it can never disagree about the answer.

/** What joins several people's codes in one cell: `CY & FRM` names two. */
export const BETWEEN_PEOPLE = "&";

/** The people a `Category` cell names, each reduced as normalizeName reduces it: the whole cell when it
 *  is one of `people` as written, and otherwise its parts either side of each `&`. Null when a part is
 *  blank or is nobody in `people`, a set of normalized codes. */
export function peopleNamed(cell, people) {
  const whole = normalizeName(cell);
  if (people.has(whole)) return [whole];
  const parts = String(cell ?? "").split(BETWEEN_PEOPLE).map(normalizeName);
  return parts.every((part) => part !== "" && people.has(part)) ? [...new Set(parts)] : null;
}

/** A name reduced to what identifies it: no spaces at all, lower case. */
export function normalizeName(text) {
  return String(text ?? "").replace(/\s+/g, "").toLowerCase();
}
