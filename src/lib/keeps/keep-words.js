// What a keep is called. The file format is one, `fort-knight-keep`, whoever it is for, but a Champion's
// is a fort: a Champion has a fort and a knight has a keep (M, 2026-12-26).

/** The word for a keep of this type: "fort" for a Champion's, "keep" for any other. */
export function wordForKeep(type) {
  return type === "Champion" ? "fort" : "keep";
}

/** Whose keep one of `type` for `person` is, in words: "RV’s keep", or "RV’s fort" for a Champion's.
 *  The Guest's is every guest's, so it is "the Guest’s keep" whatever code its row has. */
export function whoseKeep(type, person) {
  return type === "Guest" ? "the Guest’s keep" : `${person}’s ${wordForKeep(type)}`;
}
