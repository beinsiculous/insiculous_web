// The fortnight on a calendar: season starts read from their words, a date's day of the fourteen, the
// transition week, the block of the day, and what a keep's pages are given to draw.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { blockIndexAt, blocksMakeOneDay, dayKeyOn, fortnightAround, seasonSpans, seasonStartRule, seasonsOfTab, spanOn, timeframeMinutes, yearOfSpans } from "../src/lib/keeps/fortnight-calendar.js";
import { FORT_KNIGHT_GROUP_TYPES, fortKnightGroups, ownFortKnightRow } from "../src/lib/keeps/fort-knights.js";
import { planFortnight } from "../src/lib/keeps/fortnight-plan.js";
import { mossKey, storedMoss } from "../src/lib/moss/moss-store.js";
import { emptyMoss, withCheck, withTemporary } from "../src/lib/moss/moss.js";
import { createProfile, loadSettings, saveSettings } from "../src/lib/shared/user-settings.js";
import { keepHolders, makeKeep } from "../src/lib/keeps/make-keep.js";
import { startDateForRule } from "../src/lib/shared/fortknight-rules.js";
import { readKeep } from "../src/lib/keeps/read-keep.js";
import { chisel } from "../src/lib/slab/chisel.js";
import { KEEP_TYPES } from "../src/lib/slab/contract.js";
import { readSlab } from "../src/lib/slab/read-slab.js";
import { openFakePage } from "./fake_element.mjs";
import { inventedTabsWithEmojis, buildSlabFile, inventedTabs, inventedTabsAllMoved, inventedTabsMoved, inventedTabsWithoutBlocksOrRooms, rowsOf } from "./slab_fixture.mjs";

// The build writes the site's base path into paths.js, and Node has none to give it. The drawing code
// imports that file, so it is loaded after the hook that stands in for the build.
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    return url.endsWith("/src/lib/paths.js") ? { ...loaded, source: String(loaded.source).replaceAll("import.meta.env.BASE_URL", '"/"') } : loaded;
  },
});
const { drawFortnight } = await import("../src/lib/keeps/fortnight-view.js");
const { drawStoneSections } = await import("../src/lib/keeps/stone-sections.js");
const { mossOnPage, nameOf } = await import("../src/lib/moss/moss-view.js");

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

test("a Champion's keep is planned with dates, today, its seasons and the block of the day", async () => {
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

// ----- what is checked off, and the lists and counts drawn from it -----

const THURSDAY = new Date(2026, 11, 24, 18, 30);
const PROFILE = "juniper";
const LISTED_TABS = ["Tasks", "Events"];

/** Browser storage that a test may have refuse to write. */
class FakeStorage {
  items = new Map();
  refuses = false;
  get length() { return this.items.size; }
  key(index) { return [...this.items.keys()][index] ?? null; }
  getItem(key) { return this.items.get(key) ?? null; }
  setItem(key, value) {
    if (this.refuses) throw new Error("full");
    this.items.set(key, String(value));
  }
  removeItem(key) { this.items.delete(key); }
}

/** A device with one profile and a page open on it. */
function openPage(moss = null) {
  globalThis.localStorage = new FakeStorage();
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
  const settings = loadSettings();
  createProfile(settings, "Juniper");
  saveSettings(settings);
  if (moss !== null) localStorage.setItem(mossKey(PROFILE), typeof moss === "string" ? moss : JSON.stringify(moss));
  return openFakePage();
}

const settled = () => new Promise((resolve) => { setTimeout(resolve, 5); });
const withClass = (root, name) => root.descendants().filter((node) => node.classList.contains(name));
const withTag = (root, tag) => root.descendants().filter((node) => node.tagName === tag.toUpperCase());
const boxesIn = (root) => withClass(root, "moss-box");
const buttonNamed = (root, name) => withTag(root, "button").find((node) => node.textContent === name);
/** A box's accessible name: its own, or the words of the label round it. */
const boxName = (box) => box.getAttribute("aria-label") ?? box.parent.textContent.trim();
const openDialog = () => withTag(document.body, "dialog")[0];

async function press(box, isChecked) {
  box.focus();
  box.checked = isChecked;
  box.dispatch("change");
  await settled();
}

/** Draw a keep as a page does: a day's page, or the Overview with its agenda. */
function drawPage(keep, { now = THURSDAY, shownKey = null, tabs = LISTED_TABS } = {}) {
  const status = document.createElement("p");
  const container = document.createElement("div");
  document.body.replaceChildren(status, container);
  const idOfTab = (tab) => `tab-${tab}`;
  const cut = keep.stones.find((stone) => stone.meta.stone === "fort-knight");
  const page = { status, container, moss: null, plan: null, timesDrawn: 0 };
  const redraw = () => {
    page.timesDrawn += 1;
    page.plan = planFortnight(keep, now, storedMoss(PROFILE).moss);
    page.moss = mossOnPage({ profileId: PROFILE, plan: page.plan, status, redraw, previous: page.moss });
    container.replaceChildren();
    const agenda = shownKey === null ? { idOfTab, tabs, sections: drawStoneSections(keep, page.plan, cut, tabs, { level: 3, idOfTab, undatedIsSaid: true, moss: page.moss }) } : null;
    drawFortnight(container, page.plan, { shownKey: shownKey ?? page.plan.todayKey ?? 1, level: 3, agenda, moss: page.moss });
  };
  redraw();
  return page;
}

const mossWith = (plan, checks) => checks.reduce((moss, [tab, index]) => withCheck(moss, tab, plan.markedRows(tab), index, true), { ...emptyMoss(), fortnightStart: plan.currentStart });
const markedNames = (root) => withClass(root, "moss-done").map((node) => node.tagName);

/** The invented tabs with a second event on day 3, so that a day has two to tell apart. */
function tabsWithTwoEventsOnADay() {
  const tabs = inventedTabs();
  rowsOf(tabs, "Events").push([3, "Swimming", { time: "16:00" }, { time: "17:00" }, "Fixed", null, null, null, "JV", null]);
  return tabs;
}

test("the first and last dates and today, as text, are the same whichever side of Greenwich the visitor is", async () => {
  const { champion, knight } = await keepsOf(inventedTabs());
  const zone = process.env.TZ;
  try {
    for (const timeZone of ["America/Phoenix", "UTC", "Pacific/Auckland"]) {
      process.env.TZ = timeZone;
      const plan = planFortnight(champion, new Date(2026, 11, 24, 18, 30));
      assert.deepEqual([plan.currentStart, plan.lastDate, plan.todayText], ["2026-12-20", "2027-01-02", "2026-12-24"], timeZone);
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
  const undated = planFortnight({ ...knight, stones: knight.stones.filter((stone) => stone.meta.stone !== "foe-kiss") }, THURSDAY);
  assert.deepEqual([undated.currentStart, undated.lastDate, undated.todayText], [null, null, "2026-12-24"]);
});

test("a marked row carries its slab row number, and only what a screen shows of it", async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, "Tasks")[0][2] = "Subject!";
  const { champion } = await keepsOf(tabs);
  const plan = planFortnight(champion, THURSDAY);
  const rows = plan.markedRows("Tasks");
  assert.deepEqual(rows.map((entry) => entry.rowNumber), [2, 3, 4, 5, 6, 7, 8]);
  assert.equal(rows[0].mark, '["Tasks",[["Category","Cleaning"],["Day Key","1"],["Description","Shake out the mats"]]]');
  for (const stone of champion.stones) delete stone.rowNumbers;
  assert.deepEqual(planFortnight(champion, THURSDAY).markedRows("Tasks").map((entry) => entry.rowNumber), [null, null, null, null, null, null, null]);
});

test("every count comes from the list that is drawn, and a task with no line is in neither", async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, "Tasks").push([2, "RV", "Post", null]);
  const { champion } = await keepsOf(tabs);
  const tasks = champion.stones.find((stone) => stone.meta.stone === "fort-knight").tabs.Tasks;
  delete tasks[7].Category;
  tasks[1].Category = null;
  tasks[1].Description = null;
  tasks[1].Subject = null;
  const plan = planFortnight(champion, THURSDAY, mossWith(planFortnight(champion, THURSDAY), [["Tasks", 2]]));
  assert.deepEqual(plan.listOn("Tasks", 2).map((entry) => [entry.kind, entry.tab, entry.index, entry.isChecked]), [["row", "Tasks", 2, true], ["row", "Tasks", 7, false]]);
  assert.deepEqual(plan.leftOn("Tasks", 2), { left: 1, all: 2 });
  assert.equal(nameOf(plan, plan.listOn("Tasks", 2)[1]), "Post", "a task that shows only its subject is called that");
  assert.equal(plan.listOfAll("Tasks").length, 7);

  openPage(mossWith(plan, [["Tasks", 2]]));
  const { container } = drawPage(champion, { shownKey: 2 });
  assert.equal(boxesIn(container).length, 2);
  assert.equal(withClass(container, "fortnight-count-number")[0].textContent, "1 of 2");
  const tile = withClass(container, "fortnight-cell")[1];
  assert.equal(withClass(tile, "fortnight-tally")[0].textContent, "0 events, 1 of 2 tasks");
  assert.equal(withClass(tile, "visually-hidden").map((node) => node.textContent).join(""), "Monday, December 21, Day 2: no events, 1 of 2 tasks left");
  assert.equal(boxesIn(tile).length, 0);
});

