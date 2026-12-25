// The fortnight on a calendar: which season a date falls in, which of the fourteen days it is, and which
// block of the day a clock time falls in. Pure functions, no DOM.
//
// A fort's seasons are the rows of its `Spirituality&Development` tab, and each one says when it starts
// in words, under the header "Season Start On The Sunday...". A season restarts the fortnight on day 1,
// so a date's day is counted from the start of its season. A season with an odd number of weeks spends
// its last week as a transition week that belongs to no fortnight.
//
// The words are read against a short list of phrases, below. A phrase that is not on it is never
// guessed at: the calendar comes back undated with a sentence naming the phrase, and the pages show
// Day 1 to Day 14 with no dates, because a wrong date is worse than none.
//
// A fort may star the season columns to keep them off the screen (shown-value.js). The site still reads
// them, without a cell's closing star, and a sentence made here for the page names a season or quotes
// its words only when the fort lets a screen show them.
//
// The header says Sunday. A fort whose fortnight starts on another weekday has its seasons start on
// that weekday instead, which is the recommendation of open question 13 in the working set's
// docs/fort-knight.md and not yet a ruling.
import { parseClockTime, timeStringToMinutes, MINUTES_PER_DAY } from "../shared/clock.js";
import { startDateForRule } from "../shared/fortknight-rules.js";
import { DAYS_IN_A_FORTNIGHT } from "../slab/contract.js";
import { shownValue, writtenValue } from "./shown-value.js";

export const SEASONS_TAB = "Spirituality&Development";
export const SEASON_HEADER = "Season";
export const SEASON_START_HEADER = "Season Start On The Sunday...";

const MILLISECONDS_PER_DAY = 86400000;
const DAYS_IN_A_WEEK = 7;
/** The last day a season can start on in each month, every year: February's 29th comes one year in four. */
const DAYS_IN_EVERY_YEARS_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** The days a season's start can be counted from by name. Daylight saving follows the United States'
 *  rule: it starts on the second Sunday of March and ends on the first Sunday of November. */
const NAMED_DAYS = {
  "daylight savings starts": { kind: "nth-weekday", month: 3, weekday: "sunday", occurrence: 2 },
  "daylight savings ends": { kind: "nth-weekday", month: 11, weekday: "sunday", occurrence: 1 },
  easter: { kind: "easter" },
  "new years day": { kind: "fixed-date", month: 1, day: 1 },
  "memorial day": { kind: "nth-weekday", month: 5, weekday: "monday", occurrence: -1 },
  "independence day": { kind: "fixed-date", month: 7, day: 4 },
  "labor day": { kind: "nth-weekday", month: 9, weekday: "monday", occurrence: 1 },
  halloween: { kind: "fixed-date", month: 10, day: 31 },
  thanksgiving: { kind: "nth-weekday", month: 11, weekday: "thursday", occurrence: 4 },
  christmas: { kind: "fixed-date", month: 12, day: 25 },
};

function addDays(date, days) {
  return new Date(date.getTime() + days * MILLISECONDS_PER_DAY);
}

function daysBetween(earlier, later) {
  return Math.round((later - earlier) / MILLISECONDS_PER_DAY);
}

/** A phrase as it is compared: lower case, one space between words, no apostrophes or closing full stop. */
function normalizePhrase(phrase) {
  return String(phrase).toLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ").trim().replace(/\s*\.+$/, "");
}

/** A named day under the one spelling the list has for it. */
function namedDaySpelling(words) {
  return words
    .replace(/^daylight saving(s)?( time)? (starts|begins)$/, "daylight savings starts")
    .replace(/^daylight saving(s)?( time)? ends$/, "daylight savings ends");
}

/** The day a phrase counts from: a named day, or a day of a month written "December 1", "1 December" or
 *  "the first of December". Null when it is neither. */
function baseDayOfPhrase(words) {
  const named = namedDaySpelling(words);
  // hasOwn: "constructor" is a word a cell can hold, and it is not a named day.
  if (Object.hasOwn(NAMED_DAYS, named)) return NAMED_DAYS[named];
  const monthThenDay = /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?$/.exec(words);
  const dayThenMonth = /^(?:the )?(\d{1,2}|first)(?:st|nd|rd|th)?(?: of)? ([a-z]+)$/.exec(words);
  const monthName = monthThenDay ? monthThenDay[1] : dayThenMonth ? dayThenMonth[2] : null;
  const dayText = monthThenDay ? monthThenDay[2] : dayThenMonth ? dayThenMonth[1] : null;
  const month = MONTH_NAMES.indexOf(monthName) + 1;
  const day = dayText === "first" ? 1 : Number(dayText);
  // A day its month does not have every year would start no season in the years without it, and the
  // season before would quietly run on in its place.
  if (month === 0 || day < 1 || day > DAYS_IN_EVERY_YEARS_MONTH[month - 1]) return null;
  return { kind: "fixed-date", month, day };
}

