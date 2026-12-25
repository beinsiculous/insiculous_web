// What a screen shows of a cell, under the fort's stars. Its own file, with no DOM in it, so the code
// that works out a fortnight can ask the same question the code that draws one does.

/** What a screen shows of a cell. A fort stars a header to keep that column off the screen, and ends a
 *  cell of it with a star to show that one cell after all; the cell's own star is a mark and is not
 *  shown. Returns null for a cell that is not shown. */
export function shownValue(value, columnIsStarred) {
  if (!columnIsStarred) return value;
  if (typeof value !== "string") return null;
  const written = value.trimEnd();
  if (!written.endsWith("*")) return null;
  const shown = written.slice(0, -1).trimEnd();
  return shown === "" ? null : shown;
}

/** What the fort wrote in a cell, for the site to read: the cell without the closing star that, in a
 *  starred column, only says "show this one". A cell of an unstarred column is returned as it is. */
export function writtenValue(value, columnIsStarred) {
  if (!columnIsStarred || typeof value !== "string") return value;
  const written = value.trimEnd();
  return written.endsWith("*") ? written.slice(0, -1).trimEnd() : value;
}
