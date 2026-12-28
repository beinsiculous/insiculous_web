// The fortnight on a calendar: season starts read from their words, a date's day of the fourteen, the
// transition week, the block of the day, and what a keep's pages are given to draw.
import assert from "node:assert/strict";
import { test } from "node:test";
import { blockIndexAt, blocksMakeOneDay, dayKeyOn, fortnightAround, seasonSpans, seasonStartRule, seasonsOfTab, spanOn, timeframeMinutes, yearOfSpans } from "../src/lib/keeps/fortnight-calendar.js";
import { FORT_KNIGHT_GROUP_TYPES, fortKnightGroups, ownFortKnightRow } from "../src/lib/keeps/fort-knights.js";
import { planFortnight } from "../src/lib/keeps/fortnight-plan.js";
import { keepHolders, makeKeep } from "../src/lib/keeps/make-keep.js";
import { startDateForRule } from "../src/lib/shared/fortknight-rules.js";
import { readKeep } from "../src/lib/keeps/read-keep.js";
import { chisel } from "../src/lib/slab/chisel.js";
import { KEEP_TYPES } from "../src/lib/slab/contract.js";
import { readSlab } from "../src/lib/slab/read-slab.js";
import { inventedTabsWithEmojis, buildSlabFile, inventedTabs, inventedTabsAllMoved, inventedTabsMoved, inventedTabsWithoutBlocksOrRooms, rowsOf } from "./slab_fixture.mjs";

const SEASONS_TAB = "Spirituality&Development";
const utc = (isoDate) => new Date(`${isoDate}T00:00:00Z`);
const iso = (date) => date.toISOString().slice(0, 10);
const startIn = (phrase, year, startWeekday = "Sunday") => iso(startDateForRule(seasonStartRule(phrase, startWeekday), year));
/** The seasons of rows headed as the invented household heads them, for a fort that starts on a Sunday. */
const seasonsOf = (rows, starredHeaders = []) => seasonsOfTab(rows, { season: "Season", seasonStart: "Season Start On The Sunday..." }, "Sunday", starredHeaders);
const seasonRows = (rows) => rows.map(([name, start]) => ({ Season: name, "Season Start On The Sunday...": start }));

/** Five seasons whose starts are written the ways a fort writes them. */
const FIVE_SEASONS = seasonRows([
  ["Thaw", "Daylight Savings Starts"],
  ["Long Light", "Easter"],
  ["Harvest", "Before Labor Day"],
  ["Hearth", "Daylight Savings Ends"],
  ["Deep Winter", "After Christmas"],
]);

test("a season's start is read from its words", () => {
  assert.equal(startIn("Daylight Savings Starts", 2027), "2027-03-14");
  assert.equal(startIn("daylight saving time begins.", 2027), "2027-03-14");
  assert.equal(startIn("Daylight Savings Ends", 2026), "2026-11-01");
  assert.equal(startIn("Easter", 2027), "2027-03-28");
  assert.equal(startIn("Before Labor Day", 2027), "2027-09-05");
  assert.equal(startIn("After Christmas", 2026), "2026-12-27");
  assert.equal(startIn("On or after December 1", 2026), "2026-12-06");
  assert.equal(startIn("the first of June", 2026), "2026-06-07");
  assert.equal(startIn("New Year’s Day", 2028), "2028-01-02");
});

test("before and after are strict: a Sunday Christmas starts its season a week later", () => {
  assert.equal(startIn("After Christmas", 2022), "2023-01-01");
  assert.equal(startIn("Before Christmas", 2022), "2022-12-18");
});

test("a fort that starts on another weekday has its seasons start on that weekday", () => {
  assert.equal(startIn("On or after December 1", 2026, "Monday"), "2026-12-07");
});

test("words that are not understood are never guessed at", () => {
  assert.equal(seasonStartRule("when the geese leave", "Sunday"), null);
  assert.equal(seasonStartRule("December 40ish", "Sunday"), null);
  const seasons = seasonsOf(seasonRows([["Thaw", "when the geese leave"]]));
  assert.equal(seasons.dated, false);
  assert.match(seasons.reason, /Thaw.*when the geese leave/);
});

test("a named day is found under any spelling, with a direction before it or not", () => {
  assert.equal(startIn("Before Daylight Saving Time Begins", 2027), "2027-03-07");
  assert.equal(startIn("On or after Daylight Savings Ends. ", 2026), "2026-11-01");
});

test("a word a plain object answers to is not a named day", () => {
  for (const words of ["constructor", "before toString", "valueOf"]) assert.equal(seasonStartRule(words, "Sunday"), null);
});