test("a tab kept off the screen is listed and counted nowhere, and has no reset", async () => {
  const tabs = inventedTabs();
  tabs.find((entry) => entry.tab === "Tasks").tab = "Tasks!";
  const { champion } = await keepsOf(tabs);
  openPage();
  const { plan, container } = drawPage(champion);
  assert.deepEqual(plan.listOfAll("Tasks"), []);
  assert.equal(buttonNamed(container, "Reset tasks"), undefined);
  assert.notEqual(buttonNamed(container, "Reset events"), undefined);
});

test("there is a box for every task and event, on a day's page, today, on all fourteen days and with no dates", async () => {
  const { champion } = await keepsOf(tabsWithTwoEventsOnADay());
  openPage();
  const day = drawPage(champion, { shownKey: 3 });
  assert.deepEqual(boxesIn(day.container).map(boxName), ["Library story hour", "Swimming"]);
  assert.deepEqual(withTag(day.container, "th").map((node) => node.textContent).slice(0, 2), ["Done", "Description"]);
  assert.equal(buttonNamed(day.container, "Reset fortnight"), undefined);

  const agenda = drawPage(champion);
  assert.deepEqual(boxesIn(agenda.container).map(boxName), ["Water the tomatoes (AV)"], "today");
  for (const name of ["Reset tasks", "Reset events", "Reset fortnight"]) assert.equal(withTag(agenda.container, "button").filter((node) => node.textContent === name).length, 1, name);
  for (const tab of LISTED_TABS) buttonNamed(agenda.container, `All 14 days of ${tab}`).dispatch("click");
  assert.equal(boxesIn(agenda.container).length, 7 + 4);
  assert.deepEqual(withTag(agenda.container, "h4").map((node) => node.textContent).slice(0, 2), ["Sunday, December 20", "Monday, December 21"]);

  const undated = { ...champion, stones: champion.stones.filter((stone) => stone.meta.stone !== "foe-kiss") };
  const withoutDates = drawPage(undated);
  assert.equal(withoutDates.plan.currentStart, null);
  assert.equal(boxesIn(withoutDates.container).length, 7 + 4);
  assert.equal(withTag(withoutDates.container, "h4")[0].textContent, "Day 1");
});

test("without a moss a page draws its lists with no box", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage();
  const container = document.createElement("div");
  drawFortnight(container, planFortnight(champion, THURSDAY), { shownKey: 3, level: 2 });
  assert.equal(boxesIn(container).length, 0);
  assert.equal(withTag(container, "button").length, 0);
  assert.equal(withClass(container, "fortnight-tally")[2].textContent, "1 event, 0 tasks");
  assert.equal(withClass(container, "fortnight-count-number")[1].textContent, "1");
});

test("an event's box is named by what the screen shows of it, and no two on a day are alike", async () => {
  const namesOnDay3 = async (change) => {
    const tabs = tabsWithTwoEventsOnADay();
    change(rowsOf(tabs, "Events"));
    openPage();
    const { container } = drawPage((await keepsOf(tabs)).champion, { shownKey: 3 });
    return { names: boxesIn(container).map(boxName), text: withTag(container, "table")[0].textContent, headers: withTag(container, "th").map((node) => node.textContent) };
  };
  const noDescription = await namesOnDay3((rows) => { for (const row of rows) row.splice(1, 1); });
  assert.deepEqual(noDescription.names, ["10:00, 11:00, Fixed, 09:30, JV, https://example.org/story-hour", "16:00, 17:00, Fixed, JV"]);

  const offScreen = await namesOnDay3((rows) => { rows[0][1] = "Description!"; });
  assert.deepEqual(offScreen.names, noDescription.names);
  assert.doesNotMatch(offScreen.text, /Library|Swimming/);

  // The slab reader lets no fort mark Category, so this keep has its marks put on by hand.
  const { champion } = await keepsOf(tabsWithTwoEventsOnADay());
  const stone = champion.stones.find((candidate) => candidate.meta.stone === "fort-knight");
  stone.starred = { ...stone.starred, Events: stone.headers.Events.filter((header) => header !== "Day Key") };
  openPage();
  const { container } = drawPage(champion, { shownKey: 3 });
  assert.deepEqual(boxesIn(container).map(boxName), ["Event on day 3, row 1", "Event on day 3, row 2"]);
  assert.deepEqual(withTag(container, "th").map((node) => node.textContent), ["Done", "Event"]);
  assert.deepEqual(withTag(container, "tr").slice(1).map((row) => row.children[1].textContent), ["Event on day 3", "Event on day 3"]);
});

