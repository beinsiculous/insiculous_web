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
import { normalizeName } from "../slab/normalize.js";
import { SEASONS_TAB, SEASON_HEADER, SEASON_START_HEADER } from "./fortnight-calendar.js";

export const KEEP_FORMAT = "fort-knight-keep";
/** 5 since a tab's columns became the fort's own, as 4 was for the mark becoming an exclamation point,
 *  3 for starred tabs and 2 for starred columns. An open page that knows only the version before refuses
 *  the keep and asks for a reload, where it would otherwise draw it wrongly. */
export const KEEP_VERSION = 5;
/** The oldest version still read. An older keep's cells carry the asterisk: read with today's mark, a
 *  cell the fort chose to show would vanish and a hidden one that happens to end in an exclamation
 *  point would appear. */
export const OLDEST_KEEP_VERSION_READ = 4;

/** The keep types this site makes today. */
export const KEEP_TYPES_MADE = Object.freeze(["Champion", "Knight"]);

/** The tabs a Knight's keep carries whole, by the stone each is cut into. */
const SHARED_WITH_EVERY_KNIGHT = { "fix-knit": ["Operations"], "fret-knot": ["Work"], "fort-knight": ["Shopping"] };
/** The tabs a Knight's keep carries only some columns of: the ones the site reads. A knight's days
 *  take their dates from the fort's seasons, so each season's name, the words for its start and its
 *  emoji travel, and nothing else the fort wrote about a season. */
const COLUMNS_SHARED_WITH_EVERY_KNIGHT = { "foe-kiss": [SEASONS_TAB] };
/** The tabs a Knight's keep carries only their own rows of, and the header that says whose a row is. */
const A_KNIGHTS_OWN_ROWS = { "folk-knowledge": { "Friends&Family": "Recipient" }, "fort-knight": { Events: "Category", Tasks: "Category" } };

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
    .map((row) => ({ person: String(row.Recipient), type: row.Keep, made: KEEP_TYPES_MADE.includes(row.Keep) }));
}

function knightsStones(stones, person) {
  const isTheirs = (row, header) => normalizeName(row[header]) === normalizeName(person);
  const kept = [];
  for (const stone of stones) {
    const shared = SHARED_WITH_EVERY_KNIGHT[stone.meta.stone] ?? [];
    const own = A_KNIGHTS_OWN_ROWS[stone.meta.stone] ?? {};
    const columnsOnly = COLUMNS_SHARED_WITH_EVERY_KNIGHT[stone.meta.stone] ?? [];
    const travels = (tab, header) => !columnsOnly.includes(tab) || headersTheSiteReads(tab).includes(header);
    // A seasons tab that cannot date the days does not travel: cut down to the columns the site reads
    // it would be rows of nothing, and a tab with no columns left reads as a fort that names no
    // seasons, which is given the twelve months.
    const datesTheDays = (tab) => {
      const headers = stone.headers?.[tab] ?? [];
      const isBlank = stone.tabs[tab].length === 0 && headers.length === 0;
      return isBlank || [SEASON_HEADER, SEASON_START_HEADER].every((header) => headers.includes(header));
    };
    const tabs = {};
    for (const [tab, rows] of Object.entries(stone.tabs)) {
      if (shared.includes(tab)) tabs[tab] = rows;
      else if (columnsOnly.includes(tab) && !datesTheDays(tab)) continue;
      else if (columnsOnly.includes(tab)) tabs[tab] = rows.map((row) => Object.fromEntries(Object.entries(row).filter(([header]) => travels(tab, header))));
      else if (Object.hasOwn(own, tab)) tabs[tab] = rows.filter((row) => isTheirs(row, own[tab]));
    }
    // A stone none of whose tabs a knight receives does not travel at all, not even as an empty shell:
    // an empty Health tab in a knight's keep would read as "this fort has no health reminders".
    if (Object.keys(tabs).length === 0) continue;
    const cut = { ...stone, tabs };
    // The headers of a tab travel only with the tab, like its stars.
    if (stone.headers !== undefined) {
      cut.headers = Object.fromEntries(Object.entries(stone.headers).filter(([tab]) => Object.hasOwn(tabs, tab)).map(([tab, headers]) => [tab, headers.filter((header) => travels(tab, header))]));
    }
    // The stars of a tab travel only with the tab.
    const starred = Object.entries(stone.starred ?? {})
      .filter(([tab]) => Object.hasOwn(tabs, tab))
      .map(([tab, headers]) => [tab, headers.filter((header) => travels(tab, header))])
      .filter(([, headers]) => headers.length > 0);
    if (stone.starred !== undefined) delete cut.starred;
    if (starred.length > 0) cut.starred = Object.fromEntries(starred);
    const starredTabs = (stone.starredTabs ?? []).filter((tab) => Object.hasOwn(tabs, tab));
    if (stone.starredTabs !== undefined) delete cut.starredTabs;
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