test("a day its month does not have every year starts no season", () => {
  for (const words of ["April 31", "February 30", "February 29", "June 0", "December 40"]) assert.equal(seasonStartRule(words, "Sunday"), null, words);
  assert.equal(startIn("February 28", 2027), "2027-02-28");
});

test("a starred season column is still read, and its words stay out of the page's sentence", () => {
  const rows = seasonRows([["Thaw!", "On or after March 1!"], ["Hearth", "On or after November 1"]]);
  const read = seasonsOf(rows, ["Season", "Season Start On The Sunday..."]);
  assert.deepEqual(read.seasons.map((season) => season.name), ["Thaw", "Hearth"]);
  const unread = seasonsOf(seasonRows([["Thaw", "when the geese leave"]]), ["Season", "Season Start On The Sunday..."]);
  assert.equal(unread.dated, false);
  assert.doesNotMatch(unread.reason, /Thaw|geese/);
});

test("a turn of the year ends before any season comes round twice", () => {
  // In 2027 the first two start on the same Sunday, so the first has no days that year.
  const squeezed = seasonsOf(seasonRows([["Spring", "On or after March 22"], ["Long Light", "Easter"], ["Summer", "On or after June 1"], ["Winter", "On or after December 1"]])).seasons;
  const inSpring = utc("2026-03-25");
  assert.deepEqual(yearOfSpans(seasonSpans(squeezed, inSpring), inSpring).map((span) => span.name), ["Spring", "Long Light", "Summer", "Winter"]);
  const twiceNamed = seasonsOf(seasonRows([["Ordinary", "On or after January 1"], ["Feast", "On or after April 1"], ["Ordinary", "On or after July 1"], ["Fast", "On or after October 1"]])).seasons;
  const inWinter = utc("2026-02-10");
  assert.deepEqual(yearOfSpans(seasonSpans(twiceNamed, inWinter), inWinter).map((span) => span.name), ["Ordinary", "Feast", "Ordinary", "Fast"]);
});

test("a keep without the season-start tab is undated, and so is one whose tab names no season: no months stand in", () => {
  assert.match(seasonsOf(undefined).reason, /does not carry the fort’s seasons/);
  assert.match(seasonsOfTab(FIVE_SEASONS, undefined, "Sunday").reason, /does not carry the fort’s seasons/);
  assert.deepEqual(seasonsOf([]), { dated: false, reason: "This keep names no season, so its days have no dates." });
});

test("the season-start column is read under whatever its fort headed it", () => {
  const rows = [{ Season: "Thaw", "Season Start": "Easter" }];
  const read = seasonsOfTab(rows, { season: "Season", seasonStart: "Season Start" }, "Sunday");
  assert.deepEqual(read.seasons.map((season) => season.name), ["Thaw"]);
  const span = spanOn(seasonSpans(read.seasons, utc("2027-04-01")), utc("2027-04-01"));
  assert.equal(iso(span.startDate), "2027-03-28");
});

test("a date's day is counted from the start of its season", () => {
  const { seasons } = seasonsOf(FIVE_SEASONS);
  const today = utc("2026-12-24");
  const fortnight = fortnightAround(seasonSpans(seasons, today), today);
  assert.equal(fortnight.season.name, "Hearth");
  assert.equal(fortnight.todayKey, 12);
  assert.equal(iso(fortnight.dates[0]), "2026-12-13");
  assert.equal(iso(fortnight.dates[13]), "2026-12-26");
  assert.equal(fortnight.transitionFrom, null);
});

test("a season restarts the fortnight on day 1", () => {
  const { seasons } = seasonsOf(FIVE_SEASONS);
  const firstDay = utc("2026-12-27");
  assert.equal(fortnightAround(seasonSpans(seasons, firstDay), firstDay).todayKey, 1);
});

test("a season with an odd number of weeks ends in a transition week that belongs to no fortnight", () => {
  const { seasons } = seasonsOf(FIVE_SEASONS);
  // Deep Winter runs eleven weeks, 2026-12-27 to 2027-03-14.
  const spans = seasonSpans(seasons, utc("2027-03-10"));
  const deepWinter = spanOn(spans, utc("2027-03-10"));
  assert.equal(dayKeyOn(deepWinter, utc("2027-03-06")), 14);
  assert.equal(dayKeyOn(deepWinter, utc("2027-03-07")), null);
  const fortnight = fortnightAround(spans, utc("2027-03-10"));
  assert.equal(fortnight.todayKey, null);
  assert.equal(fortnight.transitionFrom.name, "Deep Winter");
  assert.equal(fortnight.season.name, "Thaw");
  assert.equal(iso(fortnight.dates[0]), "2027-03-14");
});

