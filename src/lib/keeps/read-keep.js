// Reading a keep someone was handed, or one this browser stored earlier: is it a keep this site can draw?
//
// A knight loads the file their Champion gave them without ever seeing the slab, so this is the only
// check that file gets. It is a picked file, hand-editable JSON, and is trusted for nothing: the pages
// that draw a keep index straight into its stones and tabs, so every shape they rely on is checked here
// and a file that fails gets one plain sentence, never a page that throws.
//
// It is looser than the schema on purpose. The schema certifies what this site WRITES; this accepts what
// a later version might write too, by ignoring any field, stone or tab it does not know.
import { DAYS_IN_A_FORTNIGHT, KEEP_TYPES, SLAB_TABS, STONES, WEEKDAYS } from "../slab/contract.js";
import { KEEP_FORMAT, KEEP_TYPES_MADE, KEEP_VERSION, OLDEST_KEEP_VERSION_READ } from "./make-keep.js";

const NOT_A_KEEP = "That file is not a Fort Knight keep.";
/** The formats the site read before it was rebuilt around slabs. */
const FORMATS_BEFORE_THE_REBUILD = ["keep", "myfort"];

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A cell is text, yes or no, or a number JSON can hold: an infinity is written to a file as nothing. */
function isCell(value) {
  return value === null || ["string", "boolean"].includes(typeof value) || Number.isFinite(value);
}

/** The starred headers a stone lists, for the tabs given, or null when the list is not one. A list that
 *  cannot be read refuses the whole keep: guessing would put on a screen what a fort starred to keep off it. */
function readStarred(starred, tabNames) {
  if (starred === undefined) return {};
  if (!isPlainObject(starred)) return null;
  const known = {};
  for (const tab of tabNames) {
    const headers = starred[tab];
    if (headers === undefined) continue;
    if (!Array.isArray(headers) || !headers.every((header) => typeof header === "string")) return null;
    known[tab] = headers;
  }
  return known;
}

/** The headers a stone lists for the tabs given, in each tab's own order, or null when the list is not
 *  one. A stone from before tabs had columns of their fort's own lists none. */
function readHeaders(headers, tabNames) {
  if (headers === undefined) return {};
  if (!isPlainObject(headers)) return null;
  const known = {};
  for (const tab of tabNames) {
    const listed = headers[tab];
    if (listed === undefined) continue;
    if (!Array.isArray(listed) || !listed.every((header) => typeof header === "string")) return null;
    known[tab] = listed;
  }
  return known;
}

/** The starred tabs a stone lists, among the tabs given, or null when the list is not one. */
function readStarredTabs(starredTabs, tabNames) {
  if (starredTabs === undefined) return [];
  if (!Array.isArray(starredTabs) || !starredTabs.every((tab) => typeof tab === "string")) return null;
  return tabNames.filter((tab) => starredTabs.includes(tab));
}

function isARowNumber(value) {
  return Number.isInteger(value) && value >= 1;
}

/** The three lists a stone keeps beside each tab's rows, for the tabs given, each made as long as its
 *  tab's rows: `{ rowNumbers, formulas, fixed }`, or null when one is not the shape it must be. A list
 *  shorter than its rows is filled out as a row with no place in the slab would be, since a keep may
 *  be edited off the site and a row added at the end of a tab has no entry. A list longer than its
 *  rows, or one that gives two rows the same number, says where rows are that it cannot, and is refused. */
function readListsBesideTheRows(stone, tabs) {
  const read = { rowNumbers: {}, formulas: {}, fixed: {} };
  const shapes = {
    rowNumbers: { isAnEntry: (entry) => entry === null || isARowNumber(entry), missing: () => null },
    formulas: { isAnEntry: (entry) => Array.isArray(entry) && entry.every((header) => typeof header === "string"), missing: () => [] },
    fixed: { isAnEntry: (entry) => typeof entry === "boolean", missing: () => false },
  };
  for (const [list, shape] of Object.entries(shapes)) {
    if (stone[list] !== undefined && !isPlainObject(stone[list])) return null;
    for (const [tab, rows] of Object.entries(tabs)) {
      // Only a list that is not there at all is filled out: one that is there and is not a list says nothing a page can use.
      const written = stone[list]?.[tab];
      const listed = written === undefined ? [] : written;
      if (!Array.isArray(listed) || listed.length > rows.length || !listed.every(shape.isAnEntry)) return null;
      read[list][tab] = [...listed, ...Array.from({ length: rows.length - listed.length }, shape.missing)];
    }
  }
  for (const numbers of Object.values(read.rowNumbers)) {
    const placed = numbers.filter((number) => number !== null);
    if (new Set(placed).size !== placed.length) return null;
  }
  return read;
}

