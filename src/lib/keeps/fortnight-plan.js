// A keep's fortnight, worked out for one moment: the fourteen days with their dates, which one is today,
// the seasons, and the block of the day the clock is in. No DOM here; fortnight-view.js draws what this
// returns.
import { localTodayIsoDate } from "../shared/clock.js";
import { savedRemovalsOf } from "./saved-marks.js";
import { parseIsoDate } from "../shared/fortknight-rules.js";
import { EMOJI_HEADER, SLAB_TABS, STONES } from "../slab/contract.js";
import { emojiOfCell } from "./emoji.js";
import { rhythmIn, tabOfType } from "../slab/tab-types.js";
import { blockIndexAt, blockLengthMinutes, blocksMakeOneDay, fortnightAround, seasonSpans, seasonsOfTab, timeframeMinutes, yearOfSpans } from "./fortnight-calendar.js";
import { shownValue, writtenValue } from "./shown-value.js";
import { cellOf, headersOfKeep, rolesOfKeep, starredOfKeep, starredTabsOfKeep, tabsOfKeep, typesOfKeep } from "./read-keep.js";
import { guestsOwnRow } from "./guests-own-row.js";

/** The code of the person `keep` is for, or null. A guest gives the row of the Guest's keep a code
 *  of their own, so that keep's person is whoever its own row says now. */
function personOf(keep) {
  const written = keep.meta.type === "Guest" ? guestsOwnRow(keep)?.cells.Code ?? keep.meta.person : keep.meta.person;
  const code = written === null || written === undefined ? "" : String(written).trim();
  return code === "" ? null : code;
}

/** The types of tab whose rows belong to a season: the tab that says when each season starts, and
 *  any tab kept by season. A `Season` column on a tab of another type is the fort's own. */
const TYPES_KEPT_BY_SEASON = Object.freeze(["season-starts", "kept-by-season"]);

function sameName(first, second) {
  return String(first).trim().toLowerCase() === String(second).trim().toLowerCase();
}