/** How a season's start is written, as a rule for fortknight-rules.js: the fort's start weekday strictly
 *  before a day ("Before Labor Day"), strictly after one ("After Christmas"), or on or after one
 *  ("Easter", "On or after December 1"). Null when the words are not understood. */
export function seasonStartRule(phrase, startWeekday) {
  const match = /^(on or after |on or before |before |after )?(.+)$/.exec(normalizePhrase(phrase));
  if (!match) return null;
  const baseDay = baseDayOfPhrase(match[2]);
  if (!baseDay) return null;
  const weekday = startWeekday.toLowerCase();
  const direction = (match[1] ?? "on or after ").trim();
  if (direction === "before") return { ...baseDay, offsetDays: -1, snap: { weekday, direction: "on-or-before" } };
  if (direction === "after") return { ...baseDay, offsetDays: 1, snap: { weekday, direction: "on-or-after" } };
  return { ...baseDay, offsetDays: 0, snap: { weekday, direction: direction === "on or before" ? "on-or-before" : "on-or-after" } };
}

/** The twelve seasons of a fort that names none: one for each month, starting on the fort's start weekday
 *  on or after the 1st. */
function defaultSeasons(startWeekday) {
  return MONTH_NAMES.map((monthName, index) => ({
    name: monthName[0].toUpperCase() + monthName.slice(1),
    rule: { kind: "fixed-date", month: index + 1, day: 1, offsetDays: 0, snap: { weekday: startWeekday.toLowerCase(), direction: "on-or-after" } },
  }));
}

/** A keep's seasons, from the tabs it carries: `{ dated: true, seasons: [{ name, rule }] }`, or
 *  `{ dated: false, reason }` with a sentence for the page when the dates cannot be worked out.
 *  `starredHeaders` lists the headers of the seasons tab the fort starred, and `tabIsStarred` says the
 *  fort starred the tab itself: the reason then quotes nothing of it. `listedHeaders` is the tab's
 *  headers as the keep lists them, which is how an empty tab says what its columns are. */
export function seasonsOfTabs(tabs, startWeekday, starredHeaders = [], tabIsStarred = false, listedHeaders = []) {
  const rows = tabs[SEASONS_TAB];
  const isStarred = (header) => starredHeaders.includes(header);
  if (rows === undefined) return { dated: false, reason: "This keep does not carry the fort’s seasons, so its days have no dates." };
  // Neither column is required of a slab. A fort that keeps its seasons without them has no dates,
  // whether or not it has filled a row in yet: only a tab with no columns at all gets the months.
  const hasColumns = rows.length > 0 || listedHeaders.length > 0;
  const missing = [SEASON_HEADER, SEASON_START_HEADER].filter((header) => !listedHeaders.includes(header) && rows.every((row) => !Object.hasOwn(row, header)));
  if (hasColumns && missing.length > 0) {
    return { dated: false, reason: `The slab’s ${SEASONS_TAB} tab has no ${missing.map((header) => `“${header}”`).join(" or ")} column, so the days have no dates.` };
  }
  if (rows.length === 0) return { dated: true, seasons: defaultSeasons(startWeekday) };
  const seasons = [];
  for (const row of rows) {
    const name = writtenValue(row[SEASON_HEADER], isStarred(SEASON_HEADER));
    const written = writtenValue(row[SEASON_START_HEADER], isStarred(SEASON_START_HEADER));
    if (name === null || name === undefined || written === null || written === undefined) {
      return { dated: false, reason: "A season in the slab has no name or no start, so the days have no dates." };
    }
    const rule = seasonStartRule(written, startWeekday);
    if (rule === null) {
      const shownName = tabIsStarred ? null : shownValue(row[SEASON_HEADER], isStarred(SEASON_HEADER)) ?? null;
      const shownWords = tabIsStarred ? null : shownValue(row[SEASON_START_HEADER], isStarred(SEASON_START_HEADER)) ?? null;
      const season = shownName === null ? "a season" : `the season ${shownName}`;
      const words = shownWords === null ? "the words the slab gives for it" : `“${shownWords}”`;
      return { dated: false, reason: `The site cannot work out when ${season} starts from ${words}, so the days have no dates.` };
    }
    seasons.push({ name: String(name), rule });
  }
  return { dated: true, seasons };
}

/** Every season's run around `date`, oldest first: `{ name, seasonIndex, startDate, endDate }`, where
 *  seasonIndex is the season's place in `seasons` and endDate is the day the next season starts. Covers
 *  the year before and the two after, so a year's worth of seasons can be read forward from any date.
 *  Empty when a season has no start in one of those years: its neighbour's dates would be wrong. */
