// What a keep is called. The file format is one, `fort-knight-keep`, whoever it is for, and so is the
// word: a Commander's keep, a Champion's keep, a Knight's keep or a Guest keep (M, 2026-12-29). A
// keep lives in a fort and a fort in a castle; neither of those is a file.

/** A keep of this type, in words: "Champion’s keep", "Knight’s keep", "Guest keep". */
export function keepOfType(type) {
  return type === "Guest" ? "Guest keep" : `${type}’s keep`;
}

/** Whose keep one of `type` for `person` is, in words: a person's is "[CODE]’s keep" whatever its
 *  type. The Guest keep is every guest's, so it is "the Guest keep" whatever code its row has. */
export function whoseKeep(type, person) {
  return type === "Guest" ? "the Guest keep" : `${person}’s keep`;
}
