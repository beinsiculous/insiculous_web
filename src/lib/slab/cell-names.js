// How a spreadsheet names a column and a cell: `AB` is column 28, and `AB7` is its cell in row 7.

/** The letters of a 1-based column: 1 is "A", 28 is "AB". */
export function columnLetters(column) {
  let letters = "";
  for (let remaining = column; remaining > 0; remaining = Math.floor((remaining - 1) / 26)) {
    letters = String.fromCharCode(65 + ((remaining - 1) % 26)) + letters;
  }
  return letters;
}

/** The 1-based column a cell reference names: "A7" is 1, "AB7" is 28. */
export function columnOf(reference) {
  let column = 0;
  for (const letter of reference) {
    const code = letter.charCodeAt(0);
    if (code < 65 || code > 90) break;
    column = column * 26 + (code - 64);
  }
  return column;
}

/** The name of the cell in a column and a row: column 28 of row 7 is "AB7". */
export function cellName(column, rowNumber) {
  return `${columnLetters(column)}${rowNumber}`;
}

/** A range that covers every cell a sheet can have. */
export const EVERY_CELL = Object.freeze({ firstColumn: 1, lastColumn: 16384, firstRow: 1, lastRow: 1048576 });

/** The rows and columns a range reference covers, `B2:C10` or the one cell `B2`, with or without the
 *  `$` that pins a row or a column, or null when it is not one. */
export function rangeOf(reference) {
  const match = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(String(reference ?? "").replaceAll("$", ""));
  if (!match) return null;
  const [, firstLetters, firstRow, lastLetters = firstLetters, lastRow = firstRow] = match;
  return { firstColumn: columnOf(firstLetters), lastColumn: columnOf(lastLetters), firstRow: Number(firstRow), lastRow: Number(lastRow) };
}

/** The range a formula element fills beyond its own cell, from its `ref`: an array formula, a data
 *  table and a shared formula each name one, and only the cell the formula is written in carries it.
 *  Null when it names none, and every cell when what it names cannot be read, since a cell wrongly
 *  taken for a formula's is only locked, and one wrongly taken for free is written over. */
export function rangeAFormulaFills(attributes) {
  if (attributes.ref === undefined) return null;
  return rangeOf(attributes.ref) ?? EVERY_CELL;
}