test("one turn of the year starts with the current season and names each once", () => {
  const { seasons } = seasonsOf(FIVE_SEASONS);
  const today = utc("2026-12-24");
  assert.deepEqual(yearOfSpans(seasonSpans(seasons, today), today).map((span) => span.name), ["Hearth", "Deep Winter", "Thaw", "Long Light", "Harvest"]);
});

test("the block of the day holds the clock, across midnight too", () => {
  const blocks = ["5:00 AM - 10:00 AM", "10:00 AM - 3:00 PM", "3:00 PM - 8:00 PM", "8:00 PM - 5:00 AM"].map(timeframeMinutes);
  assert.equal(blockIndexAt(blocks, 5 * 60), 0);
  assert.equal(blockIndexAt(blocks, 14 * 60 + 59), 1);
  assert.equal(blockIndexAt(blocks, 21 * 60), 3);
  assert.equal(blockIndexAt(blocks, 2 * 60), 3);
  assert.equal(timeframeMinutes("after lunch"), null);
  assert.equal(blockIndexAt([...blocks, null], 21 * 60), -1);
  assert.equal(blockIndexAt(["6:00 AM - 12:00 PM"].map(timeframeMinutes), 13 * 60), -1);
});

async function keepsOf(tabs) {
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  const stones = chisel(slab);
  const holders = keepHolders(stones);
  return { champion: makeKeep(stones, holders[0]), knight: makeKeep(stones, holders[1]) };
}

test("a Champion's fort is planned with dates, today, its seasons and the block of the day", async () => {
  const { champion } = await keepsOf(inventedTabs());
  // The invented household's Winter starts on the Sunday on or after December 1: 2026-12-06.
  const plan = planFortnight(champion, new Date(2026, 11, 24, 18, 30));
  assert.equal(plan.undatedReason, null);
  assert.equal(plan.todayKey, 5);
  assert.equal(iso(plan.dateOf(5)), "2026-12-24");
  assert.equal(iso(plan.dateOf(1)), "2026-12-20");
  assert.equal(plan.rowsOn("Tasks", 5).length, 1);
  assert.deepEqual(plan.blocksFromNow().blocks.map((block) => block.name), ["Late", "Early", "Midday"]);
  assert.deepEqual(plan.seasonTabs.map((contract) => contract.tab), ["Meals", SEASONS_TAB]);
  assert.deepEqual(plan.seasonPeriods("Meals", plan.today).map((span) => span.name), ["Winter", "Summer"]);
  assert.deepEqual(plan.seasonsOfTheYear().map((span) => span.name), ["Winter", "Summer"]);
});

test("a wheel takes its emojis from the Emoji column, when every slice has one of its own", async () => {
  const { emojiOfCell, emojisForSlices } = await import("../src/lib/keeps/emoji.js");
  assert.equal(emojiOfCell(" 🌱 "), "🌱");
  assert.equal(emojiOfCell("👩‍👩‍👧"), "👩‍👩‍👧", "a family is one emoji, however many parts it is joined from");
  assert.equal(emojiOfCell("🇨🇦"), "🇨🇦");
  assert.equal(emojiOfCell("4️⃣"), "4️⃣");
  assert.equal(emojiOfCell("☀"), "☀");
  const halfAFlag = [..."🇨🇦"][0];
  const loneKeycap = [..."4️⃣"].at(-1);
  const chain = Array.from({ length: 12 }, () => "❄️").join([..."👩‍👧"][1]);
  for (const notOne of ["Winter", "🌱🌱", "🌱 spring", "4", "", halfAFlag, loneKeycap, `A${loneKeycap}`, chain, null, 7, undefined]) assert.equal(emojiOfCell(notOne), null, String(notOne));
  assert.deepEqual(emojisForSlices(["❄️", "☀️"]), ["❄️", "☀️"]);
  assert.equal(emojisForSlices(["❄️", null]), null, "a slice with no emoji leaves the wheel its numbers");
  assert.equal(emojisForSlices(["❄️", "❄️"]), null, "two slices cannot be told apart by one emoji");
  assert.equal(emojisForSlices(["☀️", [..."☀️"][0]]), null, "the same emoji in colour and in outline is one emoji");
  assert.equal(emojisForSlices([]), null);

  const withEmojis = (emojiHeader, emojis) => {
    const tabs = inventedTabs();
    for (const tab of [SEASONS_TAB, "Work"]) {
      for (const [index, row] of rowsOf(tabs, tab).entries()) row.push(index === 0 ? emojiHeader : emojis[tab][index - 1]);
    }
    return tabs;
  };
  const emojis = { [SEASONS_TAB]: ["❄️", "☀️"], Work: ["🌅", "🍽️", "🌙"] };
  const now = new Date(2026, 11, 24, 18, 30);
  const plan = planFortnight((await keepsOf(withEmojis("Emoji", emojis))).champion, now);
  assert.deepEqual(plan.seasonsOfTheYear().map((season) => plan.emojiOf(SEASONS_TAB, season.rows[0])), ["❄️", "☀️"]);
  assert.deepEqual(plan.blocksFromNow().blocks.map((block) => plan.emojiOf("Work", block.row)), ["🌙", "🌅", "🍽️"]);
  assert.equal(plan.emojiOf(SEASONS_TAB, undefined), null);

  // A column the fort keeps off the screen gives a wheel nothing, and a tab with no such column has none.
  const hidden = planFortnight((await keepsOf(withEmojis("Emoji!", emojis))).champion, now);
  assert.deepEqual(hidden.blocksFromNow().blocks.map((block) => hidden.emojiOf("Work", block.row)), [null, null, null]);
  const plain = planFortnight((await keepsOf(inventedTabs())).champion, now);
  assert.deepEqual(plain.seasonsOfTheYear().map((season) => plain.emojiOf(SEASONS_TAB, season.rows[0])), [null, null]);
});

