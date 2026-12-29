// Making keeps: a fort's eight stones in, one person's keep out.
//
// A keep is a JSON document made from a fort's stones for someone. Making one is a file operation: no
// network, no login, nothing to revoke. Who receives which keep is the fort's own choice, written in the
// `Keep` column of its people tab.
//
// A person receives only their own part. The Champion's fort is every stone whole. A Knight's keep is
// their own row of the people tab and the events and tasks that name them, with what every knight
// shares: the fortnight's days and the day's blocks whole, and of any other tab the columns the site
// reads, which is the seasons and when each starts, what gives the days their dates. A row that names
// a category, not a person, belongs to the fort and stays with the Champion.
//
// Which tab holds what is its type (tab-types.js), which a stone lists under `types`. The people tab
// never travels whole, whatever its fort marked: a knight is handed nobody else's row.
//
// A knight who looks after royals or guests, by the `Responsibility` cell of their own row, receives
// those people's rows as they receive their own. knights-rows.js holds that rule.
//
// A royal has no keep of their own, and what the one Guest's keep holds is not ruled yet, so
// neither is made.
import { DEFAULT_FORT_NAME } from "../slab/fort-name.js";
import { TYPES_EVERY_KNIGHT_CARRIES_WHOLE, headersReadOnTab } from "../slab/tab-types.js";
import { codesOf, headerThatSaysWhose, isOneOfTheirRows, knightsPeople } from "./knights-rows.js";

export const KEEP_FORMAT = "fort-knight-keep";
/** 10 since the tasks tab's column for the task is headed `Description`, where it was `Task`.
 *  9 since a keep's stones say what type each tab is, and a Knight's carries what the types say.
 *  8 since a keep names its fort and says which row of the slab each of its rows is, and a Knight's
 *  carries its own rows as they were handed out. 7 since a fort's people are told apart by their `Code`, as 6 was for the header `Name`; 5 since a tab's columns became the fort's own, as 4 was for the mark becoming an exclamation
 *  point, 3 for starred tabs and 2 for starred columns. An open page that knows only the version before refuses
 *  the keep and asks for a reload, where it would otherwise draw it wrongly. */
export const KEEP_VERSION = 10;
/** The oldest version still read: only today's. Every change to the format bumps old keeps out, and
 *  they are made again from the slab, until M rules otherwise. */
export const OLDEST_KEEP_VERSION_READ = KEEP_VERSION;

/** The keep types this site makes today. */
export const KEEP_TYPES_MADE = Object.freeze(["Champion", "Knight"]);

/** The lists a stone keeps beside each tab's rows, one entry for each row. */
const LISTS_BESIDE_THE_ROWS = ["rowNumbers", "formulas", "fixed"];

/** The rows of the people tab, whichever stone and tab hold it. */
function peopleRowsOf(stones) {
  for (const stone of stones) {
    const tab = Object.keys(stone.tabs).find((candidate) => stone.types[candidate] === "people");
    if (tab !== undefined) return stone.tabs[tab];
  }
  return [];
}

/** Everyone the fort's stones name a keep for, in the slab's order: `{ person, type, made }`, where
 *  `made` says whether this site makes that type yet. */
export function keepHolders(stones) {
  return peopleRowsOf(stones)
    .filter((row) => row.Keep !== null)
    .map((row) => ({ person: String(row.Code), type: row.Keep, made: KEEP_TYPES_MADE.includes(row.Keep) }));
}

function onlyColumns(row, headers) {
  return Object.fromEntries(Object.entries(row).filter(([header]) => headers.includes(header)));
}

/** What a Knight's keep carries of one tab of a stone, as `{ rows, headers, indexes, theirs }`, or null
 *  when none of it travels. `indexes` says which row of the stone each row was, and `theirs` whether
 *  each is one of the knight's own. Every keep carries the days and the blocks whole, a tab the fort
 *  marked with @ whole, a column it marked with @ in every row, and the columns the site reads. Of a
 *  tab whose rows belong to people, the columns the site reads travel only in the knight's own rows. */
