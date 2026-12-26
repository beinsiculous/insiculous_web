// Making keeps: a fort's eight stones in, one person's keep out.
//
// A keep is a JSON document made from a fort's stones for someone. Making one is a file operation: no
// network, no login, nothing to revoke. Who receives which keep is the fort's own choice, written in the
// `Keep` column of its `Friends&Family` tab.
//
// A person receives only their own part. The Champion's keep is every stone whole. A Knight's keep is
// their own `Friends&Family` row and the events and tasks that name them, with the four things every
// knight shares: the fortnight's days, the day's blocks, the shopping rubric, and when each season
// starts, which is what gives the days their dates. A row that names a
// category, not a person, belongs to the fort and stays with the Champion.
//
// What a Royal's and a Guest's keep hold is not ruled yet, so they are listed and not made.
import { SLAB_TABS } from "../slab/contract.js";
import { BETWEEN_PEOPLE, normalizeName } from "../slab/normalize.js";
import { SEASONS_TAB, SEASON_HEADER, SEASON_START_HEADER } from "./fortnight-calendar.js";

export const KEEP_FORMAT = "fort-knight-keep";
/** 7 since a fort's people are told apart by their `Code`, as 6 was for the header `Name`; 5 since a tab's columns became the fort's own, as 4 was for the mark becoming an exclamation
 *  point, 3 for starred tabs and 2 for starred columns. An open page that knows only the version before refuses
 *  the keep and asks for a reload, where it would otherwise draw it wrongly. */
export const KEEP_VERSION = 7;
/** The oldest version still read: only today's. Every change to the format bumps old keeps out, and
 *  they are made again from the slab, until M rules otherwise. */
export const OLDEST_KEEP_VERSION_READ = KEEP_VERSION;

/** The keep types this site makes today. */
export const KEEP_TYPES_MADE = Object.freeze(["Champion", "Knight"]);

/** The tabs a Knight's keep carries whole. */
const SHARED_WITH_EVERY_KNIGHT = ["Operations", "Work", "Shopping"];
/** The tabs whose rows each belong to someone, and the header that says whose a row is. A Knight's
 *  keep carries their own rows of these. */
const A_KNIGHTS_OWN_ROWS = { "Friends&Family": "Code", Events: "Category", Tasks: "Category" };

function headersTheSiteReads(tab) {
  const contract = SLAB_TABS.find((candidate) => candidate.tab === tab);
  return [...contract.required, ...contract.readWhenPresent];
}

function stoneOf(stones, key) {
  return stones.find((stone) => stone.meta.stone === key);
}

/** Everyone the fort's stones name a keep for, in the slab's order: `{ person, type, made }`, where
 *  `made` says whether this site makes that type yet. A fort whose `Friends&Family` tab is empty names
 *  nobody, and is given the one keep that needs no name: a Champion's. */
export function keepHolders(stones) {
  const people = stoneOf(stones, "folk-knowledge").tabs["Friends&Family"];
  if (people.length === 0) return [{ person: null, type: "Champion", made: true }];
  return people
    .filter((row) => row.Keep !== null)
    .map((row) => ({ person: String(row.Code), type: row.Keep, made: KEEP_TYPES_MADE.includes(row.Keep) }));
}

function onlyColumns(row, headers) {
  return Object.fromEntries(Object.entries(row).filter(([header]) => headers.includes(header)));
}

/** What a Knight's keep carries of one tab of a stone, as `{ rows, headers }`, or null when none of
 *  it travels. Every keep carries a tab the fort marked with @ whole, a column it marked with @ in
 *  every row, and the columns the site reads. Of a tab whose rows belong to people, the columns the
 *  site reads travel only in the knight's own rows. */
function knightsTab(stone, tab, isTheirs) {
  const rows = stone.tabs[tab];
  // A stone cut before stones listed their headers has them only as its rows' keys.
  const headers = stone.headers?.[tab] ?? [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const markedForEveryKeep = (stone.shared?.[tab] ?? []).filter((header) => headers.includes(header));
  if (SHARED_WITH_EVERY_KNIGHT.includes(tab) || (stone.sharedTabs ?? []).includes(tab)) return { rows, headers };
  if (Object.hasOwn(A_KNIGHTS_OWN_ROWS, tab)) {
    const kept = rows.map((row) => (isTheirs(row, A_KNIGHTS_OWN_ROWS[tab]) ? row : onlyColumns(row, markedForEveryKeep)));
    // Another person's row with nothing written in its marked columns says nothing, and does not travel.
    return { rows: kept.filter((row) => Object.values(row).some((value) => value !== null)), headers };
  }
  // The seasons' own columns travel only where they date the days: a tab with columns and not both of
  // them dates nothing, and a tab with no columns at all is a fort that names no seasons, which is
  // given the twelve months.
  const isBlank = rows.length === 0 && headers.length === 0;
  const datesNothing = tab === SEASONS_TAB && !isBlank && ![SEASON_HEADER, SEASON_START_HEADER].every((header) => headers.includes(header));
  const read = datesNothing ? [] : headersTheSiteReads(tab);
  const travelling = headers.filter((header) => read.includes(header) || markedForEveryKeep.includes(header));
  if (travelling.length === 0 && !(tab === SEASONS_TAB && isBlank)) return null;
  return { rows: rows.map((row) => onlyColumns(row, travelling)), headers: travelling };
}

function knightsStones(stones, person) {
  // A `Category` cell may name several people, and the row is then each one's own.
  const theirCode = normalizeName(person);
  const isTheirs = (row, header) => {
    const named = normalizeName(row[header]);
    return named === theirCode || (header === "Category" && named.split(BETWEEN_PEOPLE).includes(theirCode));
  };
  const kept = [];
  for (const stone of stones) {
    const tabs = {};
    const headers = {};
    for (const tab of Object.keys(stone.tabs)) {
      const travelling = knightsTab(stone, tab, isTheirs);
      if (travelling === null) continue;
      tabs[tab] = travelling.rows;
      headers[tab] = travelling.headers;
    }
    // A stone none of whose tabs a knight receives does not travel at all, not even as an empty shell:
    // an empty Health tab in a knight's keep would read as "this fort has no health reminders".
    if (Object.keys(tabs).length === 0) continue;
    const cut = { ...stone, tabs };
    // The headers of a tab travel only with the tab, like its stars, and only for the columns that do.
    if (stone.headers !== undefined) cut.headers = headers;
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

/** The keep for one of keepHolders' entries. Throws for a type this site does not make yet. */
export function makeKeep(stones, holder) {
  if (!KEEP_TYPES_MADE.includes(holder.type)) throw new Error(`A ${holder.type}'s keep is not made yet.`);
  return {
    meta: { format: KEEP_FORMAT, version: KEEP_VERSION, type: holder.type, person: holder.person },
    stones: holder.type === "Champion" ? stones : knightsStones(stones, holder.person),
  };
}
