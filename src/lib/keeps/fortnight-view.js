// The fortnight, drawn: two weeks of day tiles, the card of the day shown, which names the periods that
// day falls in, and its tasks and events. The Overview draws today with it and a day's page draws that day, so
// the two pages cannot drift apart. Under today's card the Overview puts the Fort Knight stone's tabs
// in place of the day's lists.
//
// Everything is built with createElement and textContent, like the rest of a keep's drawing
// (keep-view.js). What to draw comes worked out from fortnight-plan.js.
//
// The second week sits under the day's card on a narrow screen, above the day's lists, and
// beside the first week on a wide one. It is moved in the document, not only on the screen, so the
// order a keyboard walks is the order the eye reads at every width.
import { facePath, stonePath } from "../faces.js";
import { formatIsoDate } from "../shared/fortknight-rules.js";
import { INSPECTION_HEADER } from "../slab/contract.js";
import { element, profilesLine, renderSavedRemovals, renderTabTable, savedTag, singularOf } from "./keep-view.js";
import { profilesCell } from "./saved-marks.js";
import { headersOfRows } from "./read-keep.js";
import { drawWheelPicture } from "./season-wheel.js";

const DAYS_IN_A_WEEK = 7;
const MILLISECONDS_PER_DAY = 86400000;
/** The tabs whose rows a day lists, in the order a day's page lists them. */
export const TABS_LISTED_BY_DAY = ["Tasks", "Events"];
/** Wide enough for fourteen tiles in one row. In em, so a browser set to larger text keeps two rows. */
const FOURTEEN_ACROSS = "(min-width: 62em)";

const formatter = (options) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options });
const WEEKDAY_NAME = formatter({ weekday: "long" });
const SHORT_DATE = formatter({ month: "short", day: "numeric" });
const LONG_DATE = formatter({ month: "long", day: "numeric" });
const DAY_OF_MONTH = formatter({ day: "numeric" });

/** A date as "Thursday, December 24". */
export function dateInWords(date) {
  return `${WEEKDAY_NAME.format(date)}, ${LONG_DATE.format(date)}`;
}

/** A date as "Tuesday, January 5, 2027", for one that may be in any year. */
export function dateWithItsYear(date) {
  return `${dateInWords(date)}, ${date.getUTCFullYear()}`;
}

/** A date as "December 24". */
export function monthAndDay(date) {
  return LONG_DATE.format(date);
}

/** A season's stretch as "Nov 1 to Dec 26": its first day to its last. */
export function spanInWords(season) {
  return `${SHORT_DATE.format(season.startDate)} to ${SHORT_DATE.format(new Date(season.endDate.getTime() - MILLISECONDS_PER_DAY))}`;
}

/** The tabs a day lists that this keep carries and its fort shows. */
function listedTabs(plan) {
  return TABS_LISTED_BY_DAY.filter((tab) => plan.tabs[tab] !== undefined && !plan.isOffScreen(tab));
}

/** Where a link to `tab` goes: the page of its stone, or the tab's own heading when `idOnThisPage(tab)`
 *  says this page draws it. */
function tabHref(plan, tab, idOnThisPage) {
  const id = idOnThisPage(tab);
  return id === null ? facePath("fortknight", stonePath(plan.stoneOfTab(tab).key)) : `#${id}`;
}

