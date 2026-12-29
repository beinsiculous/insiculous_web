// The types of tab a slab has, and which one a tab is.
//
// A slab's ten tabs are named for the ten categories, and a name says which category a tab is, never
// what it holds. What a tab holds is its type, and but for `Events` and `Tasks`, which are fixed to
// theirs by name, a tab takes its type from its columns: a `Code` column makes a tab the fort's
// people wherever it is, so one fort keeps its days on `Operations` and another on `Health`.
//
// One tab holds one type. This is the one place that says which, for the reader and for everything
// that later asks a stone or a keep what one of its tabs is.
import { NAME_HEADER } from "./contract.js";
import { normalizeName } from "./normalize.js";
import { SlabRefusal } from "./refusal.js";

/** The words a header starts with to be the column that says when each season starts. A fort ends it
 *  as it likes: `Season Start On The Sunday...`. */
export const SEASON_START_WORDS = "Season Start";
export const SEASON_HEADER = "Season";

/** Each type: the words a sentence calls it by, the header whose presence makes a tab that type
 *  (`trigger`), the headers it must then have, trigger included (`required`), the ones the site reads
 *  when they are there (`readWhenPresent`), the ones that cannot be kept off the screen because the
 *  site builds the fortnight and the keeps from them (`cannotBeMarked`), and whether a slab has one
 *  such tab at most (`isOnOneTab`). The season-start type has no trigger header: its trigger is any
 *  header that starts with SEASON_START_WORDS. */
export const TAB_TYPES = Object.freeze({
  people: Object.freeze({ words: "the people tab", trigger: "Code", required: ["Code", "Keep", "Responsibility"], readWhenPresent: [NAME_HEADER], cannotBeMarked: ["Code", "Keep", "Responsibility"], isOnOneTab: true }),
  days: Object.freeze({ words: "the days tab", trigger: "Weekday", required: ["Weekday", "Day Key"], readWhenPresent: ["Day Type", "7:30 AM Inspection"], cannotBeMarked: ["Day Key", "Weekday", "7:30 AM Inspection"], isOnOneTab: true }),
  "season-starts": Object.freeze({ words: "the season-start tab", trigger: null, required: [SEASON_HEADER], readWhenPresent: ["Emoji"], cannotBeMarked: [], isOnOneTab: true }),
  blocks: Object.freeze({ words: "the blocks tab", trigger: "Block", required: ["Block", "Timeframe"], readWhenPresent: ["Emoji"], cannotBeMarked: [], isOnOneTab: true }),
  rooms: Object.freeze({ words: "the rooms tab", trigger: "Room", required: ["Room"], readWhenPresent: [], cannotBeMarked: ["Room"], isOnOneTab: true }),
  "kept-by-season": Object.freeze({ words: "a tab kept by season", trigger: SEASON_HEADER, required: [SEASON_HEADER], readWhenPresent: [], cannotBeMarked: [], isOnOneTab: false }),
  events: Object.freeze({ words: "the events tab", trigger: null, required: ["Day Key", "Category"], readWhenPresent: ["Description"], cannotBeMarked: ["Day Key", "Category"], isOnOneTab: true }),
  tasks: Object.freeze({ words: "the tasks tab", trigger: null, required: ["Day Key", "Category", "Subject", "Description"], readWhenPresent: [], cannotBeMarked: ["Day Key", "Category"], isOnOneTab: true }),
  plain: Object.freeze({ words: "a plain tab", trigger: null, required: [], readWhenPresent: [], cannotBeMarked: [], isOnOneTab: false }),
});

/** The two tabs whose type is their name's, whatever columns a fort adds to them. */
export const FIXED_TYPE_OF_TAB = Object.freeze({ Events: "events", Tasks: "tasks" });

/** The types that claim a tab by a column, in the order their columns are looked for. Kept by season
 *  is not among them: a `Season` column makes a tab that only when nothing else claims it. */
const CLAIMING_TYPES = Object.freeze(["people", "days", "season-starts", "blocks", "rooms"]);

/** The types a slab must have on some tab. `Events` and `Tasks` are tabs by name, so a slab that has
 *  its ten tabs has those two. */
export const REQUIRED_TYPES = Object.freeze(["people", "days", "season-starts"]);

/** The types whose tab a Knight's keep carries whole: every knight plans by the fort's days and by
 *  the blocks of its day. */
export const TYPES_EVERY_KNIGHT_CARRIES_WHOLE = Object.freeze(["days", "blocks"]);