/** The rows a Knight's keep says were handed out, for the tabs given, or null when the list is not one:
 *  by tab, `{ rowNumber, cells }`, no row of the slab twice. */
function readHandedOut(handedOut, tabNames) {
  if (handedOut === undefined) return {};
  if (!isPlainObject(handedOut)) return null;
  const known = {};
  for (const tab of tabNames) {
    const rows = handedOut[tab];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) return null;
    for (const row of rows) {
      if (!isPlainObject(row) || !isARowNumber(row.rowNumber) || !isPlainObject(row.cells) || !Object.values(row.cells).every(isCell)) return null;
    }
    if (new Set(rows.map((row) => row.rowNumber)).size !== rows.length) return null;
    known[tab] = rows;
  }
  return known;
}

/** The known stones of a keep, each with only its known tabs, or null when one is not the shape the pages
 *  draw. A stone given twice is refused: the check below would pass on the first and a page would draw the second. */
function readStones(stones) {
  if (!Array.isArray(stones)) return null;
  const tabsOfStone = new Map(STONES.map((stone) => [stone.key, stone.tabs]));
  const known = [];
  for (const stone of stones) {
    if (!isPlainObject(stone) || !isPlainObject(stone.meta) || !isPlainObject(stone.tabs)) return null;
    const tabNames = tabsOfStone.get(stone.meta.stone);
    if (!tabNames) continue;
    if (known.some((earlier) => earlier.meta.stone === stone.meta.stone)) return null;
    const tabs = {};
    for (const tab of tabNames) {
      const rows = stone.tabs[tab];
      if (rows === undefined) continue;
      if (!Array.isArray(rows) || !rows.every((row) => isPlainObject(row) && Object.values(row).every(isCell))) return null;
      tabs[tab] = rows;
    }
    const starred = readStarred(stone.starred, Object.keys(tabs));
    const starredTabs = readStarredTabs(stone.starredTabs, Object.keys(tabs));
    const headers = readHeaders(stone.headers, Object.keys(tabs));
    const lists = readListsBesideTheRows(stone, tabs);
    const handedOut = readHandedOut(stone.handedOut, Object.keys(tabs));
    if (starred === null || starredTabs === null || headers === null || lists === null || handedOut === null) return null;
    const read = { ...stone, tabs, ...lists };
    if (stone.handedOut !== undefined) read.handedOut = handedOut;
    if (stone.headers !== undefined) read.headers = headers;
    if (stone.starred !== undefined) read.starred = starred;
    if (stone.starredTabs !== undefined) read.starredTabs = starredTabs;
    known.push(read);
  }
  return known;
}

/** Whether the Fix Knit stone lays out the fortnight every page draws from. */
function laysOutTheFortnight(fixKnit) {
  if (!fixKnit || !isPlainObject(fixKnit.fortnight) || !WEEKDAYS.includes(fixKnit.fortnight.startWeekday)) return false;
  const operations = fixKnit.tabs.Operations;
  return Array.isArray(operations) && operations.length > 0 && operations.every((row) => Number.isInteger(row["Day Key"]) && row["Day Key"] >= 1 && row["Day Key"] <= DAYS_IN_A_FORTNIGHT);
}

/** Decide whether parsed JSON is a keep this site can draw. Returns `{ ok: true, keep }`, the keep with
 *  only the stones and tabs this site knows, or `{ ok: false, reason }`, one sentence, with
 *  `bumped: true` when the keep is one an update to the site left behind. It never throws: the pages
 *  call it while they start, on a file anyone may have edited. */