test("a check changes its own row and its counts where they stand", async () => {
  const { champion } = await keepsOf(tabsWithTwoEventsOnADay());
  openPage();
  const { container, status } = drawPage(champion);
  buttonNamed(container, "All 14 days of Tasks").dispatch("click");
  const before = container.descendants();
  const box = boxesIn(container).find((candidate) => boxName(candidate) === "Water the tomatoes (AV), Thursday, December 24");
  const word = withClass(box.parent.parent, "moss-done-word")[0];
  assert.equal(word.hidden, true);
  await press(box, true);
  assert.equal(status.textContent, "Checked off: Water the tomatoes (AV)");
  assert.deepEqual([box.checked, word.hidden, word.textContent], [true, false, "done"]);
  assert.deepEqual(markedNames(container), ["LI"]);
  assert.equal(withClass(container, "fortnight-count-number")[0].textContent, "0 of 1");
  assert.equal(withClass(container, "fortnight-tally")[4].textContent, "0 events, 0 of 1 task");
  assert.equal(document.activeElement, box);
  const after = container.descendants();
  assert.equal(after.length, before.length);
  assert.ok(after.every((node, index) => node === before[index]), "every node is the one that was there");
  assert.equal(storedMoss(PROFILE).moss.fortnightStart, "2026-12-20");

  // The list for today is drawn new, from what is checked now.
  buttonNamed(container, "All 14 days of Tasks").dispatch("click");
  assert.deepEqual(boxesIn(container).map((candidate) => candidate.checked), [true]);
  await press(boxesIn(container)[0], false);
  assert.equal(status.textContent, "Not done: Water the tomatoes (AV)");
  assert.deepEqual(markedNames(container), []);
  assert.deepEqual(storedMoss(PROFILE).moss.checked.Tasks, []);
});

test("a check the browser will not store is put back and said", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage();
  const { container, status } = drawPage(champion);
  localStorage.refuses = true;
  const [box] = boxesIn(container);
  await press(box, true);
  assert.equal(box.checked, false);
  assert.match(status.textContent, /would not store that/);
  assert.equal(withClass(container, "fortnight-count-number")[0].textContent, "1 of 1");
});

test("a change from another tab sets the boxes and moves no focus, and a stopped controller hears nothing", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage();
  const { plan, container, moss, status } = drawPage(champion);
  const [box] = boxesIn(container);
  const focused = document.activeElement;
  localStorage.setItem(mossKey(PROFILE), JSON.stringify(mossWith(plan, [["Tasks", 3]])));
  window.dispatch("storage", { key: "something.else" });
  assert.equal(box.checked, false);
  window.dispatch("storage", { key: mossKey(PROFILE) });
  assert.deepEqual([box.checked, status.textContent, document.activeElement], [true, "", focused]);
  moss.stop();
  localStorage.removeItem(mossKey(PROFILE));
  window.dispatch("storage", { key: null });
  assert.equal(box.checked, true);
});

test("a stored moss that cannot be read is said above the lists, and is left as it is", async () => {
  const { champion } = await keepsOf(inventedTabs());
  for (const shownKey of [null, 5]) {
    openPage("{ not a moss");
    const { container, status } = drawPage(champion, { shownKey });
    const [note] = withClass(container, "moss-unreadable");
    assert.equal(note.hidden, false);
    assert.match(note.textContent, /cannot be read, so nothing can be checked off\. Download it to keep what it holds, then delete it/);
    const [box] = boxesIn(container);
    await press(box, true);
    assert.equal(box.checked, false);
    assert.match(status.textContent, /nothing was changed/);
    assert.equal(localStorage.getItem(mossKey(PROFILE)), "{ not a moss");
  }
  openPage();
  assert.equal(withClass(drawPage(champion).container, "moss-unreadable")[0].hidden, true);
});

test("a stored moss that cannot be read is deleted from beside the sentence, once the person says so", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage("{ not a moss");
  const { container, status } = drawPage(champion);
  const [note] = withClass(container, "moss-unreadable");
  assert.deepEqual(withTag(note, "button").map((node) => node.textContent), ["Download the moss", "Delete the moss"]);
  const asked = [];
  globalThis.confirm = (question) => { asked.push(question); return asked.length > 1; };
  try {
    buttonNamed(note, "Delete the moss").dispatch("click");
    await settled();
    assert.equal(localStorage.getItem(mossKey(PROFILE)), "{ not a moss", "an answer of no leaves it");
    buttonNamed(note, "Delete the moss").dispatch("click");
    await settled();
  } finally {
    delete globalThis.confirm;
  }
  assert.match(asked[0], /gone unless you downloaded it first/);
  assert.deepEqual(storedMoss(PROFILE).moss, emptyMoss());
  assert.equal(note.hidden, true);
  assert.match(status.textContent, /The moss was deleted/);
  const [box] = boxesIn(container);
  await press(box, true);
  assert.equal(box.checked, true);
});

test("a reset that is waiting to be written cannot be closed as if it had not been pressed", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage(mossWith(planFortnight(champion, THURSDAY), [["Tasks", 3]]));
  const { container, status } = drawPage(champion);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  navigator.locks = { request: (name, options, operation) => held.then(() => operation()) };
  try {
    buttonNamed(container, "Reset tasks").dispatch("click");
    const dialog = openDialog();
    buttonNamed(dialog, "Reset").dispatch("click");
    await settled();
    assert.equal(buttonNamed(dialog, "Cancel").disabled, true);
    let wasPrevented = false;
    dialog.dispatch("cancel", { preventDefault() { wasPrevented = true; } });
    assert.equal(wasPrevented, true, "Escape waits for the answer too");
    assert.equal(openDialog(), dialog);
    release();
    await settled();
    assert.equal(openDialog(), undefined);
    assert.match(status.textContent, /The tasks were reset/);
  } finally {
    delete navigator.locks;
  }
});

test("a box among those of several days says its day, and a fort's own Done column keeps its name", async () => {
  const tabs = tabsWithTwoEventsOnADay();
  rowsOf(tabs, "Events")[0].push("Done");
  const { champion } = await keepsOf(tabs);
  openPage();
  const { container } = drawPage(champion);
  for (const tab of LISTED_TABS) buttonNamed(container, `All 14 days of ${tab}`).dispatch("click");
  const names = boxesIn(container).map(boxName);
  assert.equal(names.length, 7 + 4);
  for (const name of names) assert.match(name, /, \w+day, (December|January) \d+$/);
  assert.equal(new Set(names).size, names.length);
  const headers = withTag(container, "th").map((node) => node.textContent);
  assert.equal(headers[0], "Checked off");
  assert.equal(headers.filter((header) => header === "Done").length, 1);
  assert.deepEqual(boxesIn(drawPage(champion, { shownKey: 3 }).container).map(boxName), ["Library story hour", "Swimming"], "one day's boxes need no day");
});