test("a slab with no day marks still makes a keep, and its day card does without them", async () => {
  const tabs = inventedTabs();
  for (const row of rowsOf(tabs, "Operations")) row.length = 2;
  const { champion } = await keepsOf(tabs);
  assert.equal(readKeep(JSON.parse(JSON.stringify(champion))).ok, true);
  const plan = planFortnight(champion, new Date(2026, 11, 24, 18, 30));
  assert.equal(plan.todayKey, 5);
  assert.equal(plan.days.length, 14);
  assert.equal(plan.shown(plan.daysTab, plan.days[0], "7:30 AM Inspection"), null);
  assert.equal(plan.shown(plan.daysTab, plan.days[0], "Day Type"), null);
});

test("a Knight's keep has the Champion's dates, today and seasons", async () => {
  const { champion, knight } = await keepsOf(inventedTabsWithEmojis());
  const now = new Date(2026, 11, 24, 18, 30);
  const [champions, knights] = [planFortnight(champion, now), planFortnight(knight, now)];
  assert.equal(knights.undatedReason, null);
  assert.notEqual(knights.todayKey, null);
  assert.equal(knights.todayKey, champions.todayKey);
  const dayKeys = Array.from({ length: 14 }, (unused, index) => index + 1);
  assert.equal(knights.dateOf(1) instanceof Date || typeof knights.dateOf(1) === "string", true);
  assert.deepEqual(dayKeys.map(knights.dateOf), dayKeys.map(champions.dateOf));
  assert.deepEqual(knights.seasonsOfTheYear().map((season) => season.name), champions.seasonsOfTheYear().map((season) => season.name));
  assert.deepEqual(knights.headers[SEASONS_TAB], ["Season", "Season Start On The Sunday...", "Emoji"]);
});

test("a fort that keeps its days and its people on other tabs has the same fortnight", async () => {
  const now = new Date(2026, 11, 24, 18, 30);
  const usual = planFortnight((await keepsOf(inventedTabs())).champion, now);
  for (const holder of ["champion", "knight"]) {
    const plan = planFortnight((await keepsOf(inventedTabsMoved()))[holder], now);
    assert.equal(plan.daysTab, "Health", holder);
    assert.equal(plan.seasonStartsTab, SEASONS_TAB, holder);
    assert.equal(plan.blockTab.tab, "Work", holder);
    assert.deepEqual(plan.days.map((day) => [day["Day Key"], plan.shown(plan.daysTab, day, "Weekday")]), usual.days.map((day) => [day["Day Key"], usual.shown(usual.daysTab, day, "Weekday")]), holder);
    assert.equal(plan.todayKey, usual.todayKey, holder);
    assert.deepEqual(plan.days.map((day) => iso(plan.dateOf(day["Day Key"]))), usual.days.map((day) => iso(usual.dateOf(day["Day Key"]))), holder);
    assert.deepEqual(plan.seasonTabs.map((contract) => contract.tab), ["Meals", SEASONS_TAB], holder);
    assert.deepEqual(plan.blocksFromNow().blocks.map((block) => block.name), ["Late", "Early", "Midday"], holder);
  }
});

