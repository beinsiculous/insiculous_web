// The keep a Champion's pages draw while changes are saved on the site: the one the saved slab
// makes, its rows marked with what differs from the profile's slab (saved-marks.js).
import { normalizeName } from "../slab/normalize.js";
import { keepsOfSlab } from "./keeps-of-slab.js";
import { markSavedChanges } from "./saved-marks.js";
import { readSlabsOf, slabTextsOf } from "./saved-slab.js";

/** Resolves `{ keep, count, texts }`, the Champion's file the saved slab makes in place of `keep`,
 *  the profile's stored one, with its rows marked, how many changes are saved, and the two slabs'
 *  stored texts as they were read; or null when the
 *  pages should draw the stored keep as it is: nothing is saved, the file is not a Champion's or is
 *  another fort's, the saved slab no longer reads, or it no longer makes a Champion's file. Never
 *  throws. */
export async function keepWithSavedChanges(profileId, keep) {
  try {
    if (keep.meta.type !== "Champion") return null;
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
    return { keep: markSavedChanges(holder.keep, slabs.changes), count: slabs.changes.length, texts };
  } catch {
    return null;
  }
}

/** The sentence a page says when it is showing saved changes. */
export function savedChangesSentence(count) {
  return `${count === 1 ? "One change saved on this site is" : `${count} changes saved on this site are`} shown here, highlighted, with what the profile’s slab says under ${count === 1 ? "it" : "each"}. ${count === 1 ? "It is" : "They are"} not in the profile’s slab yet: Accept changes puts ${count === 1 ? "it" : "them"} there, and Delete all changes drops ${count === 1 ? "it" : "them"}.`;
}
