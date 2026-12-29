// Which row of a Guest's keep is its guest's: the one rule, for the pages that draw the keep and for
// the Champion's check of one that comes back.
//
// The row is told by its place in the slab, never by what it says. A guest changes its name and its
// code, and a fort may give every keep the `Keep` and `Code` cells of everybody's row, so neither a
// code nor the word Guest picks it out.
import { normalizeName } from "../slab/normalize.js";

/** The guest's own row in `keep`, a Guest's keep that read, as `{ stone, tab, index, cells }`, or
 *  null when it has none: the row of the people tab that was handed out. A keep made before rows
 *  were handed out has it as the row with the code the keep was made for. */
export function guestsOwnRow(keep) {
  for (const stone of keep.stones) {
    for (const tab of Object.keys(stone.tabs).filter((candidate) => stone.types[candidate] === "people")) {
      const [handedOut] = stone.handedOut?.[tab] ?? [];
      const index = handedOut === undefined
        ? stone.tabs[tab].findIndex((row) => Object.hasOwn(row, "Keep") && normalizeName(row.Code) === normalizeName(keep.meta.person))
        : stone.rowNumbers[tab].indexOf(handedOut.rowNumber);
      if (index !== -1) return { stone, tab, index, cells: stone.tabs[tab][index] };
    }
  }
  return null;
}