test("the seasons and the blocks are found wherever a fort keeps them", async () => {
  const now = new Date(2026, 11, 24, 18, 30);
  const usual = planFortnight((await keepsOf(inventedTabs())).champion, now);
  for (const holder of ["champion", "knight"]) {
    const plan = planFortnight((await keepsOf(inventedTabsAllMoved()))[holder], now);
    assert.deepEqual([plan.daysTab, plan.seasonStartsTab, plan.blockTab.tab], ["Health", "Shopping", "Cleaning"], holder);
    assert.equal(plan.undatedReason, null, holder);
    assert.deepEqual(plan.days.map((day) => iso(plan.dateOf(day["Day Key"]))), usual.days.map((day) => iso(usual.dateOf(day["Day Key"]))), holder);
    assert.deepEqual(plan.seasonTabs.map((contract) => contract.tab).sort(), ["Meals", "Shopping"], holder);
    assert.deepEqual(plan.seasonsOfTheYear().map((season) => season.name), ["Winter", "Summer"], holder);
    assert.deepEqual(plan.seasonPeriods("Shopping", plan.today).map((season) => season.rows[0]["Season Start On The Sunday..."]), ["On or after December 1", "On or after June 1"], holder);
    assert.deepEqual(plan.blocksFromNow().blocks.map((block) => block.name), ["Late", "Early", "Midday"], holder);
    assert.equal(plan.stoneOfTab(plan.blockTab.tab).key, "fresh-keep", holder);
    // The tabs that now hold the fort's own notes are kept by nothing.
    assert.equal(plan.seasonHeaderOf("Spirituality&Development"), null, holder);
  }
});

test("a fort with no blocks and no rooms is planned without them", async () => {
  const now = new Date(2026, 11, 24, 18, 30);
  for (const holder of ["champion", "knight"]) {
    const plan = planFortnight((await keepsOf(inventedTabsWithoutBlocksOrRooms()))[holder], now);
    assert.equal(plan.blockTab, null, holder);
    assert.deepEqual(plan.blocksFromNow(), { blocks: [], makeOneDay: false }, holder);
    assert.equal(plan.daysTab, "Operations", holder);
    assert.equal(plan.todayKey, 5, holder);
    assert.deepEqual(plan.seasonTabs.map((contract) => contract.tab), ["Meals", SEASONS_TAB], holder);
  }
});

test("the weekday a fortnight starts on is read from the days wherever they are kept", async () => {
  const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  for (const [layout, daysTab] of [[inventedTabs, "Operations"], [inventedTabsMoved, "Health"]]) {
    const tabs = layout();
    for (const [index, row] of rowsOf(tabs, daysTab).slice(1).entries()) row[1] = weekdays[index % 7];
    const { champion, knight } = await keepsOf(tabs);
    for (const keep of [champion, knight]) {
      const plan = planFortnight(keep, new Date(2026, 11, 24, 18, 30));
      // Winter starts on the Monday on or after December 1, 2026-12-07, so the fortnight in hand starts on the 21st.
      assert.equal(iso(plan.dateOf(1)), "2026-12-21", daysTab);
      assert.equal(plan.todayKey, 4, daysTab);
    }
  }
});

test("a Season column on a tab of another type is the fort’s own, and the tab is not kept by season", async () => {
  const tabs = inventedTabs();
  const [headers, ...rows] = rowsOf(tabs, "Events");
  headers.push("Season");
  for (const row of rows) row.push("Winter");
  const plan = planFortnight((await keepsOf(tabs)).champion, new Date(2026, 11, 24, 18, 30));
  assert.equal(plan.seasonHeaderOf("Events"), null);
  assert.deepEqual(plan.seasonTabs.map((contract) => contract.tab), ["Meals", SEASONS_TAB]);
  assert.deepEqual(plan.seasonPeriods("Events", plan.today), []);
});

test("a keep made before a Knight's keep carried the seasons has no dates and the page is told why", async () => {
  const { knight } = await keepsOf(inventedTabs());
  const older = { ...knight, stones: knight.stones.filter((stone) => stone.meta.stone !== "foe-kiss") };
  const plan = planFortnight(older, new Date(2026, 11, 24, 18, 30));
  assert.match(plan.undatedReason, /does not carry the fort’s seasons/);
  assert.equal(plan.todayKey, null);
  assert.equal(plan.dateOf(5), null);
  assert.deepEqual(plan.seasonsOfTheYear(), []);
  assert.equal(plan.days.length, 14);
});