test("a fort with no task and no event has nothing to reset", async () => {
  const tabs = inventedTabs();
  for (const tab of LISTED_TABS) rowsOf(tabs, tab).length = 1;
  const { champion } = await keepsOf(tabs);
  openPage();
  const { container } = drawPage(champion);
  for (const name of ["Reset tasks", "Reset events", "Reset fortnight"]) assert.equal(buttonNamed(container, name), undefined, name);
});

test("each reset asks first, lists what its own button is about, and copies it", async () => {
  const { champion } = await keepsOf(inventedTabs());
  const checks = [["Tasks", 0], ["Events", 0]];
  const plan = planFortnight(champion, THURSDAY);
  const tasksLeft = "Monday, December 21\n- Cook the lentil base (Meals)\n- Pack the library bag (JV)\n\nThursday, December 24\n- Water the tomatoes (AV)\n\nSunday, December 27\n- Recycling to the kerb (Operations)\n\nMonday, December 28\n- Brush Biscuit (JV)\n\nFriday, January 1\n- Write to Grandma Fern (RV)";
  const eventsLeft = "Monday, December 28\n- Boiler service\n\nThursday, December 31\n- Choir practice";
  const bothLeft = tasksLeft.replace("- Brush Biscuit (JV)", "- Brush Biscuit (JV)\n- Boiler service").replace("\n\nFriday", "\n\nThursday, December 31\n- Choir practice\n\nFriday");
  for (const [name, text, goes, checkedAfter] of [
    ["Reset tasks", tasksLeft, "Reset takes off 1 check.", [0, 1]],
    ["Reset events", eventsLeft, "Reset takes off 1 check.", [1, 0]],
    ["Reset fortnight", bothLeft, "Reset takes off 2 checks and erases no temporary tasks or events.", [0, 0]],
  ]) {
    openPage(mossWith(plan, checks));
    const { container, status } = drawPage(champion);
    const copied = [];
    navigator.clipboard = { writeText: async (written) => { copied.push(written); } };
    const opener = buttonNamed(container, name);
    opener.dispatch("click");
    const dialog = openDialog();
    assert.equal(withTag(dialog, "h2")[0].textContent, "Are you sure?");
    assert.equal(withTag(dialog, "h3")[0].textContent, "Not checked off, fortnight of December 20");
    assert.deepEqual(withTag(dialog, "button").map((node) => node.textContent), ["Copy the list", "Cancel", "Reset"]);
    assert.equal(document.activeElement.textContent, "Cancel");
    assert.ok(withTag(dialog, "p").some((node) => node.textContent === goes), name);
    buttonNamed(dialog, "Copy the list").dispatch("click");
    await settled();
    assert.deepEqual(copied, [text]);
    assert.equal(withClass(dialog, "moss-dialog-status")[0].textContent, "Copied.");
    assert.equal(openDialog(), dialog, "copying leaves the pop-up open");

    buttonNamed(dialog, "Cancel").dispatch("click");
    await settled();
    assert.equal(openDialog(), undefined);
    assert.deepEqual(storedMoss(PROFILE).moss, mossWith(plan, checks));
    assert.equal(status.textContent, "");

    opener.dispatch("click");
    buttonNamed(openDialog(), "Reset").dispatch("click");
    await settled();
    assert.equal(openDialog(), undefined);
    const { checked } = storedMoss(PROFILE).moss;
    assert.deepEqual([checked.Tasks.length, checked.Events.length], checkedAfter, name);
    assert.equal(document.activeElement, opener);
    assert.match(status.textContent, /reset/);
  }
});

test("a reset sets the boxes and counts on the page, and a browser that will not copy selects the list", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage(mossWith(planFortnight(champion, THURSDAY), [["Tasks", 3]]));
  const { container } = drawPage(champion);
  const [box] = boxesIn(container);
  assert.equal(box.checked, true);
  buttonNamed(container, "Reset tasks").dispatch("click");
  const selected = [];
  document.createRange = () => ({ selectNodeContents: (node) => { selected.push(node); } });
  globalThis.getSelection = () => ({ removeAllRanges() {}, addRange() {} });
  buttonNamed(openDialog(), "Copy the list").dispatch("click");
  await settled();
  assert.equal(selected[0], withClass(openDialog(), "moss-not-done")[0]);
  assert.match(withClass(openDialog(), "moss-dialog-status")[0].textContent, /would not copy/);
  buttonNamed(openDialog(), "Reset").dispatch("click");
  await settled();
  assert.equal(box.checked, false);
  assert.deepEqual(markedNames(container), []);
  assert.equal(withClass(container, "fortnight-count-number")[0].textContent, "1 of 1");
});

test("a reset is refused when the moss is no longer the one its pop-up listed", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage();
  const { plan, container } = drawPage(champion);
  buttonNamed(container, "Reset fortnight").dispatch("click");
  const checkedElsewhere = JSON.stringify(mossWith(plan, [["Tasks", 1]]));
  localStorage.setItem(mossKey(PROFILE), checkedElsewhere);
  buttonNamed(openDialog(), "Reset").dispatch("click");
  await settled();
  assert.match(withClass(openDialog(), "moss-dialog-status")[0].textContent, /has changed since this list was made, so nothing was reset/);
  assert.equal(localStorage.getItem(mossKey(PROFILE)), checkedElsewhere);
});

test("with everything checked off the pop-up says so and has nothing to copy", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage(mossWith(planFortnight(champion, THURSDAY), [0, 1, 2].map((index) => ["Events", index])));
  buttonNamed(drawPage(champion).container, "Reset events").dispatch("click");
  assert.match(openDialog().textContent, /Everything was checked off/);
  assert.deepEqual(withTag(openDialog(), "button").map((node) => node.textContent), ["Cancel", "Reset"]);
});

test("the pop-up of a stale moss lists under the dates of the fortnight it is from, and under day numbers with no dates", async () => {
  const { champion } = await keepsOf(inventedTabs());
  const plan = planFortnight(champion, THURSDAY);
  openPage({ ...mossWith(plan, [["Tasks", 0]]), fortnightStart: "2026-12-06" });
  buttonNamed(drawPage(champion).container, "Reset fortnight").dispatch("click");
  assert.equal(withTag(openDialog(), "h3")[0].textContent, "Not checked off, fortnight of December 6");
  assert.equal(withTag(openDialog(), "h4")[0].textContent, "Monday, December 7");
  buttonNamed(openDialog(), "Reset").dispatch("click");
  await settled();
  assert.equal(storedMoss(PROFILE).moss.fortnightStart, "2026-12-20");

  openPage();
  const undated = { ...champion, stones: champion.stones.filter((stone) => stone.meta.stone !== "foe-kiss") };
  buttonNamed(drawPage(undated).container, "Reset tasks").dispatch("click");
  assert.equal(withTag(openDialog(), "h3")[0].textContent, "Not checked off");
  assert.equal(withTag(openDialog(), "h4")[0].textContent, "Day 1");
});

