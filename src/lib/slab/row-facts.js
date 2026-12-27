// What a row read from a slab knows about where it came from, beside its cells. Each rides under a
// symbol, because every other key of a row is a header and a fort may write any header at all.

/** The row's number in the spreadsheet. */
export const ROW_NUMBER = Symbol("rowNumber");
/** The headers of the row's cells that hold a formula, among the columns the site reads. */
export const ROW_FORMULAS = Symbol("rowFormulas");
/** Whether the row holds a formula in any column at all, one the fort keeps to the slab included. */
export const ROW_IS_FIXED = Symbol("rowIsFixed");