test("a starred season or timeframe cell that ends in a star is read, matched and shown without it", async () => {
  const tabs = inventedTabs();
  const star = (tab, header, cellOf) => {
    const [headers, ...rows] = rowsOf(tabs, tab);
    const column = headers.indexOf(header);
    headers[column] = `${header}!`;
    for (const row of rows) row[column] = cellOf(row[column]);
  };
  star(SEASONS_TAB, "Season", (cell) => `${cell}!`);
  star(SEASONS_TAB, "Season Start On The Sunday...", (cell) => `${cell}!`);
  star("Meals", "Season", (cell) => (cell === "Winter" ? "Winter!" : cell));
  star("Work", "Timeframe", (cell) => `${cell}!`);
  const { champion } = await keepsOf(tabs);
  const plan = planFortnight(champion, new Date(2026, 11, 24, 18, 30));
  assert.equal(plan.todayKey, 5);
  assert.deepEqual(plan.seasonsOfTheYear().map((span) => span.name), ["Winter", "Summer"]);
  // Meals shows Winter and keeps Summer off the screen.
  assert.deepEqual(plan.seasonPeriods("Meals", plan.today).map((span) => span.name), ["Winter"]);
  assert.deepEqual(plan.blocksFromNow().blocks.map((block) => [block.name, block.timeframe]), [["Late", "5:00 PM - 10:00 PM"], ["Early", "6:00 AM - 12:00 PM"], ["Midday", "12:00 PM - 5:00 PM"]]);
});

test("a wheel is not drawn with a season missing, and a hidden season is not named on the page", async () => {
  const tabs = inventedTabs();
  const [headers, ...rows] = rowsOf(tabs, SEASONS_TAB);
  headers[headers.indexOf("Season")] = "Season!";
  rows.find((row) => row[0] === "Summer")[0] = "Summer!";
  const { champion } = await keepsOf(tabs);
  const plan = planFortnight(champion, new Date(2026, 11, 24, 18, 30));
  assert.deepEqual(plan.seasonsOfTheYear(), []);
  const [winter, summer] = [plan.fortnight.season, plan.spans.find((span) => span.name === "Summer")];
  assert.equal(plan.seasonNameForThePage(winter), null);
  assert.equal(plan.seasonNameForThePage(summer), "Summer");
});

test("a keep whose day 1 cell is not a weekday is still planned from the weekday the reader checked", async () => {
  const { champion } = await keepsOf(inventedTabs());
  const operations = champion.stones.find((stone) => stone.meta.stone === "fix-knit").tabs.Operations;
  operations.find((row) => row["Day Key"] === 1).Weekday = 7;
  const plan = planFortnight(champion, new Date(2026, 11, 24, 18, 30));
  assert.equal(plan.todayKey, 5);
  assert.equal(iso(plan.dateOf(1)), "2026-12-20");
});

test("a season name the fort starred stays off the period cards and the wheel", async () => {
  const tabs = inventedTabs();
  const [headers] = rowsOf(tabs, SEASONS_TAB);
  headers[headers.indexOf("Season")] = "Season!";
  const { champion } = await keepsOf(tabs);
  const plan = planFortnight(champion, new Date(2026, 11, 24, 18, 30));
  assert.equal(plan.todayKey, 5);
  assert.deepEqual(plan.seasonsOfTheYear(), []);
  assert.deepEqual(plan.seasonPeriods(SEASONS_TAB, plan.today), []);
  assert.deepEqual(plan.seasonPeriods("Meals", plan.today).map((span) => span.name), ["Winter", "Summer"]);
});

test("a season's period carries its row, and a block its row and its length", async () => {
  const { champion } = await keepsOf(inventedTabs());
  const plan = planFortnight(champion, new Date(2026, 11, 24, 18, 30));
  const [winter] = plan.seasonPeriods("Meals", plan.today);
  assert.deepEqual(winter.rows.map((row) => row.Season), ["Winter"]);
  const { blocks, makeOneDay } = plan.blocksFromNow();
  assert.equal(makeOneDay, false);
  assert.deepEqual(blocks.map((block) => block.row.Block), ["Late", "Early", "Midday"]);
  assert.deepEqual(blocks.map((block) => block.lengthMinutes), [300, 360, 300]);
});

test("a tab whose name is starred is read like any other, and nothing of it reaches a screen", async () => {
  const tabs = inventedTabs();
  for (const starredTab of ["Meals", "Tasks", "Work"]) tabs.find((entry) => entry.tab === starredTab).tab = `${starredTab}!`;
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  assert.deepEqual(slab.starredTabs, ["Meals", "Work", "Tasks"]);
  const { champion, knight } = await keepsOf(tabs);
  assert.deepEqual(champion.stones.find((stone) => stone.meta.stone === "fort-knight").starredTabs, ["Tasks"]);
  // A tab's star travels with the tab, and a Knight's keep carries some of all three.
  assert.deepEqual(knight.stones.flatMap((stone) => stone.starredTabs ?? []).sort(), ["Meals", "Tasks", "Work"]);

  const read = readKeep(JSON.parse(JSON.stringify(champion)));
  assert.equal(read.ok, true, read.reason);
  const plan = planFortnight(read.keep, new Date(2026, 11, 24, 18, 30));
  assert.equal(plan.todayKey, 5);
  assert.equal(plan.isOffScreen("Tasks"), true);
  assert.equal(plan.isOffScreen("Events"), false);
  assert.equal(plan.shown("Tasks", plan.rowsOn("Tasks", 5)[0], "Description"), null);
  assert.deepEqual(plan.blocksFromNow().blocks, []);
  assert.deepEqual(plan.seasonTabs.map((contract) => contract.tab), [SEASONS_TAB]);
  assert.deepEqual(plan.seasonPeriods("Meals", plan.today), []);
});