test("a fort that lays its slab out another way has its boxes too", async () => {
  for (const layout of [inventedTabsMoved, inventedTabsAllMoved]) {
    const { champion } = await keepsOf(layout());
    openPage();
    const { container } = drawPage(champion);
    for (const tab of LISTED_TABS) buttonNamed(container, `All 14 days of ${tab}`).dispatch("click");
    assert.equal(boxesIn(container).length, 7 + 3);
    assert.equal(boxesIn(drawPage(champion, { shownKey: 3 }).container).length, 1);
  }
});

// ----- temporary tasks and events -----

/** A moss of the fortnight that starts on `fortnightStart`, holding `items`, numbered from 1. */
const mossHolding = (fortnightStart, ...items) => items.reduce((moss, item) => withTemporary(moss, item).moss, { ...emptyMoss(), fortnightStart });
const parcel = { kind: "task", date: "2026-12-24", description: "Post the parcel", subject: "Garden" };
const dentist = { kind: "event", date: "2026-12-24", description: "Dentist", start: "14:30", end: "15:00" };
const temporaryNow = () => storedMoss(PROFILE).moss.temporary;
const buttonStarting = (root, words) => withTag(root, "button").find((node) => node.textContent.startsWith(words));
const outsideOf = (root) => withClass(root, "moss-outside").map((section) => withTag(section, "li").map((item) => withTag(item, "label")[0].textContent.trim()));
const field = (name) => withTag(openDialog(), "input").find((input) => input.id === `mossTemporary-${name}`);

/** Type into the open form's fields and press Save. */
async function save(values) {
  for (const [name, value] of Object.entries(values)) field(name).value = value;
  withTag(openDialog(), "form")[0].dispatch("submit");
  await settled();
}

async function answer(name) {
  buttonNamed(openDialog(), name).dispatch("click");
  await settled();
}

/** The invented household with thirteen weeks of winter: 2027-03-21 to 2027-03-27 is a transition week,
 *  after the fortnight of 2027-03-07 and before that of 2027-03-28. */
function tabsWithATransitionWeek() {
  const tabs = inventedTabs();
  const seasons = rowsOf(tabs, SEASONS_TAB);
  seasons[1][1] = "After Christmas";
  seasons[2][1] = "Easter";
  return tabs;
}

