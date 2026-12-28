// The keep a profile's pages draw while changes are saved on the site, its rows marked with what
// differs from what the profile holds (saved-marks.js): for a Champion the one the saved slab makes,
// and for anyone else the saved keep (saved-keep.js).
import { normalizeName } from "../slab/normalize.js";
import { keepsOfSlab } from "./keeps-of-slab.js";
import { keepWithSavedKeepChanges } from "./saved-keep.js";
import { markSavedChanges } from "./saved-marks.js";
import { readSlabsOf, slabTextsOf } from "./saved-slab.js";

/** Resolves `{ keep, count, texts, of }`: the file to draw in place of `keep`, the profile's stored
 *  one, with its rows marked, how many changes are saved, the stored texts of the two slabs or the
 *  two keeps as they were read, and `of`, `"slab"` or `"keep"`, which of the two the changes are saved
 *  over. For a Champion the file is the one the saved slab makes, and for anyone else the saved keep.
 *
 *  Null when the pages should draw the stored keep as it is: nothing is saved, a Champion's file is
 *  another fort's, what is saved no longer reads, or the saved slab no longer makes a Champion's
 *  file. Never throws. */
export async function keepWithSavedChanges(profileId, keep) {
  try {
    if (keep.meta.type !== "Champion") return keepWithSavedKeepChanges(profileId);
    const texts = slabTextsOf(profileId);
    if (texts.savedText === null) return null;
    const slabs = await readSlabsOf(texts);
    if (!slabs.ok || slabs.changes.length === 0) return null;
    // A fort of another name on this profile is a file someone loaded, not what this slab made.
    if (normalizeName(keep.meta.fort ?? "") !== normalizeName(slabs.fortName)) return null;
    const made = await keepsOfSlab(slabs.working.bytes, slabs.fortName);
    // A slab has one Champion, whatever the saved changes now call them: a Champion who changed
    // their own code is still shown what they saved.
    const holder = made.ok ? made.holders.find((candidate) => candidate.made && candidate.type === "Champion") : undefined;
    if (holder === undefined) return null;
    return { keep: markSavedChanges(holder.keep, slabs.changes), count: slabs.changes.length, texts, of: "slab" };
  } catch {
    return null;
  }
}

/** The sentence a page says when it is showing saved changes. `of` is what they are saved over, `"slab"` or `"keep"`. */
export function savedChangesSentence(count, of) {
  return `${count === 1 ? "One change saved on this site is" : `${count} changes saved on this site are`} shown here, highlighted, with what the profile’s ${of} says under ${count === 1 ? "it" : "each"}. ${count === 1 ? "It is" : "They are"} not in the profile’s ${of} yet: Accept changes puts ${count === 1 ? "it" : "them"} there, and Delete all changes drops ${count === 1 ? "it" : "them"}.`;
}
