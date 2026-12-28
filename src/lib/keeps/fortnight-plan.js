// A keep's fortnight, worked out for one moment: the fourteen days with their dates, which one is today,
// the seasons, and the block of the day the clock is in. No DOM here; fortnight-view.js draws what this
// returns.
import { localTodayIsoDate } from "../shared/clock.js";
import { savedRemovalsOf } from "./saved-marks.js";
import { parseIsoDate } from "../shared/fortknight-rules.js";
import { EMOJI_HEADER, SLAB_TABS, STONES } from "../slab/contract.js";
import { emojiOfCell } from "./emoji.js";
import { SEASONS_TAB, SEASON_HEADER, blockIndexAt, blockLengthMinutes, blocksMakeOneDay, fortnightAround, seasonSpans, seasonsOfTabs, timeframeMinutes, yearOfSpans } from "./fortnight-calendar.js";
import { shownValue, writtenValue } from "./shown-value.js";
import { cellOf, headersOfKeep, headersOfRows, rolesOfKeep, starredOfKeep, starredTabsOfKeep, tabsOfKeep, typesOfKeep } from "./read-keep.js";

/** The tabs whose rows are periods of time, and what each calls one: a `Work` row is a block of the
 *  day, and a row of a tab with a `Season` column belongs to that season. */
const BLOCK_TAB = "Work";

function sameName(first, second) {
  return String(first).trim().toLowerCase() === String(second).trim().toLowerCase();
}

