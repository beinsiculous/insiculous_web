// A keep's fortnight, worked out for one moment: the fourteen days with their dates, which one is today,
// the seasons, and the block of the day the clock is in. No DOM here; fortnight-view.js draws what this
// returns.
import { KIND_OF_TAB, checkedIndexes, emptyMoss, isStale, listOf, outsideTheseDays as datedOutside, rowMark } from "../moss/moss.js";
import { localTodayIsoDate } from "../shared/clock.js";
import { savedRemovalsOf } from "./saved-marks.js";
import { formatIsoDate, parseIsoDate } from "../shared/fortknight-rules.js";
import { EMOJI_HEADER, SLAB_TABS, STONES } from "../slab/contract.js";
import { emojiOfCell } from "./emoji.js";
import { rhythmIn, tabOfType } from "../slab/tab-types.js";
import { blockIndexAt, blockLengthMinutes, blocksMakeOneDay, fortnightAround, seasonSpans, seasonsOfTab, timeframeMinutes, yearOfSpans } from "./fortnight-calendar.js";
import { shownValue, writtenValue } from "./shown-value.js";
import { cellOf, headersOfKeep, headersOfRows, rolesOfKeep, starredOfKeep, starredTabsOfKeep, tabsOfKeep, typesOfKeep } from "./read-keep.js";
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

/** The columns of `Tasks` that are not part of a task's line, or have a place of their own in it. */
const TASK_COLUMNS_PLACED = Object.freeze(["Day Key", "Subject", "Description", "Category"]);

function sameName(first, second) {
  return String(first).trim().toLowerCase() === String(second).trim().toLowerCase();
}

/** Everything the fortnight's pages draw from a keep at the moment `now`, with what `moss`, the
 *  profile's own, says is checked off and the temporary tasks and events it holds. */