/** The tab that is `type` among `types`, a map from each tab to its type as a slab, a stone or a keep
 *  gives it, or null when none is. For a type a slab has on one tab. */
export function tabOfType(types, type) {
  return Object.keys(types).find((tab) => types[tab] === type) ?? null;
}

/** The headers the site reads on a tab of `type`, the ones it must have and the ones it may:
 *  `roles` is the tab's own (typeOfTab), which names the season-start column as its fort headed it. */
export function headersReadOnTab(type, roles = {}) {
  const { required, readWhenPresent } = TAB_TYPES[type];
  return [...required, ...readWhenPresent, ...(typeof roles.seasonStart === "string" ? [roles.seasonStart] : [])];
}

/** The type of a tab that has no header row: nothing claims it. */
export function typeOfEmptyTab(tab) {
  return Object.hasOwn(FIXED_TYPE_OF_TAB, tab) ? FIXED_TYPE_OF_TAB[tab] : "plain";
}

function listed(names) {
  const said = names.map((name) => `\`${name}\``);
  return said.length < 2 ? said.join("") : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`;
}

/** Whether a header is the season-start column: it says SEASON_START_WORDS and stops there, or goes
 *  on after a space. Letter case and doubled spaces are a fort's typing, not another header. */
export function isSeasonStartHeader(header) {
  const words = String(header).trim().replace(/\s+/g, " ").toLowerCase();
  const start = SEASON_START_WORDS.toLowerCase();
  return words === start || words.startsWith(`${start} `);
}

/** What a rhythm column's header starts with, ends with and puts between its two names: `/MEAL/TASK/`. */
export const RHYTHM_MARK = "/";

/** A rhythm name reduced to what a cell is compared by: trimmed, a run of spaces as one, lower case.
 *  Not normalizeName, which drops every space and would take `MealPrep` for `Meal Prep`. */
function rhythmKey(text) {
  return String(text ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/** The two names a header gives the days, or null when it is not two different names between three
 *  slashes. */
function rhythmNames(header) {
  const parts = String(header).trim().split(RHYTHM_MARK);
  if (parts.length !== 4 || parts[0] !== "" || parts[3] !== "") return null;
  const names = [parts[1].trim().replace(/\s+/g, " "), parts[2].trim().replace(/\s+/g, " ")];
  return names.includes("") || rhythmKey(names[0]) === rhythmKey(names[1]) ? null : names;
}

const startsARhythm = (header) => String(header).trim().startsWith(RHYTHM_MARK);

/** The rhythm column among a days tab's `headers`, as `{ header, names }`, or null: the one column
 *  whose header gives the days two names to take turns with. Never throws, for a page drawing a keep,
 *  which may have been made before a slab was held to this or changed by hand: a header that is not
 *  two names, or a second such column, is then no rhythm column at all. */
export function rhythmIn(headers) {
  const found = headers.filter(startsARhythm);
  const names = found.length === 1 ? rhythmNames(found[0]) : null;
  return names === null ? null : { header: found[0], names };
}

/** Which of a rhythm's two names a cell says, as the header spells it, or null when it says neither. */
export function rhythmNameOf(rhythm, cell) {
  return rhythm.names.find((name) => rhythmKey(name) === rhythmKey(cell)) ?? null;
}

/** rhythmIn for the slab reader, which refuses what a page does without: throws a SlabRefusal, one
 *  sentence, for a header of the days tab `tab` that starts a rhythm and is not two different names,
 *  and for two rhythm columns. */
function rhythmOf(tab, headers, cellOf) {
  const found = headers.filter(startsARhythm);
  if (found.length > 1) {
    throw new SlabRefusal(`The \`${tab}\` tab has two columns whose headers start with \`${RHYTHM_MARK}\`, in cells ${cellOf(found[0])} and ${cellOf(found[1])}; the days take turns one way, so keep one.`);
  }
  if (found.length === 1 && rhythmNames(found[0]) === null) {
    throw new SlabRefusal(`Cell ${cellOf(found[0])} of the \`${tab}\` tab says \`${found[0]}\`; on the days tab a header that starts with \`${RHYTHM_MARK}\` names the two kinds of day between slashes, two different ones, as \`/MEAL/TASK/\` does.`);
  }
  return rhythmIn(headers);
}

/** The columns a tab of `type` needs, as a sentence's object: `columns headed ..., in any order`. */
export function columnsNeededBy(type) {
  if (type === "season-starts") return `a column headed \`${SEASON_HEADER}\` and one whose header starts with \`${SEASON_START_WORDS}\``;
  const { required } = TAB_TYPES[type];
  return required.length === 1 ? `a column headed ${listed(required)}` : `columns headed ${listed(required)}, in any order`;
}

