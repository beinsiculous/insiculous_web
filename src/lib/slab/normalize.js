// The one way two names are compared, anywhere a slab or a keep is read.
//
// A Champion types "Friends & Family" in one cell and "friends&family" in the next, and means the same
// thing both times. Every check that asks "is this the same name" goes through here, so the reader that
// accepts a slab and the code that later looks a person up in it can never disagree about the answer.

/** A name reduced to what identifies it: no spaces at all, lower case. */
export function normalizeName(text) {
  return String(text ?? "").replace(/\s+/g, "").toLowerCase();
}