export function seasonSpans(seasons, date) {
  const year = date.getUTCFullYear();
  const starts = [];
  for (const startYear of [year - 1, year, year + 1, year + 2]) {
    for (const [seasonIndex, season] of seasons.entries()) {
      const startDate = startDateForRule(season.rule, startYear);
      if (startDate === null) return [];
      starts.push({ name: season.name, seasonIndex, startDate });
    }
  }
  starts.sort((first, second) => first.startDate - second.startDate);
  const spans = [];
  for (let index = 0; index < starts.length - 1; index += 1) {
    const endDate = starts[index + 1].startDate;
    // Two seasons starting on one day leave the earlier-listed one no days at all.
    if (endDate > starts[index].startDate) spans.push({ ...starts[index], endDate });
  }
  return spans;
}

/** The span `date` falls in, or null when no season has started by then. */
export function spanOn(spans, date) {
  return spans.find((span) => span.startDate <= date && date < span.endDate) ?? null;
}

/** The spans that make one turn of the year, starting with the one `date` falls in and ending before
 *  any season comes round a second time. Seasons are told apart by their rows, not their names: two
 *  rows may share a name, and a season squeezed out of one year by another starting the same day must
 *  not let the turn run on into the next. */
export function yearOfSpans(spans, date) {
  const first = spans.findIndex((span) => span.startDate <= date && date < span.endDate);
  if (first === -1) return [];
  const turn = [];
  for (let index = first; index < spans.length && !turn.some((span) => span.seasonIndex === spans[index].seasonIndex); index += 1) turn.push(spans[index]);
  return turn;
}

/** Which of the fourteen days `date` is within its season's span, or null in a transition week. */
export function dayKeyOn(span, date) {
  const daysIntoSeason = daysBetween(span.startDate, date);
  const weeksInSeason = daysBetween(span.startDate, span.endDate) / DAYS_IN_A_WEEK;
  const isTransitionWeek = weeksInSeason % 2 === 1 && daysIntoSeason >= (weeksInSeason - 1) * DAYS_IN_A_WEEK;
  return isTransitionWeek ? null : (daysIntoSeason % DAYS_IN_A_FORTNIGHT) + 1;
}

/** The fortnight a page shows for `today`: the dates of days 1 to 14, today's day key, and the season.
 *  In a transition week no day is today's, and the fortnight shown is the next season's first. Null
 *  when no season covers today. */
export function fortnightAround(spans, today) {
  const span = spanOn(spans, today);
  if (span === null) return null;
  const todayKey = dayKeyOn(span, today);
  const shownSpan = todayKey === null ? spanOn(spans, span.endDate) : span;
  if (shownSpan === null) return null;
  const firstDate = todayKey === null ? shownSpan.startDate : addDays(today, 1 - todayKey);
  return {
    season: shownSpan,
    todayKey,
    transitionFrom: todayKey === null ? span : null,
    dates: Array.from({ length: DAYS_IN_A_FORTNIGHT }, (unused, index) => addDays(firstDate, index)),
  };
}

/** A `Work` row's span of clock time, "8:00 PM - 5:00 AM", in minutes after midnight. Null when the
 *  cell is not two clock times. */
export function timeframeMinutes(timeframe) {
  const match = /^(.+?)\s*(?:-|–|—|\bto\b)\s*(.+)$/.exec(String(timeframe ?? ""));
  const start = match ? parseClockTime(match[1]) : null;
  const end = match ? parseClockTime(match[2]) : null;
  if (start === null || end === null) return null;
  return { startMinutes: timeStringToMinutes(start), endMinutes: timeStringToMinutes(end) };
}

/** How long a block runs, in minutes: a block may run past midnight, and one that ends where it starts
 *  is the whole day. */
export function blockLengthMinutes({ startMinutes, endMinutes }) {
  return (endMinutes - startMinutes + MINUTES_PER_DAY) % MINUTES_PER_DAY || MINUTES_PER_DAY;
}

/** Whether blocks, in the order of their starts, make up one whole day: each ends where the next
 *  starts, round to the first, with no part of the day left out or shared. */
export function blocksMakeOneDay(blocks) {
  const isUnbroken = blocks.every((block, index) => block.endMinutes === blocks[(index + 1) % blocks.length].startMinutes);
  return isUnbroken && blocks.reduce((minutes, block) => minutes + blockLengthMinutes(block), 0) === MINUTES_PER_DAY;
}

/** The index of the block that holds a clock time, among blocks given as timeframeMinutes results. A
 *  block may run past midnight. -1 when no block holds it, or when any block is unread. */
export function blockIndexAt(blocks, minutesAfterMidnight) {
  if (blocks.some((block) => block === null)) return -1;
  return blocks.findIndex((block) => (minutesAfterMidnight - block.startMinutes + MINUTES_PER_DAY) % MINUTES_PER_DAY < blockLengthMinutes(block));
}