export function planFortnight(keep, now = new Date(), moss = emptyMoss()) {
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
  const todayText = localTodayIsoDate(now);
  const today = parseIsoDate(todayText);
  const seasons = seasonStartsTab === null
    ? seasonsOfTab(undefined, undefined, startWeekday)
    : seasonsOfTab(tabs[seasonStartsTab], roles[seasonStartsTab], startWeekday, starred[seasonStartsTab] ?? [], isOffScreen(seasonStartsTab));
  const spans = seasons.dated ? seasonSpans(seasons.seasons, today) : [];
  const fortnight = seasons.dated ? fortnightAround(spans, today) : null;
  const undatedReason = seasons.dated ? (fortnight === null ? "No season of the slab covers today, so the days have no dates." : null) : seasons.reason;

  const rowsOn = (tab, dayKey) => (tabs[tab] ?? []).filter((row) => row["Day Key"] === dayKey);

  const isFilled = (value) => value !== null && String(value).trim() !== "";
  /** `[header, value]` for each cell of a row that a screen shows something of. */
  const shownCells = (tab, row) => headersOfRows([row], headers[tab]).map((header) => [header, shown(tab, row, header)]).filter(([, value]) => isFilled(value));

  /** What a task's line says, in its parts: the description, the category, then each column of the
   *  fort's own under its header. A row may be all columns of the fort's own: another person's task, of
   *  which this keep was given only those. One that shows only its subject says that, and one that
   *  shows none of these is no line. */
  function taskLine(row) {
    const cells = new Map(shownCells("Tasks", row));
    const own = [...cells].filter(([header]) => !TASK_COLUMNS_PLACED.includes(header)).map(([header, value]) => `${header}: ${value}`);
    const said = [cells.get("Description"), cells.get("Category"), ...own].filter((part) => part !== undefined).map(String);
    return said.length === 0 && cells.has("Subject") ? [String(cells.get("Subject"))] : said;
  }

  const rowNumbersOf = (tab) => keep.stones.find((stone) => Object.hasOwn(stone.tabs, tab))?.rowNumbers?.[tab];
  const marked = new Map();
  /** Every row of a tab in the tab's own order as `{ row, mark, rowNumber }`, what a check holds on
   *  to it by (moss.js). */
  function markedRows(tab) {
    if (!marked.has(tab)) {
      const rowNumbers = rowNumbersOf(tab);
      marked.set(tab, (tabs[tab] ?? []).map((row, index) => ({ row, mark: rowMark(tab, shownCells(tab, row)), rowNumber: rowNumbers?.[index] ?? null })));
    }
    return marked.get(tab);
  }

  /** The date of each of `days` as the text a moss compares, in their order, or null for a day of a keep
   *  changed by hand that no date falls on. Empty when the days have no dates. */
  const shownDates = fortnight === null ? [] : days.map((day) => fortnight.dates[day["Day Key"] - 1]).map((date) => (date === undefined ? null : formatIsoDate(date)));
  const temporaryEntry = (tab, item) => ({ kind: "temporary", tab, item, isChecked: item.done });
  /** The temporary ones of a tab dated on none of the days showing, as entries of a list. */
  const outsideTheseDays = (tab) => (isOffScreen(tab) ? [] : datedOutside(moss, KIND_OF_TAB[tab], shownDates).map((item) => temporaryEntry(tab, item)));

  /** Every temporary one of a tab the fort keeps off the screen, by date: no list of that tab is drawn,
   *  so they are listed on the Hidden options page. Empty for a tab that is on the screen. */
  const temporaryOffScreen = (tab) => (isOffScreen(tab) ? datedOutside(moss, KIND_OF_TAB[tab], []).map((item) => temporaryEntry(tab, item)) : []);

  /** What each of the slab's tasks on the day of `date` says, as far as a screen shows it, for the rule
   *  that a day holds a task once (withTemporary). Empty for a date that is none of the days showing. */
  function slabTasksOn(date) {
    const day = days[shownDates.indexOf(date)];
    if (day === undefined) return [];
    return (tabs.Tasks ?? []).filter((row) => cellOf(row, "Day Key") === day["Day Key"])
      .map((row) => ({ description: shown("Tasks", row, "Description"), subject: shown("Tasks", row, "Subject") }))
      .filter((task) => task.description !== null);
  }

  const listed = new Map();
  /** What the pages list of `Tasks` or `Events`, over all the days: the slab's rows, `{ kind: "row", tab,
   *  row, index, isChecked }`, `index` the row's place in markedRows, then the temporary ones dated on
   *  one of the days, `{ kind: "temporary", tab, item, isChecked }`. Every count and every list is made
   *  from this, so it leaves out what is not drawn: a tab off the screen, and a task with no line. */
  function listOfAll(tab) {
    if (!listed.has(tab)) {
      const checked = new Set(checkedIndexes(moss, tab, markedRows(tab)));
      const entries = markedRows(tab).map(({ row }, index) => ({ kind: "row", tab, row, index, isChecked: checked.has(index) }));
      const temporary = shownDates.flatMap((date) => listOf(moss, KIND_OF_TAB[tab], date)).map((item) => temporaryEntry(tab, item));
      listed.set(tab, isOffScreen(tab) ? [] : [...entries.filter(({ row }) => tab !== "Tasks" || taskLine(row).length > 0), ...temporary]);
    }
    return listed.get(tab);
  }
  const dayKeyOf = (entry) => (entry.kind === "temporary" ? days[shownDates.indexOf(entry.item.date)]["Day Key"] : cellOf(entry.row, "Day Key"));
  const listOn = (tab, dayKey) => listOfAll(tab).filter((entry) => dayKeyOf(entry) === dayKey);
  /** What a tab lists by day, `[{ dayKey, entries }]`, without the days that have nothing. A keep
   *  changed by hand may have a row on no day of its own; those come last, under a null day. */
  function listByDay(tab) {
    const dayKeys = days.map((day) => day["Day Key"]);
    return [
      ...dayKeys.map((dayKey) => ({ dayKey, entries: listOn(tab, dayKey) })),
      { dayKey: null, entries: listOfAll(tab).filter((entry) => !dayKeys.includes(dayKeyOf(entry))) },
    ].filter(({ entries }) => entries.length > 0);
  }
  /** How many a day has left to check off, and how many there are. */
  function leftOn(tab, dayKey) {
    const entries = listOn(tab, dayKey);
    return { left: entries.filter((entry) => !entry.isChecked).length, all: entries.length };
  }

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
    shownCells, taskLine, markedRows, listOn, listOfAll, listByDay, leftOn, outsideTheseDays, temporaryOffScreen, slabTasksOn,
    /** The first and last of the fourteen dates, null when the days have none, and today, as the
     *  YYYY-MM-DD text a moss compares. A date of the fortnight is midnight in UTC, so it is read in
     *  UTC; today is the visitor's own. */
    currentStart: fortnight === null ? null : formatIsoDate(fortnight.dates[0]),
    lastDate: fortnight === null ? null : formatIsoDate(fortnight.dates.at(-1)),
    todayText,
    /** The first day of the fortnight the moss is from, or null when it is not known, and whether it still
     *  holds something of a fortnight before the one showing. */
    mossFortnight: moss.fortnightStart,
    mossIsStale: isStale(moss, fortnight === null ? null : formatIsoDate(fortnight.dates[0])),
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