test("a temporary one is listed and counted on its day, whichever side of Greenwich the visitor is", async () => {
  const { champion } = await keepsOf(inventedTabs());
  const zone = process.env.TZ;
  try {
    for (const timeZone of ["America/Phoenix", "UTC", "Pacific/Auckland"]) {
      process.env.TZ = timeZone;
      const moss = mossHolding("2026-12-20", { ...parcel, date: "2026-12-20" }, { ...parcel, date: "2027-01-02" }, { ...parcel, date: "2026-12-19" }, { ...parcel, date: "2027-01-03" });
      const plan = planFortnight(champion, new Date(2026, 11, 24, 18, 30), moss);
      const idsOn = (dayKey) => plan.listOn("Tasks", dayKey).filter((entry) => entry.kind === "temporary").map((entry) => entry.item.id);
      assert.deepEqual([idsOn(1), idsOn(14)], [[1], [2]], timeZone);
      assert.deepEqual(plan.outsideTheseDays("Tasks").map((entry) => entry.item.id), [3, 4], timeZone);
      assert.deepEqual(plan.leftOn("Tasks", 1), { left: 2, all: 2 });
      assert.deepEqual([plan.mossFortnight, plan.mossIsStale], ["2026-12-20", false], "a moss of the fortnight showing is not stale, whatever it holds");
      assert.equal(planFortnight(champion, new Date(2026, 11, 24, 18, 30), { ...moss, fortnightStart: "2026-12-06" }).mossIsStale, true);
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("a temporary one is drawn on its day on every path, says it is temporary, and is checked off where it stands", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage(mossHolding("2026-12-20", parcel, dentist, { ...dentist, end: null }, { ...dentist, start: null, end: null }));
  const events = ["14:30 to 15:00 Dentist temporary", "14:30 Dentist temporary", "Dentist temporary"];

  const day = drawPage(champion, { shownKey: 5 });
  assert.deepEqual(boxesIn(day.container).map(boxName), ["Water the tomatoes (AV)", "Post the parcel temporary", ...events]);
  assert.equal(withTag(day.container, "table").length, 0, "a day with only temporary events has no table");
  assert.deepEqual(withClass(day.container, "fortnight-task-group").map((group) => withTag(group, "h4")[0].textContent), ["Garden"], "both tasks stand under Garden, the one subject");
  assert.deepEqual(withClass(day.container, "fortnight-count-number").map((node) => node.textContent), ["2 of 2", "3 of 3"]);
  assert.equal(withClass(day.container, "fortnight-tally")[4].textContent, "3 of 3 events, 2 of 2 tasks");

  const agenda = drawPage(champion);
  assert.deepEqual(boxesIn(agenda.container).map(boxName), boxesIn(day.container).map(boxName));
  for (const tab of LISTED_TABS) buttonNamed(agenda.container, `All 14 days of ${tab}`).dispatch("click");
  assert.equal(boxesIn(agenda.container).length, 7 + 3 + 4);
  assert.equal(withTag(agenda.container, "table").length, 1);
  assert.ok(boxesIn(agenda.container).map(boxName).includes("14:30 Dentist, Thursday, December 24 temporary"));
  assert.ok(boxesIn(agenda.container).map(boxName).includes("Post the parcel, Thursday, December 24 temporary"));
  const names = withTag(agenda.container, "button").map((node) => node.textContent).filter((name) => /^(Change|Erase)/.test(name));
  assert.equal(names.length, 8);
  assert.equal(new Set(names).size, 8);

  const box = boxesIn(agenda.container).find((candidate) => boxName(candidate).startsWith("Post the parcel"));
  await press(box, true);
  assert.equal(agenda.timesDrawn, 1, "a check draws nothing again");
  assert.equal(document.activeElement, box);
  assert.equal(agenda.status.textContent, "Checked off: Post the parcel");
  assert.equal(temporaryNow()[0].done, true);
  assert.deepEqual(markedNames(agenda.container), ["LI"]);
  assert.equal(withClass(agenda.container, "fortnight-count-number")[0].textContent, "1 of 2");
  await press(box, false);
  assert.equal(temporaryNow()[0].done, false);
  localStorage.refuses = true;
  await press(box, true);
  assert.equal(box.checked, false);
  assert.match(agenda.status.textContent, /would not store that/);
});

test("the same event twice on a day has two boxes and four buttons, no two of one name", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage(mossHolding("2026-12-20", dentist, dentist));
  const { container } = drawPage(champion, { shownKey: 5 });
  assert.deepEqual(boxesIn(container).slice(1).map(boxName), ["14:30 to 15:00 Dentist, 1 of 2 temporary", "14:30 to 15:00 Dentist, 2 of 2 temporary"]);
  const names = withTag(container, "button").map((node) => node.textContent);
  assert.equal(new Set(names).size, names.length);
});

test("a day whose slab rows are none, or are all off the screen, still lists its temporary ones", async () => {
  const empty = inventedTabs();
  for (const tab of LISTED_TABS) rowsOf(empty, tab).length = 1;
  openPage(mossHolding("2026-12-20", parcel, dentist));
  const { champion } = await keepsOf(empty);
  for (const shownKey of [null, 5]) {
    const { container } = drawPage(champion, { shownKey });
    assert.equal(boxesIn(container).length, 2);
    for (const name of ["Reset tasks", "Reset events"]) assert.ok(buttonNamed(container, name) !== undefined, name);
  }
  const { champion: starred } = await keepsOf(inventedTabs());
  const stone = starred.stones.find((candidate) => candidate.meta.stone === "fort-knight");
  stone.starred = { ...stone.starred, Tasks: [...stone.headers.Tasks] };
  for (const shownKey of [null, 5]) {
    const { container } = drawPage(starred, { shownKey });
    assert.match(container.textContent, /marked with ! in the slab, so none of it is shown here/);
    assert.ok(boxesIn(container).map(boxName).includes("Post the parcel temporary"));
  }
});

test("the temporary ones of a tab marked with ! are the Hidden options page's to list, and the tab's panel says so", async () => {
  const tabs = inventedTabs();
  tabs.find((entry) => entry.tab === "Tasks").tab = "Tasks!";
  const { champion } = await keepsOf(tabs);
  const later = { ...parcel, date: "2027-01-05" };
  openPage(mossHolding("2026-12-20", later, parcel, dentist));
  const { plan, container } = drawPage(champion);
  assert.deepEqual(plan.temporaryOffScreen("Tasks").map((entry) => [entry.kind, entry.tab, entry.item.date]), [["temporary", "Tasks", parcel.date], ["temporary", "Tasks", "2027-01-05"]]);
  assert.deepEqual(plan.temporaryOffScreen("Events"), [], "a tab on the screen lists its own");
  assert.deepEqual([plan.listOfAll("Tasks"), plan.outsideTheseDays("Tasks")], [[], []]);
  const [link] = withTag(container, "a").filter((node) => node.textContent === "Hidden options page");
  assert.match(link.href, /fortknight\/hidden\/options\/$/);
  assert.match(link.parent.textContent, /^Your temporary tasks are listed on the Hidden options page\.$/);

  openPage();
  assert.equal(withTag(drawPage(champion).container, "a").filter((node) => node.textContent === "Hidden options page").length, 0, "with none, nothing is said of them");
});

test("a tab with no rows of the slab's does not call itself empty above its temporary ones", async () => {
  const empty = inventedTabs();
  for (const tab of LISTED_TABS) rowsOf(empty, tab).length = 1;
  const { champion } = await keepsOf(empty);
  openPage();
  assert.match(drawPage(champion).container.textContent, /The Tasks tab is empty/);
  openPage(mossHolding("2026-12-20", { ...parcel, date: "2027-01-05" }));
  const { container } = drawPage(champion);
  assert.doesNotMatch(container.textContent, /The Tasks tab is empty/);
  assert.match(container.textContent, /The Events tab is empty/);
});

test("drawing a page's lists again leaves one listener for the screen's width, not one a drawing", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage();
  const plan = planFortnight(champion, THURSDAY);
  // A browser hands out a new watcher each time it is asked, and a listener comes off only the one it is on.
  const watchers = [];
  const newWatcher = () => {
    const listeners = new Set();
    const watcher = { matches: false, listeners, addEventListener: (type, listener) => listeners.add(listener), removeEventListener: (type, listener) => listeners.delete(listener) };
    watchers.push(watcher);
    return watcher;
  };
  const listening = { get size() { return watchers.reduce((count, watcher) => count + watcher.listeners.size, 0); } };
  const matchMedia = window.matchMedia;
  window.matchMedia = newWatcher;
  try {
    const container = document.createElement("div");
    for (let drawing = 0; drawing < 3; drawing += 1) drawFortnight(container, plan, { shownKey: 3, level: 2 });
    assert.equal(listening.size, 1);
  } finally {
    window.matchMedia = matchMedia;
  }
});

test("one dated in a later fortnight, or with a mistyped year, is under Dated outside, and moves onto its day", async () => {
  const { champion } = await keepsOf(inventedTabs());
  const later = { ...parcel, date: "2027-01-05" };
  const mistyped = { ...dentist, date: "2206-12-24" };
  openPage(mossHolding("2026-12-20", later, mistyped));
  for (const shownKey of [null, 5]) {
    const { container } = drawPage(champion, { shownKey });
    assert.deepEqual(withClass(container, "moss-outside").map((section) => section.children[0].textContent), ["Dated outside these fourteen days", "Dated outside these fourteen days"]);
    assert.deepEqual(outsideOf(container), [["Post the parcel (Garden), Tuesday, January 5, 2027 temporary"], ["14:30 to 15:00 Dentist, Wednesday, December 24, 2206 temporary"]]);
    assert.equal(withClass(container, "fortnight-count-number")[0].textContent, "1 of 1", "it is in no day's count");
    assert.ok(buttonStarting(container, "Change the temporary event 14:30 to 15:00 Dentist, Wednesday, December 24, 2206") !== undefined);
  }
  const { container, plan } = drawPage(champion, { now: new Date(2027, 0, 5, 9), shownKey: 3 });
  assert.equal(plan.currentStart, "2027-01-03");
  assert.equal(plan.mossIsStale, false);
  assert.ok(boxesIn(container).map(boxName).includes("Post the parcel temporary"));
  assert.deepEqual(outsideOf(container).length, 1, "a section with nothing in it is not drawn");
});

test("a transition week: one typed in it is dated outside, and once left over Reset fortnight erases it", async () => {
  const { champion } = await keepsOf(tabsWithATransitionWeek());
  const inTheWeek = new Date(2027, 2, 24, 9);
  openPage();
  const during = drawPage(champion, { now: inTheWeek });
  assert.deepEqual([during.plan.todayKey, during.plan.currentStart], [null, "2027-03-28"]);
  buttonNamed(during.container, "Add a temporary task").dispatch("click");
  assert.equal(field("date").value, "2027-03-24", "no day is shown, so the form opens on today");
  await save({ description: "Return the ladder" });
  assert.deepEqual(outsideOf(during.container), [["Return the ladder, Wednesday, March 24, 2027 temporary"]]);
  assert.equal(during.plan.mossIsStale, false);

  // The moss of the fortnight before that week, once the next one shows.
  openPage(mossHolding("2027-03-07", { ...parcel, date: "2027-03-24", subject: null }, { ...parcel, date: "2027-03-30" }));
  const after = drawPage(champion, { now: new Date(2027, 2, 29, 9) });
  assert.equal(after.plan.mossIsStale, true);
  const [note] = withClass(after.container, "moss-stale");
  assert.equal(note.hidden, false);
  assert.match(note.textContent, /^This moss is from the fortnight of March 7\. Temporary tasks and events dated before this fortnight are still listed\./);
  buttonNamed(note, "Reset fortnight").dispatch("click");
  const items = withTag(withClass(openDialog(), "moss-not-done")[0], "li").map((item) => item.textContent);
  assert.ok(items.includes("Post the parcel, temporary"));
  assert.ok(!items.includes("Post the parcel (Garden), temporary"), "one it does not erase is left out");
  assert.ok(withTag(openDialog(), "h4").some((node) => node.textContent === "Wednesday, March 24, 2027"));
  assert.match(openDialog().textContent, /Reset takes off no checks and erases 1 temporary task or event\./);
  await answer("Reset");
  assert.deepEqual(temporaryNow().map((item) => item.date), ["2027-03-30"]);
  assert.equal(storedMoss(PROFILE).moss.fortnightStart, "2027-03-28");
  assert.equal(withClass(after.container, "moss-stale")[0].hidden, true);
  assert.ok(document.activeElement.isConnected);
  assert.equal(document.activeElement.textContent, "Reset fortnight", "the one that is still on the page");
  assert.match(after.status.textContent, /The fortnight was reset/);
});

test("with no dates every temporary one is dated outside, and Reset fortnight erases up to today", async () => {
  const { champion } = await keepsOf(inventedTabs());
  const undated = { ...champion, stones: champion.stones.filter((stone) => stone.meta.stone !== "foe-kiss") };
  openPage(mossHolding(null, parcel, { ...parcel, date: "2026-12-25" }));
  const { plan, container } = drawPage(undated);
  assert.deepEqual([plan.outsideTheseDays("Tasks").length, plan.listOfAll("Tasks").length, plan.mossIsStale], [2, 7, false]);
  assert.equal(outsideOf(container)[0].length, 2);
  buttonNamed(container, "Reset fortnight").dispatch("click");
  const days = withTag(openDialog(), "h4").map((node) => node.textContent);
  assert.equal(days[0], "Day 1");
  assert.equal(days.at(-1), "Thursday, December 24, 2026");
  await answer("Reset");
  assert.deepEqual(temporaryNow().map((item) => item.date), ["2026-12-25"]);
});

test("the form opens on the day shown, says each refusal beside its field, and saves what was left empty as null", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage();
  const page = drawPage(champion, { shownKey: 3 });
  buttonNamed(page.container, "Add a temporary event").dispatch("click");
  assert.equal(withTag(openDialog(), "h2")[0].textContent, "Add a temporary event");
  assert.deepEqual(withTag(openDialog(), "label").map((node) => node.textContent), ["Date", "Description", "Start", "End"]);
  assert.deepEqual(withTag(openDialog(), "button").map((node) => node.textContent), ["Cancel", "Save"]);
  assert.deepEqual([field("date").value, field("date").required, field("description").required, field("start").required], ["2026-12-22", true, true, false]);
  for (const [values, name, says] of [
    [{ date: "" }, "date", /needs a real date/],
    [{ date: "2026-12-22", description: "  " }, "description", /needs a description/],
    [{ description: "Dentist", end: "15:00" }, "start", /needs a start time/],
    [{ start: "15:30" }, "end", /cannot be before its start time/],
  ]) {
    await save(values);
    const input = field(name);
    const refusal = withClass(openDialog(), "row-editor-refusal").find((node) => node.id === input.getAttribute("aria-describedby"));
    assert.match(refusal.textContent, says);
    assert.equal(refusal.hidden, false);
    assert.equal(input.getAttribute("aria-invalid"), "true");
    assert.ok(document.activeElement === input, name);
    assert.equal(withTag(openDialog(), "input").filter((other) => other.getAttribute("aria-invalid") !== null).length, 1);
    assert.equal(localStorage.getItem(mossKey(PROFILE)), null, "nothing is saved");
  }
  field("end").validity = { badInput: true };
  await save({ end: "" });
  assert.ok(document.activeElement === field("end"), "a half-typed time is not saved as no time");
  field("end").validity = { badInput: false };
  await save({ end: "" });
  assert.equal(openDialog(), undefined);
  assert.deepEqual(temporaryNow(), [{ id: 1, kind: "event", date: "2026-12-22", description: "Dentist", start: "15:30", end: null, done: false }]);
});