test("a starred seasons tab still dates the days, and names no season on a screen", async () => {
  const tabs = inventedTabs();
  tabs.find((entry) => entry.tab === SEASONS_TAB).tab = `${SEASONS_TAB} !`;
  const { champion } = await keepsOf(tabs);
  const plan = planFortnight(champion, new Date(2026, 11, 24, 18, 30));
  assert.equal(plan.todayKey, 5);
  assert.deepEqual(plan.seasonsOfTheYear(), []);
  assert.deepEqual(plan.seasonTabs.map((contract) => contract.tab), ["Meals"]);
});

test("a list of starred tabs that cannot be read refuses the keep, and a keep from before the exclamation point is not read", async () => {
  const { champion } = await keepsOf(inventedTabs());
  const damaged = JSON.parse(JSON.stringify(champion));
  damaged.stones[0].starredTabs = "Tasks";
  assert.equal(readKeep(damaged).ok, false);
  const older = JSON.parse(JSON.stringify(champion));
  older.meta.version = 3;
  assert.match(readKeep(older).reason, /made before this site was last updated/);
});

test("blocks make one day only when each ends where the next starts, all the way round", () => {
  const blocks = (timeframes) => timeframes.map(timeframeMinutes);
  assert.equal(blocksMakeOneDay(blocks(["5:00 AM - 12:00 PM", "12:00 PM - 8:00 PM", "8:00 PM - 5:00 AM"])), true);
  assert.equal(blocksMakeOneDay(blocks(["12:00 AM - 12:00 AM"])), true);
  // Three eight-hour blocks that add up to a day, with four hours shared and four left out.
  assert.equal(blocksMakeOneDay(blocks(["6:00 AM - 2:00 PM", "10:00 AM - 6:00 PM", "6:00 PM - 2:00 AM"])), false);
  assert.equal(blocksMakeOneDay(blocks(["6:00 AM - 12:00 PM", "12:00 PM - 5:00 PM"])), false);
});

test("the blocks run by the clock, whatever order the slab lists them in", async () => {
  const tabs = inventedTabs();
  const rows = rowsOf(tabs, "Work");
  rows.splice(1, rows.length - 1, ["Dark", "8:00 PM - 5:00 AM"], ["Midday", "12:00 PM - 8:00 PM"], ["Early", "5:00 AM - 12:00 PM"]);
  const { champion } = await keepsOf(tabs);
  const { blocks, makeOneDay } = planFortnight(champion, new Date(2026, 11, 24, 8, 0)).blocksFromNow();
  assert.deepEqual(blocks.map((block) => block.name), ["Early", "Midday", "Dark"]);
  assert.equal(makeOneDay, true);
});

test("two seasons with one name each keep their own row, and a tab may keep several rows for a season", async () => {
  const tabs = inventedTabs();
  const seasons = rowsOf(tabs, SEASONS_TAB);
  seasons[2][0] = "Winter";
  rowsOf(tabs, "Meals").push([...rowsOf(tabs, "Meals")[1]]);
  const { champion } = await keepsOf(tabs);
  const plan = planFortnight(champion, new Date(2026, 11, 24, 18, 30));
  const turn = plan.seasonPeriods(SEASONS_TAB, plan.today);
  assert.deepEqual(turn.map((season) => season.rows[0]["Season Start On The Sunday..."]), ["On or after December 1", "On or after June 1"]);
  assert.equal(plan.seasonPeriods("Meals", plan.today)[0].rows.length, 2);
});

test("a starred seasons tab whose words are not understood is quoted nowhere", async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, SEASONS_TAB)[1][1] = "After the first frost!";
  tabs.find((entry) => entry.tab === SEASONS_TAB).tab = `${SEASONS_TAB}!`;
  const { champion } = await keepsOf(tabs);
  const plan = planFortnight(champion, new Date(2026, 11, 24, 18, 30));
  assert.equal(plan.undatedReason, "The site cannot work out when a season starts from the words the slab gives for it, so the days have no dates.");
});