function counted(count, singular) {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

function heading(level, text, className) {
  return element(`h${level}`, className, text);
}

/** A day's weekday in full: from its date, or from the slab when the days have no dates. */
function weekdayOf(plan, day) {
  const date = plan.dateOf(day["Day Key"]);
  if (date !== null) return WEEKDAY_NAME.format(date);
  const written = plan.shown(plan.daysTab, day, "Weekday");
  return written === null ? null : String(written);
}

/** A day's tally of each list, the last list first. With a moss it says how many are left of how many,
 *  in figures for the eye and in words for the tile's name. */
function tallyOf(plan, dayKey, moss) {
  const tabs = [...listedTabs(plan)].reverse();
  if (tabs.length === 0) return [];
  const tally = element("span", "fortnight-tally");
  if (moss === null) {
    tally.textContent = tabs.map((tab) => counted(plan.leftOn(tab, dayKey).all, singularOf(tab).toLowerCase())).join(", ");
    return [tally];
  }
  tally.setAttribute("aria-hidden", "true");
  const inWords = element("span", "visually-hidden");
  tabs.forEach((tab, index) => {
    const separator = index === 0 ? "" : ", ";
    const noun = singularOf(tab).toLowerCase();
    tally.append(separator, moss.countFor(tab, dayKey), ` ${plan.leftOn(tab, dayKey).all === 1 ? noun : `${noun}s`}`);
    inWords.append(separator, moss.countInWordsFor(tab, dayKey));
  });
  return [inWords, tally];
}

function dayTile(plan, day, shownKey, moss) {
  const dayKey = day["Day Key"];
  const date = plan.dateOf(dayKey);
  const weekday = weekdayOf(plan, day);
  const isToday = plan.todayKey === dayKey;

  const tile = element("a", "panel fortnight-cell");
  tile.href = facePath("fortknight", `days/${dayKey}/`);
  if (dayKey === shownKey) tile.setAttribute("aria-current", "page");
  else if (isToday) tile.setAttribute("aria-current", "date");
  if (isToday) tile.classList.add("fortnight-cell-today");

  // The letter and the number are for the eye. The sentence beside them is the tile's name: it holds the
  // letter's whole word and says what the number counts.
  const letter = element("span", "fortnight-letter", weekday === null ? "" : weekday[0]);
  letter.setAttribute("aria-hidden", "true");
  const number = element("span", "fortnight-number", date === null ? String(dayKey) : DAY_OF_MONTH.format(date));
  number.setAttribute("aria-hidden", "true");
  const said = [weekday, date === null ? null : LONG_DATE.format(date), `Day ${dayKey}`, isToday ? "today" : null].filter((part) => part !== null);
  tile.append(letter, number, element("span", "visually-hidden", `${said.join(", ")}: `));
  tile.append(...tallyOf(plan, dayKey, moss));
  return tile;
}

function weekStrip(plan, days, label, shownKey, moss) {
  const strip = element("nav", "fortnight-week");
  strip.setAttribute("aria-label", label);
  const list = element("ol");
  for (const day of days) {
    const item = element("li");
    item.appendChild(dayTile(plan, day, shownKey, moss));
    list.appendChild(item);
  }
  strip.appendChild(list);
  return strip;
}

/** A count in a circle, linking down to the list it counts. `count` is a number or a node. */
function countLink(count, label, targetId) {
  const link = element("a", "fortnight-count");
  link.href = `#${targetId}`;
  const number = element("span", "fortnight-count-number");
  number.append(count);
  link.append(number, element("span", "fortnight-count-label", label));
  return link;
}

/** The card of one day: its weekday and date, its marks, a count of each list in `lists` that links
 *  down to it, and the periods the day falls in. */
function drawDayCard(plan, day, level, lists, idOnThisPage, moss) {
  const dayKey = day["Day Key"];
  const date = plan.dateOf(dayKey);
  const weekday = weekdayOf(plan, day);
  const card = element("section", "panel fortnight-card");

  const title = heading(level, null, "fortnight-card-title");
  title.id = "fortnightDay";
  title.appendChild(element("span", "fortnight-card-weekday", weekday ?? `Day ${dayKey}`));
  if (date !== null) title.append(" ", element("span", "fortnight-card-date", SHORT_DATE.format(date)));
  card.setAttribute("aria-labelledby", title.id);
  card.appendChild(title);

  const marks = [weekday === null ? null : `Day ${dayKey}`, plan.todayKey === dayKey ? "Today" : null];
  marks.push(plan.dayKindOf(day));
  const facts = element("div", "fortnight-card-facts");
  facts.appendChild(element("p", "fortnight-card-marks", marks.filter((mark) => mark !== null).join(" · ")));

  const inspection = plan.shown(plan.daysTab, day, INSPECTION_HEADER);
  if (inspection !== null) facts.appendChild(element("p", "fortnight-card-inspection", `7:30 AM inspection: ${inspection}`));

  const counts = element("p", "fortnight-counts");
  for (const list of lists) {
    const link = countLink(moss === null ? String(list.entries.length) : moss.countFor(list.tab, dayKey), list.tab, list.id);
    if (moss !== null) link.appendChild(element("span", "visually-hidden", " left to check off"));
    counts.appendChild(link);
  }
  if (lists.length > 0) facts.appendChild(counts);

  const body = element("div", "fortnight-card-body");
  body.appendChild(facts);
  const periods = periodLines(plan, day, idOnThisPage);
  if (periods !== null) body.appendChild(periods);
  card.appendChild(body);
  return card;
}

/** One period a day falls in, as a line: where it stands, its name, its stretch of time, and a link to
 *  the page of each tab kept by it, where the next period and all of them are. */
function periodLine(plan, when, name, span, tabs, idOnThisPage) {
  const line = element("p", "fortnight-card-period");
  line.append(element("span", "muted", `${when}: `), element("strong", null, name));
  if (span !== null) line.append(" ", span);
  for (const contract of tabs) {
    const link = element("a", null, contract.category);
    link.href = tabHref(plan, contract.tab, idOnThisPage);
    line.append(" · ", link);
  }
  return line;
}

/** The periods the shown day falls in: its season, said once with every tab kept by season, and the
 *  block of the day the clock is in, on today's card only. Null when there is none to name. */
function periodLines(plan, day, idOnThisPage) {
  const lines = element("div", "fortnight-card-periods");
  const dayKey = day["Day Key"];
  const isToday = plan.todayKey === dayKey;
  const date = plan.dateOf(dayKey);
  if (date !== null) {
    const seasons = new Map();
    for (const contract of plan.seasonTabs) {
      const [season] = plan.seasonPeriods(contract.tab, date);
      // A tab with no row for this day's own season has nothing to say about the day.
      if (season === undefined || !(season.startDate <= date && date < season.endDate)) continue;
      const key = season.name.trim().toLowerCase();
      if (!seasons.has(key)) seasons.set(key, { season, tabs: [] });
      seasons.get(key).tabs.push(contract);
    }
    for (const { season, tabs } of seasons.values()) lines.appendChild(periodLine(plan, isToday ? "Now" : "On this day", season.name, spanInWords(season), tabs, idOnThisPage));
  }
  if (isToday && plan.blockTab !== null) {
    const [block] = plan.blocksFromNow().blocks;
    if (block !== undefined) lines.appendChild(periodLine(plan, "Now", block.name, block.timeframe === null ? null : String(block.timeframe), [plan.blockTab], idOnThisPage));
  }
  return lines.children.length > 0 ? lines : null;
}

/** The wheel of the year in seasons, the season it is now first, or null when the year cannot be drawn. */
export function drawYearWheel(plan) {
  const seasons = plan.seasonsOfTheYear();
  if (seasons.length === 0) return null;
  return drawWheelPicture(seasons.map((season) => ({ name: season.name, size: season.endDate - season.startDate, span: spanInWords(season), emoji: plan.emojiOf(plan.seasonStartsTab, season.rows[0]) })), { whole: "year", part: "season" });
}

/** A day's tasks, entries of listOn (fortnight-plan.js), gathered under their subjects side by side, the way a wall
 *  board lists them. With a moss each has its box at the head of its line, and with `saysDay`, for a
 *  page that lists more than one day, each box's name ends with its day. Temporary ones are listed
 *  only for a page with a moss, whose controller draws them. */
export function drawTaskGroups(plan, entries, level, moss = null, { saysDay = false } = {}) {
  const groups = new Map();
  for (const entry of entries) {
    const subject = entry.kind === "temporary" ? entry.item.subject : plan.shown("Tasks", entry.row, "Subject");
    const key = subject === null ? "" : String(subject);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  if (groups.size === 0) return null;
  const wrapper = element("div", "fortnight-task-groups");
  for (const [subject, tasks] of groups) {
    const group = element("section", "fortnight-task-group");
    // One group with no subject is simply the list; a heading is only needed to tell groups apart.
    if (subject !== "" || groups.size > 1) group.appendChild(heading(level, subject === "" ? "No subject" : subject));
    const list = element("ul");
    // A list drawn without its bullets is no list to some screen readers unless its role says so.
    if (moss !== null) list.setAttribute("role", "list");
    for (const entry of tasks) {
      if (entry.kind === "temporary") {
        list.appendChild(moss.temporaryItem(entry, { day: saysDay ? "unseen" : null }));
        continue;
      }
      const { row } = entry;
      const [first, ...rest] = plan.taskLine(row);
      const item = element("li");
      const line = element("span", "fortnight-task-line", first);
      for (const more of rest) line.append(" ", element("span", "muted", `(${more})`));
      if (moss === null) item.appendChild(line);
      else {
        const label = element("label", "moss-task");
        label.append(moss.checkbox(entry), " ", line);
        if (saysDay) label.appendChild(element("span", "visually-hidden", `, ${moss.dayOf(entry)}`));
        item.append(label, " ", moss.doneWord(entry, item));
      }
      // Every column the change touched, the day and the subject included: a task that moved
      // is listed where it now is, and this says where the profile's slab has it.
      const was = headersOfRows([row], plan.headers.Tasks)
        .map((header) => [header, profilesCell(row, header, (plan.starred.Tasks ?? []).includes(header))])
        .filter(([, before]) => before !== undefined)
        .map(([header, before]) => `${header} ${before}`);
      const tag = savedTag(row, was.length > 0);
      if (tag !== null) {
        item.classList.add("saved-change");
        item.append(" ", tag);
        if (was.length > 0) item.appendChild(profilesLine(was.join("; "), row));
      }
      list.appendChild(item);
    }
    group.appendChild(list);
    wrapper.appendChild(group);
  }
  return wrapper;
}

/** Some of what `Tasks` or `Events` lists, entries of listOn or listOfAll: tasks under their subjects, whose
 *  headings take `level`, and events as a table named by `labelledBy` with the temporary ones in a list
 *  under it, since the table's columns are the fort's own. With `saysDay` the entries are of more than one
 *  day, and with `stacksOneRow` a table of one row is drawn as a list of header and value. Null when
 *  there is no column to draw, which there always is with a moss. */
export function drawListed(plan, tab, entries, { labelledBy, level, moss = null, saysDay = false, stacksOneRow = false }) {
  if (tab === "Tasks") return drawTaskGroups(plan, entries, level, moss, { saysDay });
  const rows = entries.filter((entry) => entry.kind === "row");
  const temporary = entries.filter((entry) => entry.kind === "temporary");
  const table = rows.length === 0 ? null : renderTabTable(rows.map((entry) => entry.row), {
    labelledBy, headers: plan.headers[tab], omit: saysDay ? [] : ["Day Key"], starred: plan.starred[tab], stacked: stacksOneRow && rows.length === 1, leading: moss?.doneColumn(tab, rows) ?? null,
  });
  if (temporary.length === 0) return table;
  const wrapper = element("div", "moss-events");
  if (table !== null) wrapper.appendChild(table);
  wrapper.appendChild(moss.temporaryList(tab, temporary, { day: saysDay ? "seen" : null }));
  return wrapper;
}

/** Everything `Tasks` or `Events` lists, with the boxes of `moss`. Each day's tasks are under a heading for
 *  the day, which takes `level`; a row of the events table says its day itself. */
export function drawListedOnAllDays(plan, tab, { labelledBy, level, moss }) {
  if (tab !== "Tasks") return drawListed(plan, tab, plan.listOfAll(tab), { labelledBy, level, moss, saysDay: true });
  const wrapper = element("div", "fortnight-task-days");
  for (const { dayKey, entries } of plan.listByDay(tab)) {
    const date = dayKey === null ? null : plan.dateOf(dayKey);
    const title = dayKey === null ? "No day of the fortnight" : date === null ? `Day ${dayKey}` : dateInWords(date);
    wrapper.append(heading(level, title), drawTaskGroups(plan, entries, level + 1, moss, { saysDay: true }));
  }
  return wrapper;
}

/** Whether a tab has rows and the fort keeps the whole of every one off the screen. */
export function showsNoRow(plan, tab) {
  return plan.markedRows(tab).length > 0 && !plan.listOfAll(tab).some((entry) => entry.kind === "row");
}

/** Whether a tab has anything with a box: on one of the days, or dated outside them. */
function hasSomethingToCheck(plan, tab) {
  return plan.listOfAll(tab).length + plan.outsideTheseDays(tab).length > 0;
}

/** What goes under the list of `Tasks` or `Events`: the button that adds a temporary one, dated
 *  `date` until the person says otherwise, the one that resets the tab where there is anything to check
 *  off, and the temporary ones dated outside the days, under a heading of `level`. */
export function underList(plan, tab, moss, { date, level }) {
  if (moss === null) return [];
  const actions = element("div", "button-row moss-list-actions");
  actions.appendChild(moss.addButton(tab, date));
  if (hasSomethingToCheck(plan, tab)) actions.appendChild(moss.resetButton(tab === "Tasks" ? "tasks" : "events"));
  return [actions, ...moss.outsideSection(tab, level)];
}

function listSection(plan, list, dayKey, level, moss) {
  const section = element("section", "panel");
  const title = heading(level, list.tab);
  title.id = list.id;
  // The count in the day's card links here, and a heading takes no focus of its own accord.
  title.tabIndex = -1;
  section.appendChild(title);
  moss?.isTheHeadingOf(list.tab, title);
  const everyColumnStarred = () => element("p", "stone-note muted", `Every column of the ${list.tab} tab is marked with ! in the slab, so none of it is shown here.`);
  if (showsNoRow(plan, list.tab)) section.appendChild(everyColumnStarred());
  else if (list.entries.length === 0) section.appendChild(element("p", "stone-note muted", `No ${list.tab.toLowerCase()} on day ${dayKey}.`));
  if (list.entries.length > 0) section.appendChild(drawListed(plan, list.tab, list.entries, { labelledBy: title.id, level: level + 1, moss }) ?? everyColumnStarred());
  const date = plan.dateOf(dayKey);
  section.append(...underList(plan, list.tab, moss, { date: date === null ? plan.todayText : formatIsoDate(date), level: level + 1 }));
  const removals = renderSavedRemovals(plan.savedRemovals(list.tab).filter((row) => row["Day Key"] === dayKey), { headers: plan.headers[list.tab], omit: ["Day Key"], starred: plan.starred[list.tab] });
  if (removals !== null) section.appendChild(removals);
  return section;
}

/** Draw the fortnight into `container` with day `shownKey` in the card. `level` is the heading level of
 *  the card's title; the lists under it take the same level and a task's subject the one below.
 *  `agenda`, when given, goes under the card in place of the shown day's lists: `sections` are its
 *  nodes, `idOfTab(tab)` is the id of the heading a count in the card links down to, and `tabs` are
 *  the tabs it draws, so a link in the card to one of them goes down to it and not to this same
 *  page. An agenda stands as it is today, so the card counts into it only when the day shown is today.
 *  `moss` is the page's controller (mossOnPage), which gives what is listed its boxes and its counts. */
/** For each container a fortnight is drawn in: what watches the screen's width for it, and what places
 *  its week two when that changes. The browser hands out a new watcher every time it is asked for one,
 *  so a listener can only be taken off the watcher it was put on. */
const weekTwoPlacers = new WeakMap();

export function drawFortnight(container, plan, { shownKey: askedKey, level, agenda = null, moss = null }) {
  // A keep someone edited by hand may lack the day asked for. The first day it has is shown instead:
  // a page that draws a keep never throws over one.
  const day = plan.days.find((row) => row["Day Key"] === askedKey) ?? plan.days[0];
  const shownKey = day["Day Key"];
  const idOfTab = agenda?.idOfTab ?? ((tab) => `day-${tab.toLowerCase()}`);
  const lists = listedTabs(plan).map((tab) => ({ tab, id: idOfTab(tab), entries: plan.listOn(tab, shownKey) }));
  const countedInCard = agenda === null || shownKey === plan.todayKey ? lists : [];

  const board = element("div", "fortnight-board");
  container.appendChild(board);
  if (plan.undatedReason !== null) board.appendChild(element("p", "stone-note muted", plan.undatedReason));
  if (plan.fortnight?.transitionFrom) {
    const ended = plan.seasonNameForThePage(plan.fortnight.transitionFrom) ?? "one season";
    const starting = plan.seasonNameForThePage(plan.fortnight.season) ?? "the next";
    board.appendChild(element("p", "stone-note", `This is a transition week: ${ended} has ended and ${starting} starts on ${LONG_DATE.format(plan.fortnight.season.startDate)}. These are the first fourteen days after it.`));
  }

  const weekOne = weekStrip(plan, plan.days.slice(0, DAYS_IN_A_WEEK), "Week one", shownKey, moss);
  const weekTwo = weekStrip(plan, plan.days.slice(DAYS_IN_A_WEEK), "Week two", shownKey, moss);
  const dayParts = element("div", "fortnight-day-parts");
  const idOnThisPage = (tab) => (agenda?.tabs?.includes(tab) ? idOfTab(tab) : null);
  dayParts.appendChild(drawDayCard(plan, day, level, countedInCard, idOnThisPage, moss));
  const listParts = element("div", "fortnight-day-parts");
  if (agenda !== null) listParts.append(...agenda.sections);
  else {
    if (moss !== null && lists.length > 0) listParts.append(...moss.notesAboveLists());
    listParts.append(...lists.map((list) => listSection(plan, list, shownKey, level, moss)));
  }
  if (moss !== null && agenda !== null && lists.some((list) => agenda.tabs.includes(list.tab) && hasSomethingToCheck(plan, list.tab))) {
    // In a panel, as the agenda's tabs are: a button's own colours are read against one.
    const foot = element("div", "panel fortnight-reset");
    foot.appendChild(moss.resetButton("fortnight"));
    listParts.appendChild(foot);
  }

  const weeks = element("div", "fortnight-weeks");
  weeks.appendChild(weekOne);
  board.append(weeks, dayParts, listParts);

  const fourteenAcross = window.matchMedia(FOURTEEN_ACROSS);
  const placeWeekTwo = () => {
    if (fourteenAcross.matches) weeks.appendChild(weekTwo);
    else board.insertBefore(weekTwo, listParts);
  };
  placeWeekTwo();
  // A page draws its lists again after every temporary one added or erased: the drawing before this
  // one stops listening, or each would keep its whole board alive.
  const earlier = weekTwoPlacers.get(container);
  earlier?.watcher.removeEventListener("change", earlier.place);
  weekTwoPlacers.set(container, { watcher: fourteenAcross, place: placeWeekTwo });
  fourteenAcross.addEventListener("change", placeWeekTwo);
}
