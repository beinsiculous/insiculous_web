// A keep's fortnight, worked out for one moment: the fourteen days with their dates, which one is today,
// the seasons, and the block of the day the clock is in. No DOM here; fortnight-view.js draws what this
// returns.
import { localTodayIsoDate } from "../shared/clock.js";
import { parseIsoDate } from "../shared/fortknight-rules.js";
import { DEFAULT_START_WEEKDAY, SLAB_TABS, STONES } from "../slab/contract.js";
import { SEASONS_TAB, SEASON_HEADER, blockIndexAt, fortnightAround, seasonSpans, seasonsOfTabs, timeframeMinutes, yearOfSpans } from "./fortnight-calendar.js";
import { shownValue, writtenValue } from "./shown-value.js";
import { starredOfKeep, tabsOfKeep } from "./read-keep.js";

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
  /** A cell as a screen may show it: null when its column is starred and the cell is not. */
  const shown = (tab, row, header) => shownValue(row[header], (starred[tab] ?? []).includes(header)) ?? null;
  /** A cell as the site reads it: what the fort wrote, without a starred column's closing star. */
  const written = (tab, row, header) => writtenValue(row[header], (starred[tab] ?? []).includes(header)) ?? null;

  const days = [...tabs.Operations].sort((first, second) => first["Day Key"] - second["Day Key"]);
  // The weekday the keep reader has already checked, not the cell of day 1: a keep is a file someone was
  // handed, and that cell may hold anything.
  const startWeekday = keep.stones.find((stone) => stone.meta.stone === "fix-knit")?.fortnight?.startWeekday ?? DEFAULT_START_WEEKDAY;
  const today = parseIsoDate(localTodayIsoDate(now));
  const seasons = seasonsOfTabs(tabs, startWeekday, starred[SEASONS_TAB] ?? []);
  const spans = seasons.dated ? seasonSpans(seasons.seasons, today) : [];
  const fortnight = seasons.dated ? fortnightAround(spans, today) : null;
  const undatedReason = seasons.dated ? (fortnight === null ? "No season of the slab covers today, so the days have no dates." : null) : seasons.reason;

  const rowsOn = (tab, dayKey) => (tabs[tab] ?? []).filter((row) => row["Day Key"] === dayKey);

  /** A season's name as `tab` lets a screen show it, or null: the tab has no row for the season, or it
   *  keeps that name off the screen. */
  function shownSeasonName(tab, span) {
    const row = (tabs[tab] ?? []).find((candidate) => written(tab, candidate, SEASON_HEADER) !== null && sameName(written(tab, candidate, SEASON_HEADER), span.name));
    const name = row === undefined ? null : shown(tab, row, SEASON_HEADER);
    return name === null ? null : String(name);
  }

  /** The seasons of one turn of the year from `date`, as periods of a tab that has a `Season` column:
   *  the seasons that tab has a row for and shows the name of, under that name. */
  function seasonPeriods(tab, date) {
    return yearOfSpans(spans, date)
      .map((span) => ({ ...span, name: shownSeasonName(tab, span) }))
      .filter((span) => span.name !== null);
  }

  const namesNoSeasons = (tabs[SEASONS_TAB] ?? []).length === 0;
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

  /** The blocks of the day in order from the one the clock is in, or [] when the clock is in none. */
  function blocksFromNow() {
    const rows = (tabs[BLOCK_TAB] ?? []).filter((row) => shown(BLOCK_TAB, row, "Block") !== null);
    const current = blockIndexAt(rows.map((row) => timeframeMinutes(written(BLOCK_TAB, row, "Timeframe"))), now.getHours() * 60 + now.getMinutes());
    if (current === -1) return [];
    return [...rows.slice(current), ...rows.slice(0, current)].map((row) => ({ name: String(shown(BLOCK_TAB, row, "Block")), timeframe: shown(BLOCK_TAB, row, "Timeframe") }));
  }

  return {
    tabs, starred, shown, days, today, spans, fortnight, undatedReason, rowsOn, seasonPeriods, seasonsOfTheYear, seasonNameForThePage, blocksFromNow,
    seasonTabs: SLAB_TABS.filter((contract) => contract.headers.includes(SEASON_HEADER) && tabs[contract.tab] !== undefined),
    blockTab: SLAB_TABS.find((contract) => contract.tab === BLOCK_TAB),
    stoneOfTab: (tab) => STONES.find((stone) => stone.tabs.includes(tab)),
    /** The date of one of the fourteen days, or null when the days have no dates. */
    dateOf: (dayKey) => (fortnight === null ? null : fortnight.dates[dayKey - 1]),
    /** Today's day key, or null: the days have no dates, or this is a transition week. */
    todayKey: fortnight?.todayKey ?? null,
  };
}
