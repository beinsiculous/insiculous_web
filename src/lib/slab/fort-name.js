// A fort's name: its slab's file name without the extension. The name is not inside the file, so
// whatever reads a slab or makes a keep is told it.

/** The name of a fort whose slab's file has none to give. */
export const DEFAULT_FORT_NAME = "FortKnight";

/** The fort's name a slab's file name gives: the name without `.xlsx` in any letter case, trimmed,
 *  or the default when nothing is left. */
export function fortNameOfSlab(fileName) {
  const name = String(fileName ?? "").trim().replace(/\.xlsx$/i, "").trim();
  return name === "" ? DEFAULT_FORT_NAME : name;
}