test("after an add, a change and an erase the list is drawn again with focus on its heading", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage();
  const page = drawPage(champion);
  buttonNamed(page.container, "All 14 days of Tasks").dispatch("click");
  const isOnTheHeading = () => document.activeElement.id === "tab-Tasks" && document.activeElement.isConnected;
  buttonNamed(page.container, "Add a temporary task").dispatch("click");
  await save({ date: "2026-12-26", description: " Post the parcel ", subject: "" });
  assert.ok(isOnTheHeading());
  assert.equal(page.status.textContent, "Added the temporary task Post the parcel, Saturday, December 26.");
  assert.equal(storedMoss(PROFILE).moss.fortnightStart, "2026-12-20");
  assert.equal(buttonNamed(page.container, "All 14 days of Tasks").getAttribute("aria-pressed"), "true");
  assert.equal(boxesIn(page.container).filter((box) => boxName(box) === "Post the parcel, Saturday, December 26 temporary").length, 1);
  assert.equal(withClass(page.container, "fortnight-tally")[6].textContent, "0 events, 1 of 1 task");

  buttonNamed(page.container, "Add a temporary task").dispatch("click");
  await save({ date: "2026-12-26", description: "Post the parcel" });
  assert.match(withClass(openDialog(), "row-editor-refusal").find((node) => !node.hidden).textContent, /already a temporary task that says that/);
  await answer("Cancel");
  assert.equal(temporaryNow().length, 1);

  // The slab's own task of a day is refused too, and the same words on another day are not.
  buttonNamed(page.container, "Add a temporary task").dispatch("click");
  await save({ date: "2026-12-24", description: "Water the tomatoes", subject: "Garden" });
  assert.match(withClass(openDialog(), "row-editor-refusal").find((node) => !node.hidden).textContent, /The slab already has a task that says that on that day/);
  assert.equal(document.activeElement, field("description"));
  await save({ date: "2026-12-25", description: "Water the tomatoes", subject: "Garden" });
  assert.equal(temporaryNow().length, 2);
  buttonStarting(page.container, "Erase the temporary task Water the tomatoes").dispatch("click");
  await answer("Erase");
  assert.equal(temporaryNow().length, 1);

  await press(boxesIn(page.container).find((box) => boxName(box).startsWith("Post the parcel")), true);
  buttonStarting(page.container, "Change the temporary task Post the parcel").dispatch("click");
  assert.deepEqual([field("date").value, field("description").value, field("subject").value], ["2026-12-26", "Post the parcel", ""]);
  await save({ date: "2027-01-09", subject: "Errands" });
  assert.ok(isOnTheHeading());
  assert.match(page.status.textContent, /^Changed the temporary task Post the parcel \(Errands\), Saturday, January 9, 2027/);
  assert.deepEqual(temporaryNow(), [{ id: 1, kind: "task", date: "2027-01-09", description: "Post the parcel", subject: "Errands", done: true }]);

  buttonStarting(page.container, "Erase the temporary task Post the parcel").dispatch("click");
  assert.equal(document.activeElement.textContent, "Cancel");
  await answer("Cancel");
  assert.equal(temporaryNow().length, 1);
  buttonStarting(page.container, "Erase the temporary task Post the parcel").dispatch("click");
  await answer("Erase");
  assert.deepEqual(temporaryNow(), []);
  assert.ok(isOnTheHeading());
  assert.match(page.status.textContent, /^Erased the temporary task/);
  assert.equal(outsideOf(page.container).length, 0);
});