function knightsTab(stone, tab, isTheirs) {
  const type = stone.types[tab];
  const rows = stone.tabs[tab];
  const everyIndex = rows.map((row, index) => index);
  // A stone cut before stones listed their headers has them only as its rows' keys.
  const headers = stone.headers?.[tab] ?? [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const markedForEveryKeep = (stone.shared?.[tab] ?? []).filter((header) => headers.includes(header));
  const theirs = rows.map((row) => isTheirs(type, row));
  // The people tab is asked about first: no mark and no type brings everybody's row to a knight.
  const travelsWhole = type !== "people" && (TYPES_EVERY_KNIGHT_CARRIES_WHOLE.includes(type) || (stone.sharedTabs ?? []).includes(tab));
  if (travelsWhole) return { rows, headers, indexes: everyIndex, theirs };
  if (headerThatSaysWhose(type) !== null) {
    const kept = rows.map((row, index) => (theirs[index] ? row : onlyColumns(row, markedForEveryKeep)));
    // Another person's row with nothing written in its marked columns says nothing, and does not travel.
    const indexes = everyIndex.filter((index) => Object.values(kept[index]).some((value) => value !== null));
    return { rows: indexes.map((index) => kept[index]), headers, indexes, theirs: indexes.map((index) => theirs[index]) };
  }
  // Of any other tab, only what the site reads: the seasons and when each starts, the rooms' names.
  // A column of the fort's own stays with the Champion unless the fort marked it.
  const read = headersReadOnTab(type, stone.roles[tab]);
  const travelling = headers.filter((header) => read.includes(header) || markedForEveryKeep.includes(header));
  if (travelling.length === 0) return null;
  return { rows: rows.map((row) => onlyColumns(row, travelling)), headers: travelling, indexes: everyIndex, theirs };
}

function knightsStones(stones, person, fortName) {
  const peopleRows = peopleRowsOf(stones);
  const people = knightsPeople(peopleRows, person, fortName);
  const everyCode = codesOf(peopleRows);
  const isTheirs = (type, row) => isOneOfTheirRows(type, row, people, everyCode);
  const kept = [];
  for (const stone of stones) {
    const tabs = {};
    const headers = {};
    const travelled = {};
    for (const tab of Object.keys(stone.tabs)) {
      const travelling = knightsTab(stone, tab, isTheirs);
      if (travelling === null) continue;
      tabs[tab] = travelling.rows;
      headers[tab] = travelling.headers;
      travelled[tab] = travelling;
    }
    // A stone none of whose tabs a knight receives does not travel at all, not even as an empty shell:
    // an empty Health tab in a knight's keep would read as "this fort has no health reminders".
    if (Object.keys(tabs).length === 0) continue;
    // What a tab is travels only with the tab, so a keep says nothing of a tab it does not carry.
    const cut = {
      ...stone,
      tabs,
      types: Object.fromEntries(Object.keys(tabs).map((tab) => [tab, stone.types[tab]])),
      roles: Object.fromEntries(Object.keys(tabs).filter((tab) => stone.roles[tab] !== undefined).map((tab) => [tab, stone.roles[tab]])),
    };
    // The headers of a tab travel only with the tab, like its stars, and only for the columns that do.
    if (stone.headers !== undefined) cut.headers = headers;
    // The lists beside the rows are cut with the rows, in the one pass, so they cannot come apart.
    for (const list of LISTS_BESIDE_THE_ROWS) {
      if (stone[list] === undefined) continue;
      cut[list] = Object.fromEntries(Object.entries(travelled).map(([tab, { indexes }]) => [tab, indexes.map((index) => stone[list][tab][index])]));
    }
    if (cut.formulas !== undefined) {
      // Only the formulas of the cells a row still has: another person's row travels as its @ columns alone.
      for (const tab of Object.keys(cut.formulas)) {
        cut.formulas[tab] = cut.formulas[tab].map((formulaHeaders, index) => formulaHeaders.filter((header) => Object.hasOwn(tabs[tab][index], header)));
      }
    }
    // The knight's own rows as they are handed out, each with its row of the slab. What differs from
    // these when the keep comes back is what the knight changed, wherever they changed it.
    const handedOut = Object.entries(travelled)
      .filter(([tab]) => headerThatSaysWhose(stone.types[tab]) !== null && cut.rowNumbers !== undefined)
      .map(([tab, { rows, theirs }]) => [tab, rows
        .map((row, index) => ({ rowNumber: cut.rowNumbers[tab][index], cells: { ...row }, isTheirs: theirs[index] }))
        .filter((entry) => entry.isTheirs && entry.rowNumber !== null)
        .map(({ rowNumber, cells }) => ({ rowNumber, cells }))]);
    if (handedOut.length > 0) cut.handedOut = Object.fromEntries(handedOut);
    for (const field of ["starred", "starredTabs", "shared", "sharedTabs"]) delete cut[field];
    const starred = Object.entries(stone.starred ?? {})
      .filter(([tab]) => Object.hasOwn(tabs, tab))
      .map(([tab, starredHeaders]) => [tab, starredHeaders.filter((header) => headers[tab].includes(header))])
      .filter(([, starredHeaders]) => starredHeaders.length > 0);
    if (starred.length > 0) cut.starred = Object.fromEntries(starred);
    const starredTabs = (stone.starredTabs ?? []).filter((tab) => Object.hasOwn(tabs, tab));
    if (starredTabs.length > 0) cut.starredTabs = starredTabs;
    kept.push(cut);
  }
  return kept;
}

/** The keep for one of keepHolders' entries, of the fort named `fortName`. Throws for a type this site
 *  does not make yet. */
export function makeKeep(stones, holder, fortName = DEFAULT_FORT_NAME) {
  if (!KEEP_TYPES_MADE.includes(holder.type)) throw new Error(`A ${holder.type}'s keep is not made yet.`);
  if (typeof fortName !== "string" || fortName.trim() === "") throw new TypeError("makeKeep needs the fort's name.");
  return {
    meta: { format: KEEP_FORMAT, version: KEEP_VERSION, type: holder.type, person: holder.person, fort: fortName },
    stones: holder.type === "Champion" ? stones : knightsStones(stones, holder.person, fortName),
  };
}