/** Everything the fortnight's pages draw from a keep at the moment `now`. */
export function planFortnight(keep, now = new Date()) {
  const tabs = tabsOfKeep(keep);
  const starred = starredOfKeep(keep);
  const headers = headersOfKeep(keep);
  const starredTabs = starredTabsOfKeep(keep);
  /** Whether the fort keeps the whole of a tab off the screen. The site still reads it. */
  const isOffScreen = (tab) => starredTabs.includes(tab);
  /** A cell as a screen may show it: null when its tab is starred, or its column is and the cell is not. */
  const shown = (tab, row, header) => (isOffScreen(tab) ? null : shownValue(cellOf(row, header), (starred[tab] ?? []).includes(header)) ?? null);
  /** A cell as the site reads it: what the fort wrote, without a starred column's closing star. */
  const written = (tab, row, header) => writtenValue(cellOf(row, header), (starred[tab] ?? []).includes(header)) ?? null;

  const days = [...tabs.Operations].sort((first, second) => first["Day Key"] - second["Day Key"]);
  // The weekday the keep reader has already checked, not the cell of day 1: a keep is a file someone was
  // handed, and that cell may hold anything.
  const startWeekday = keep.stones.find((stone) => stone.fortnight !== undefined).fortnight.startWeekday;
  const today = parseIsoDate(localTodayIsoDate(now));
  const seasons = seasonsOfTabs(tabs, startWeekday, starred[SEASONS_TAB] ?? [], isOffScreen(SEASONS_TAB), headers[SEASONS_TAB] ?? []);
  const spans = seasons.dated ? seasonSpans(seasons.seasons, today) : [];
  const fortnight = seasons.dated ? fortnightAround(spans, today) : null;
  const undatedReason = seasons.dated ? (fortnight === null ? "No season of the slab covers today, so the days have no dates." : null) : seasons.reason;

  const rowsOn = (tab, dayKey) => (tabs[tab] ?? []).filter((row) => row["Day Key"] === dayKey);

  const namesNoSeasons = (tabs[SEASONS_TAB] ?? []).length === 0;

  /** The rows `tab` keeps for a season. On the seasons tab that is the season's own row, found by its
   *  place and not its name, because two seasons may share a name. On any other tab it is every row
   *  that names the season. */
  function seasonRows(tab, span) {
    if (tab === SEASONS_TAB) return namesNoSeasons ? [] : [tabs[tab][span.seasonIndex]];
    return (tabs[tab] ?? []).filter((candidate) => written(tab, candidate, SEASON_HEADER) !== null && sameName(written(tab, candidate, SEASON_HEADER), span.name));
  }

  /** A season's name as `tab` lets a screen show it, or null: the tab has no row for the season, or it
   *  keeps that name off the screen. */
  function shownSeasonName(tab, span) {
    const name = seasonRows(tab, span).map((row) => shown(tab, row, SEASON_HEADER)).find((cell) => cell !== null);
    return name === undefined ? null : String(name);
  }

  /** The seasons of one turn of the year from `date`, as periods of a tab that has a `Season` column:
   *  the seasons that tab has a row for and shows the name of, under that name and with its rows. */
  function seasonPeriods(tab, date) {
    return yearOfSpans(spans, date)
      .map((span) => ({ ...span, name: shownSeasonName(tab, span), rows: seasonRows(tab, span) }))
      .filter((span) => span.name !== null);
  }

  /** A season's name for a sentence on the page, or null when the fort keeps it off the screen. The
   *  months that stand in for a fort that names no seasons are nobody's secret. */
  const seasonNameForThePage = (span) => (namesNoSeasons ? span.name : shownSeasonName(SEASONS_TAB, span));

  /** One turn of the year from today for the wheel, the current season first. Empty when any season of
   *  the turn is kept off the screen: a wheel with a slice missing would show the wrong year. */
  function seasonsOfTheYear() {
    if (fortnight === null) return [];
    const turn = yearOfSpans(spans, today);
    if (namesNoSeasons) return turn;
    const shownTurn = seasonPeriods(SEASONS_TAB, today);
    return shownTurn.length === turn.length ? shownTurn : [];
  }

  /** The blocks of the day in the order the clock meets them, from the one it is in, each with its row
   *  and its length. `makeOneDay` says whether they fill the day with nothing left out or shared.
   *  `blocks` is [] when the clock is in none, or a block's timeframe cannot be read. */
  function blocksFromNow() {
    const read = (tabs[BLOCK_TAB] ?? [])
      .filter((row) => shown(BLOCK_TAB, row, "Block") !== null)
      .map((row) => ({ row, minutes: timeframeMinutes(written(BLOCK_TAB, row, "Timeframe")) }));
    if (read.some((block) => block.minutes === null)) return { blocks: [], makeOneDay: false };
    // By the clock, not by the slab's rows: a fort may list its blocks in any order.
    read.sort((first, second) => first.minutes.startMinutes - second.minutes.startMinutes);
    const current = blockIndexAt(read.map((block) => block.minutes), now.getHours() * 60 + now.getMinutes());
    if (current === -1) return { blocks: [], makeOneDay: false };
    return {
      makeOneDay: blocksMakeOneDay(read.map((block) => block.minutes)),
      blocks: [...read.slice(current), ...read.slice(0, current)].map(({ row, minutes }) => ({
        name: String(shown(BLOCK_TAB, row, "Block")),
        timeframe: shown(BLOCK_TAB, row, "Timeframe"),
        lengthMinutes: blockLengthMinutes(minutes),
        row,
      })),
    };
  }

  return {
    tabs, starred, headers, types: typesOfKeep(keep), roles: rolesOfKeep(keep), isOffScreen, shown, days, today, spans, fortnight, undatedReason, rowsOn, seasonPeriods, seasonsOfTheYear, seasonNameForThePage, blocksFromNow,
    /** The rows of a tab that changes saved on the site remove, as the profile's slab has them. */
    savedRemovals: (tab) => savedRemovalsOf(keep, tab),
    /** The emoji a row's fort gave it, as a screen may show it, or null. */
    emojiOf: (tab, row) => (row === undefined ? null : emojiOfCell(shown(tab, row, EMOJI_HEADER))),
    /** The tabs this keep carries that are kept by season: the ones with a `Season` column of their own. */
    seasonTabs: SLAB_TABS.filter((contract) => tabs[contract.tab] !== undefined && !isOffScreen(contract.tab) && headersOfRows(tabs[contract.tab], headers[contract.tab]).includes(SEASON_HEADER)),
    blockTab: SLAB_TABS.find((contract) => contract.tab === BLOCK_TAB),
    stoneOfTab: (tab) => STONES.find((stone) => stone.tabs.includes(tab)),
    /** Who the keep is for, as their `Friends&Family` row names them, or null. */
    person: typeof keep.meta.person === "string" && keep.meta.person.trim() !== "" ? keep.meta.person : null,
    /** The date of one of the fourteen days, or null when the days have no dates. */
    dateOf: (dayKey) => (fortnight === null ? null : fortnight.dates[dayKey - 1]),
    /** Today's day key, or null: the days have no dates, or this is a transition week. */
    todayKey: fortnight?.todayKey ?? null,
  };
}