/** The types whose columns a tab has, as a list of `{ type, header }` in the order of CLAIMING_TYPES,
 *  `header` as the fort wrote it. A trigger counts in any letter case or spacing: a tab with a `code`
 *  column is meant as the people tab, and is told to spell it, not read as a plain one. */
function claimsOn(headers) {
  const written = new Map(headers.map((header) => [normalizeName(header), header]));
  return CLAIMING_TYPES.flatMap((type) => {
    if (type === "season-starts") return headers.filter(isSeasonStartHeader).map((header) => ({ type, header }));
    const header = written.get(normalizeName(TAB_TYPES[type].trigger));
    return header === undefined ? [] : [{ type, header }];
  });
}

/** The type a tab's columns point at, without asking whether they are all there or spelled right:
 *  what a refusal about one header goes by when the tab as a whole would be refused for another. */
export function typeClaimedBy(tab, headers) {
  if (Object.hasOwn(FIXED_TYPE_OF_TAB, tab)) return FIXED_TYPE_OF_TAB[tab];
  const [first] = claimsOn(headers);
  if (first !== undefined) return first.type;
  return headers.some((header) => normalizeName(header) === normalizeName(SEASON_HEADER)) ? "kept-by-season" : "plain";
}

/** The type of the tab named `tab` whose header row names `headers`, each without its marks, as
 *  `{ type, roles, claim }`: `roles` says which header is the season column and which the
 *  season-start column (`{ season, seasonStart }`) on a tab that has them, and `claim` is the header
 *  that made the tab its type, or null for a fixed or a plain one. `cellOf(header)` names a header's
 *  cell, for a refusal; without it a refusal names the header.
 *
 *  Throws a SlabRefusal, one sentence, when the columns claim two types, when a days tab's rhythm
 *  column is not two names or is one of two, when one the site reads is
 *  spelled in another letter case or spacing, or when the type's own columns are not all there. Two
 *  claims are said before a spelling is, so a fort is not told to respell a column into a clash. */
export function typeOfTab(tab, headers, cellOf = (header) => `headed \`${header}\``) {
  const written = new Map(headers.map((header) => [normalizeName(header), header]));
  /** The header that is `name`, or undefined. One that is `name` but for its letter case or spacing
   *  would be read as a column of the fort's own, and the page would quietly do without what it says. */
  const exactly = (name) => {
    const found = written.get(normalizeName(name));
    if (found !== undefined && found !== name) {
      throw new SlabRefusal(`Cell ${cellOf(found)} of the \`${tab}\` tab must say \`${name}\` exactly: the site reads that column by its header.`);
    }
    return found;
  };

  const type = typeClaimedBy(tab, headers);
  const claims = Object.hasOwn(FIXED_TYPE_OF_TAB, tab) ? [] : claimsOn(headers);
  const starts = claims.filter((claim) => claim.type === "season-starts");
  if (starts.length > 1) {
    throw new SlabRefusal(`The \`${tab}\` tab has two columns that say when a season starts, in cells ${cellOf(starts[0].header)} and ${cellOf(starts[1].header)}; keep one.`);
  }
  if (claims.length > 1) {
    const [first, second] = claims;
    throw new SlabRefusal(
      `The \`${tab}\` tab has a \`${first.header}\` column, which makes it ${TAB_TYPES[first.type].words}, and a \`${second.header}\` column, which makes it ${TAB_TYPES[second.type].words}. A tab holds one or the other: move one to another tab.`,
    );
  }
  const roles = {};
  let claim = claims[0]?.header ?? null;
  if (type === "season-starts") roles.seasonStart = claim;
  if (type === "kept-by-season") claim = SEASON_HEADER;

  const { required, readWhenPresent, words } = TAB_TYPES[type];
  for (const header of [...required, ...readWhenPresent]) {
    if (exactly(header) !== undefined || !required.includes(header)) continue;
    throw new SlabRefusal(
      claim === null
        ? `The \`${tab}\` tab has no \`${header}\` column. It needs ${columnsNeededBy(type)}; every other column is yours.`
        : `The \`${tab}\` tab has a \`${claim}\` column, which makes it ${words}, and no \`${header}\` column. It needs ${columnsNeededBy(type)}; every other column is yours.`,
    );
  }
  if (required.includes(SEASON_HEADER)) roles.season = SEASON_HEADER;
  if (type === "days") rhythmOf(tab, headers, cellOf);
  return { type, roles, claim };
}