/** Everything the fortnight's pages draw from a keep at the moment `now`. */
export function planFortnight(keep, now = new Date()) {
  const tabs = tabsOfKeep(keep);
  const starred = starredOfKeep(keep);
  const headers = headersOfKeep(keep);
  const starredTabs = starredTabsOfKeep(keep);
  const types = typesOfKeep(keep);
  const roles = rolesOfKeep(keep);
  // Which tab holds what is the fort's own choice, so each is found by its type. A keep that reads
  // has its days on one tab; the others may be on none.
  const daysTab = tabOfType(types, "days");
  const seasonStartsTab = tabOfType(types, "season-starts");
  const blockTab = tabOfType(types, "blocks");
  /** The header under which `tab` names a season, or null when it is not kept by season. */
  const seasonHeaderOf = (tab) => (TYPES_KEPT_BY_SEASON.includes(types[tab]) ? roles[tab]?.season ?? null : null);
  /** Whether the fort keeps the whole of a tab off the screen. The site still reads it. */
  const isOffScreen = (tab) => starredTabs.includes(tab);
  /** A cell as a screen may show it: null when its tab is starred, or its column is and the cell is not. */
  const shown = (tab, row, header) => (isOffScreen(tab) ? null : shownValue(cellOf(row, header), (starred[tab] ?? []).includes(header)) ?? null);
  /** A cell as the site reads it: what the fort wrote, without a starred column's closing star. */
  const written = (tab, row, header) => writtenValue(cellOf(row, header), (starred[tab] ?? []).includes(header)) ?? null;

  /** What kind of day `day` is, in the words its card says, or null. A fort's rhythm column gives
   *  the days two names in turn, and the day type says the rest; where a day has no day type on the
   *  screen its weekday stands in, so a meal day is `MEAL Prep` or `MEAL Monday`. A rhythm column
   *  kept off the screen is as good as none: the day type stands alone, as it does with no rhythm. */
  const rhythm = rhythmIn(headers[daysTab] ?? []);
  function dayKindOf(day) {
    const said = (header) => {
      const cell = shown(daysTab, day, header);
      return cell === null || String(cell).trim() === "" ? null : String(cell);
    };
    const turn = rhythm === null ? null : said(rhythm.header);
    const dayType = said("Day Type");
    if (turn === null) return dayType;
    return [turn, dayType ?? said("Weekday")].filter((part) => part !== null).join(" ");
  }

  const days = [...tabs[daysTab]].sort((first, second) => first["Day Key"] - second["Day Key"]);
  // The weekday the keep reader has already checked, not the cell of day 1: a keep is a file someone was
  // handed, and that cell may hold anything.
  const startWeekday = keep.stones.find((stone) => stone.fortnight !== undefined).fortnight.startWeekday;
  const today = parseIsoDate(localTodayIsoDate(now));
  const seasons = seasonStartsTab === null
    ? seasonsOfTab(undefined, undefined, startWeekday)
    : seasonsOfTab(tabs[seasonStartsTab], roles[seasonStartsTab], startWeekday, starred[seasonStartsTab] ?? [], isOffScreen(seasonStartsTab));
  const spans = seasons.dated ? seasonSpans(seasons.seasons, today) : [];
  const fortnight = seasons.dated ? fortnightAround(spans, today) : null;
  const undatedReason = seasons.dated ? (fortnight === null ? "No season of the slab covers today, so the days have no dates." : null) : seasons.reason;

  const rowsOn = (tab, dayKey) => (tabs[tab] ?? []).filter((row) => row["Day Key"] === dayKey);

  /** The rows `tab` keeps for a season. On the season-start tab that is the season's own row, found
   *  by its place and not its name, because two seasons may share a name. On any other tab kept by
   *  season it is every row that names the season. */
  function seasonRows(tab, span) {
    if (tab === seasonStartsTab) return [tabs[tab][span.seasonIndex]];
    const header = seasonHeaderOf(tab);
    if (header === null) return [];
    return (tabs[tab] ?? []).filter((candidate) => written(tab, candidate, header) !== null && sameName(written(tab, candidate, header), span.name));
  }

  /** A season's name as `tab` lets a screen show it, or null: the tab has no row for the season, or it
   *  keeps that name off the screen. */
  function shownSeasonName(tab, span) {
    const name = seasonRows(tab, span).map((row) => shown(tab, row, seasonHeaderOf(tab))).find((cell) => cell !== null);
    return name === undefined ? null : String(name);
  }

  /** The seasons of one turn of the year from `date`, as periods of a tab kept by season:
   *  the seasons that tab has a row for and shows the name of, under that name and with its rows. */
  function seasonPeriods(tab, date) {
    return yearOfSpans(spans, date)
      .map((span) => ({ ...span, name: shownSeasonName(tab, span), rows: seasonRows(tab, span) }))
      .filter((span) => span.name !== null);
  }

  /** A season's name for a sentence on the page, or null when the fort keeps it off the screen. */
  const seasonNameForThePage = (span) => shownSeasonName(seasonStartsTab, span);

  /** One turn of the year from today for the wheel, the current season first. Empty when any season of
   *  the turn is kept off the screen: a wheel with a slice missing would show the wrong year. */
  function seasonsOfTheYear() {
    if (fortnight === null) return [];
    const turn = yearOfSpans(spans, today);
    const shownTurn = seasonPeriods(seasonStartsTab, today);
    return shownTurn.length === turn.length ? shownTurn : [];
  }

  /** The blocks of the day in the order the clock meets them, from the one it is in, each with its row
   *  and its length. `makeOneDay` says whether they fill the day with nothing left out or shared.
   *  `blocks` is [] when the fort has no blocks tab, the clock is in none of its blocks, or a
   *  block's timeframe cannot be read. */
  function blocksFromNow() {
    if (blockTab === null) return { blocks: [], makeOneDay: false };
    const read = (tabs[blockTab] ?? [])
      .filter((row) => shown(blockTab, row, "Block") !== null)
      .map((row) => ({ row, minutes: timeframeMinutes(written(blockTab, row, "Timeframe")) }));
    if (read.some((block) => block.minutes === null)) return { blocks: [], makeOneDay: false };
    // By the clock, not by the slab's rows: a fort may list its blocks in any order.
    read.sort((first, second) => first.minutes.startMinutes - second.minutes.startMinutes);
    const current = blockIndexAt(read.map((block) => block.minutes), now.getHours() * 60 + now.getMinutes());
    if (current === -1) return { blocks: [], makeOneDay: false };
    return {
      makeOneDay: blocksMakeOneDay(read.map((block) => block.minutes)),
      blocks: [...read.slice(current), ...read.slice(0, current)].map(({ row, minutes }) => ({
        name: String(shown(blockTab, row, "Block")),
        timeframe: shown(blockTab, row, "Timeframe"),
        lengthMinutes: blockLengthMinutes(minutes),
        row,
      })),
    };
  }

  return {
    tabs, starred, headers, types, roles, isOffScreen, shown, dayKindOf, days, today, spans, fortnight, undatedReason, rowsOn, seasonPeriods, seasonsOfTheYear, seasonNameForThePage, blocksFromNow,
    /** The rows of a tab that changes saved on the site remove, as the profile's slab has them. */
    savedRemovals: (tab) => savedRemovalsOf(keep, tab),
    /** The emoji a row's fort gave it, as a screen may show it, or null. */
    emojiOf: (tab, row) => (row === undefined ? null : emojiOfCell(shown(tab, row, EMOJI_HEADER))),
    /** The tab that holds the fourteen days, and the one that says when each season starts or null,
     *  each by its name. */
    daysTab,
    seasonStartsTab,
    /** The header under which `tab` names a season, or null when it is not kept by season. */
    seasonHeaderOf,
    /** The tabs this keep carries and shows that are kept by season, each as the contract names it
     *  (`{ tab, category }`), in the slab's order. */
    seasonTabs: SLAB_TABS.filter((contract) => seasonHeaderOf(contract.tab) !== null && tabs[contract.tab] !== undefined && !isOffScreen(contract.tab)),
    /** The tab that holds the blocks of the day, as the contract names it, or null: a fort need not have one. */
    blockTab: SLAB_TABS.find((contract) => contract.tab === blockTab) ?? null,
    stoneOfTab: (tab) => STONES.find((stone) => stone.tabs.includes(tab)),
    /** Whether the keep is the one every guest of the fort is handed, whose row is nobody's own. */
    isTheGuests: keep.meta.type === "Guest",
    /** Who the keep is for, as their row of the people tab names them, or null. */
    person: personOf(keep),
    /** The date of one of the fourteen days, or null when the days have no dates. */
    dateOf: (dayKey) => (fortnight === null ? null : fortnight.dates[dayKey - 1]),
    /** Today's day key, or null: the days have no dates, or this is a transition week. */
    todayKey: fortnight?.todayKey ?? null,
  };
}