test("a write the browser refuses leaves the form open with what was typed, and says why", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage();
  const page = drawPage(champion);
  buttonNamed(page.container, "Add a temporary task").dispatch("click");
  localStorage.refuses = true;
  await save({ description: "Post the parcel" });
  assert.match(withClass(openDialog(), "moss-dialog-status")[0].textContent, /would not store that/);
  assert.equal(field("description").value, "Post the parcel");
  assert.equal(page.timesDrawn, 1);
});

test("a stale moss is said above the lists on every page that draws them, with its reset", async () => {
  const { champion } = await keepsOf(inventedTabs());
  const stale = { ...mossWith(planFortnight(champion, THURSDAY), [["Tasks", 0]]), fortnightStart: "2026-12-06" };
  for (const shownKey of [null, 5]) {
    openPage(stale);
    const { container } = drawPage(champion, { shownKey });
    const [note] = withClass(container, "moss-stale");
    assert.equal(note.hidden, false);
    assert.match(note.textContent, /^This moss is from the fortnight of December 6\. What was checked off then is still showing\./);
    buttonNamed(note, "Reset fortnight").dispatch("click");
    await answer("Reset");
    assert.equal(note.hidden, true);
    assert.equal(document.activeElement.isConnected && document.activeElement.closest("[hidden]") === null, true);
    assert.equal(document.activeElement.textContent, shownKey === null ? "Reset fortnight" : "Tasks");
  }
  openPage(mossWith(planFortnight(champion, THURSDAY), [["Tasks", 0]]));
  assert.equal(withClass(drawPage(champion).container, "moss-stale")[0].hidden, true);
});

test("a reset lists the temporary ones it reaches: up to the last day while the moss is of the fortnight showing, and before the first once it is stale", async () => {
  const { champion } = await keepsOf(inventedTabs());
  const items = [{ ...dentist, date: "2026-12-10" }, parcel, { ...parcel, description: "Done already" }, { ...parcel, date: "2027-01-05" }];
  const holding = (fortnightStart) => {
    const moss = mossHolding(fortnightStart, ...items);
    moss.temporary[2].done = true;
    return moss;
  };
  const listed = () => withTag(withClass(openDialog(), "moss-not-done")[0], "li").map((node) => node.textContent).filter((name) => name.endsWith(", temporary"));
  const dayOf = (name) => {
    const nodes = withClass(openDialog(), "moss-not-done")[0].children;
    return nodes[nodes.findIndex((node) => node.textContent.includes(name)) - 1].textContent;
  };

  openPage(holding("2026-12-20"));
  let page = drawPage(champion);
  buttonNamed(page.container, "Reset fortnight").dispatch("click");
  assert.deepEqual(listed(), ["14:30 to 15:00 Dentist, temporary", "Post the parcel (Garden), temporary"]);
  assert.equal(dayOf("Dentist"), "Thursday, December 10, 2026");
  assert.equal(dayOf("Post the parcel"), "Thursday, December 24");
  assert.match(openDialog().textContent, /Reset takes off 1 check and erases 3 temporary tasks and events\./);
  await answer("Reset");
  assert.deepEqual(temporaryNow().map((item) => item.date), ["2027-01-05"]);

  openPage(holding("2026-12-06"));
  page = drawPage(champion);
  buttonNamed(page.container, "Reset fortnight").dispatch("click");
  assert.deepEqual(listed(), ["14:30 to 15:00 Dentist, temporary"]);
  assert.equal(dayOf("Dentist"), "Thursday, December 10", "a day of the fortnight the moss is from");
  await answer("Reset");
  assert.deepEqual(temporaryNow().map((item) => item.date), ["2026-12-24", "2026-12-24", "2027-01-05"]);

  openPage(holding("2026-12-20"));
  page = drawPage(champion);
  buttonNamed(page.container, "Reset tasks").dispatch("click");
  assert.deepEqual(listed(), ["Post the parcel (Garden), temporary"]);
  await answer("Reset");
  assert.deepEqual(temporaryNow().map((item) => item.done), [false, false, false, false], "Reset tasks erases none");
  assert.equal(page.timesDrawn, 1);
});

test("one added in another tab waits for the form open here, and is then drawn with nothing typed lost", async () => {
  const { champion } = await keepsOf(inventedTabs());
  openPage();
  const page = drawPage(champion);
  buttonNamed(page.container, "Add a temporary task").dispatch("click");
  field("description").value = "Half typed";
  const typedIn = field("description");
  localStorage.setItem(mossKey(PROFILE), JSON.stringify(mossHolding("2026-12-20", dentist)));
  window.dispatch("storage", { key: mossKey(PROFILE) });
  assert.equal(page.timesDrawn, 1);
  assert.ok(field("description") === typedIn);
  assert.equal(typedIn.value, "Half typed");
  await answer("Cancel");
  assert.equal(page.timesDrawn, 2);
  assert.ok(boxesIn(page.container).map(boxName).includes("14:30 to 15:00 Dentist temporary"));

  // With no pop-up open it is drawn at once, and focus stays on the control that had it.
  const box = boxesIn(page.container)[0];
  box.focus();
  localStorage.setItem(mossKey(PROFILE), JSON.stringify(mossHolding("2026-12-20", dentist, parcel)));
  window.dispatch("storage", { key: mossKey(PROFILE) });
  assert.equal(page.timesDrawn, 3);
  assert.ok(document.activeElement === boxesIn(page.container)[0] && document.activeElement !== box);
  buttonStarting(page.container, "Erase the temporary task").focus();
  localStorage.setItem(mossKey(PROFILE), JSON.stringify(mossHolding("2026-12-20", dentist)));
  window.dispatch("storage", { key: mossKey(PROFILE) });
  assert.equal(document.activeElement.id, "tab-Tasks", "the button is gone, so the heading of its list takes focus");
});