export function readKeep(parsed) {
  try {
    return readKeepOrThrow(parsed);
  } catch {
    return { ok: false, reason: NOT_A_KEEP };
  }
}

function readKeepOrThrow(parsed) {
  const refuse = (reason) => ({ ok: false, reason });
  if (!isPlainObject(parsed) || !isPlainObject(parsed.meta)) return refuse(NOT_A_KEEP);
  const { format, version, type, person, fort } = parsed.meta;
  if (FORMATS_BEFORE_THE_REBUILD.includes(format)) {
    return refuse("That is a keep from before Fort Knight was rebuilt, which this site no longer reads; upload your slab to make a new one.");
  }
  if (format !== KEEP_FORMAT || !Number.isInteger(version) || version < 1) return refuse(NOT_A_KEEP);
  // A keep from before the site's last change to the format is not read in the old way or repaired: it
  // is refused, and made again from the slab.
  if (version > KEEP_VERSION) return refuse("That keep was made by a newer version of this site than the one open here; reload the page and try again.");
  if (!KEEP_TYPES.includes(type) || !(person === null || typeof person === "string")) return refuse(NOT_A_KEEP);
  // Only the Champion holds the slab; everyone else is told who does.
  if (version < OLDEST_KEEP_VERSION_READ) {
    return {
      ...refuse(type === "Champion"
        ? "That keep was made before this site was last updated; upload your slab to make a new one."
        : "That keep was made before this site was last updated; ask your fort’s Champion for a new one."),
      bumped: true,
    };
  }
  if (!KEEP_TYPES_MADE.includes(type)) return refuse(`That is a ${type}'s keep, which this site does not show yet.`);
  if (typeof fort !== "string" || fort.trim() === "") return refuse(NOT_A_KEEP);

  const stones = readStones(parsed.stones);
  if (stones === null || !laysOutTheFortnight(stones.find((stone) => stone.meta.stone === "fix-knit"))) return refuse(NOT_A_KEEP);
  return { ok: true, keep: { ...parsed, stones } };
}

/** readKeep for the text of a file. */
export function readKeepText(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "That file is not readable JSON." };
  }
  return readKeep(parsed);
}

/** The headers a keep's fort starred, by tab name, whichever stone each tab is in. A tab with none is absent. */
export function starredOfKeep(keep) {
  const starred = {};
  for (const stone of keep.stones) Object.assign(starred, stone.starred ?? {});
  return starred;
}

/** The tabs a keep's fort starred, to keep the whole of each off the screen. */
export function starredTabsOfKeep(keep) {
  return keep.stones.flatMap((stone) => stone.starredTabs ?? []);
}

/** The tabs a keep carries, by tab name, whichever stone each is in. A tab the keep does not carry is absent. */
export function tabsOfKeep(keep) {
  const tabs = {};
  for (const stone of keep.stones) Object.assign(tabs, stone.tabs);
  return tabs;
}

/** The headers a keep lists, by tab name, whichever stone each tab is in. */
export function headersOfKeep(keep) {
  const headers = {};
  for (const stone of keep.stones) Object.assign(headers, stone.headers ?? {});
  return headers;
}

/** The headers of some rows of a tab, for a page drawing them as a table: the ones the keep `listed`
 *  for the tab, in its order, then any other a row has, in the order first met. An older keep lists
 *  none, and a keep is a file someone may have edited, so the rows are always asked too. */
export function headersOfRows(rows, listed = []) {
  return [...new Set([...listed, ...rows.flatMap((row) => Object.keys(row))])];
}

/** A row's cell under a header, or null when the row has no such cell. A header is the fort's own
 *  text, and `constructor` is text too. */
export function cellOf(row, header) {
  return Object.hasOwn(row, header) ? row[header] : null;
}

/** The headers of a tab the site reads: the ones every fort's tab has, and the ones it may have. */
export function headersTheSiteReadsOfTab(tab) {
  const contract = SLAB_TABS.find((candidate) => candidate.tab === tab);
  return [...contract.required, ...contract.readWhenPresent];
}