test("the people's tab shows the keep's own person, and every fort knight by the keep they receive", async () => {
  const { champion, knight } = await keepsOf(inventedTabs());
  const plan = planFortnight(champion, utc("2027-01-05"));
  const people = plan.tabs["Friends&Family"];
  assert.equal(plan.person, "RV");
  assert.equal(ownFortKnightRow(people, plan.person).Code, "RV");
  assert.equal(ownFortKnightRow(people, "Nobody Here"), null);
  assert.equal(ownFortKnightRow(people, null), null);
  assert.equal(ownFortKnightRow(people, " "), null);
  assert.equal(ownFortKnightRow(people, "r  v").Code, "RV");
  assert.equal(ownFortKnightRow([{ Code: 101, Keep: "Champion" }], "101").Code, 101);
  assert.deepEqual([...FORT_KNIGHT_GROUP_TYPES].sort(), [...KEEP_TYPES].sort());
  assert.deepEqual(fortKnightGroups([{ Code: "A", Keep: "champion" }, { Code: "B", Keep: "Squire" }]).map((group) => group.title), ["Champion fort knights", "No keep"]);
  // Another person's row that carries only shared columns, the code among them, is not a row with no keep.
  assert.deepEqual(fortKnightGroups([{ Code: "A", Keep: "Knight" }, { Code: "B", Notes: "Prefers wool" }]).map((group) => group.title), ["Fort knights", "Shared with every keep"]);
  champion.meta.person = "";
  assert.equal(planFortnight(champion, utc("2027-01-05")).person, null);

  const groups = fortKnightGroups(people);
  assert.deepEqual(groups.map((group) => [group.title, group.rows.map((row) => row.Code)]), [
    ["Champion fort knights", ["RV"]],
    ["Guest fort knights", ["CR"]],
    ["Royal fort knights", ["GF"]],
    ["Fort knights", ["JV", "AV"]],
    ["No keep", ["BI"]],
  ]);
  assert.equal(groups.reduce((count, group) => count + group.rows.length, 0), people.length);

  const knightsPlan = planFortnight(knight, utc("2027-01-05"));
  const knightsPeople = knightsPlan.tabs["Friends&Family"];
  assert.deepEqual(knightsPeople, [ownFortKnightRow(knightsPeople, knightsPlan.person)]);
  assert.deepEqual(fortKnightGroups(knightsPeople).map((group) => group.title), ["Fort knights"]);
});

test("a day's card says its kind: the rhythm's turn with the day type, or with the weekday where there is none", async () => {
  const now = new Date(2026, 11, 24, 18, 30);
  const kinds = async (change) => {
    const tabs = inventedTabs();
    change(rowsOf(tabs, "Operations"));
    const plan = planFortnight((await keepsOf(tabs)).champion, now);
    return plan.days.slice(0, 3).map((day) => plan.dayKindOf(day));
  };
  const column = (rows, header) => rows[0].indexOf(header);
  assert.deepEqual(await kinds(() => {}), ["TASK Prep", "MEAL Focus", "TASK Prep"]);
  // A blank day type, one kept off the screen and none at all each leave the weekday to stand in.
  assert.deepEqual(await kinds((rows) => { rows[2][column(rows, "Day Type")] = null; }), ["TASK Prep", "MEAL Monday", "TASK Prep"]);
  assert.deepEqual(await kinds((rows) => { rows[0][column(rows, "Day Type")] = "Day Type!"; }), ["TASK Sunday", "MEAL Monday", "TASK Tuesday"]);
  assert.deepEqual(await kinds((rows) => { rows[0][column(rows, "Day Type")] = "Notes"; }), ["TASK Sunday", "MEAL Monday", "TASK Tuesday"]);
  // A rhythm column kept off the screen is as good as none, but for a cell that shows itself.
  assert.deepEqual(await kinds((rows) => { rows[0][column(rows, "/MEAL/TASK/")] = "/MEAL/TASK/!"; rows[2][2] = "MEAL!"; }), ["Prep", "MEAL Focus", "Prep"]);
  assert.deepEqual(await kinds((rows) => { rows[0][column(rows, "/MEAL/TASK/")] = "Kind"; }), ["Prep", "Focus", "Prep"]);
  assert.deepEqual(await kinds((rows) => { for (const row of rows) row.length = 2; }), [null, null, null]);
});

test("a keep whose rhythm header is not two names draws its days without one, and never throws", async () => {
  const { champion } = await keepsOf(inventedTabs());
  const keep = JSON.parse(JSON.stringify(champion).replaceAll("/MEAL/TASK/", "/MEAL/TASK"));
  assert.equal(readKeep(keep).ok, true);
  const plan = planFortnight(keep, new Date(2026, 11, 24, 18, 30));
  assert.equal(plan.dayKindOf(plan.days[0]), "Prep");
});
