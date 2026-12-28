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
import { INSPECTION_HEADER } from "../slab/contract.js";
import { element, profilesLine, renderSavedRemovals, renderTabTable, savedTag } from "./keep-view.js";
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

function dayTile(plan, day, shownKey) {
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
  const tally = [...listedTabs(plan)].reverse().map((tab) => counted(plan.rowsOn(tab, dayKey).length, tab.toLowerCase().slice(0, -1)));
  if (tally.length > 0) tile.appendChild(element("span", "fortnight-tally", tally.join(", ")));
  return tile;
}

function weekStrip(plan, days, label, shownKey) {
  const strip = element("nav", "fortnight-week");
  strip.setAttribute("aria-label", label);
  const list = element("ol");
  for (const day of days) {
    const item = element("li");
    item.appendChild(dayTile(plan, day, shownKey));
    list.appendChild(item);
  }
  strip.appendChild(list);
  return strip;
}

/** A count in a circle, linking down to the list it counts. */
function countLink(count, label, targetId) {
  const link = element("a", "fortnight-count");
  link.href = `#${targetId}`;
  link.append(element("span", "fortnight-count-number", String(count)), element("span", "fortnight-count-label", label));
  return link;
}

/** The card of one day: its weekday and date, its marks, a count of each list in `lists` that links
 *  down to it, and the periods the day falls in. */
function drawDayCard(plan, day, level, lists, idOnThisPage) {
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
  const dayType = [plan.shown(plan.daysTab, day, "MEAL/TASK"), plan.shown(plan.daysTab, day, "Day Type")].filter((part) => part !== null);
  if (dayType.length > 0) marks.push(dayType.join(" "));
  const facts = element("div", "fortnight-card-facts");
  facts.appendChild(element("p", "fortnight-card-marks", marks.filter((mark) => mark !== null).join(" · ")));

  const inspection = plan.shown(plan.daysTab, day, INSPECTION_HEADER);
  if (inspection !== null) facts.appendChild(element("p", "fortnight-card-inspection", `7:30 AM inspection: ${inspection}`));

  const counts = element("p", "fortnight-counts");
  for (const list of lists) counts.appendChild(countLink(list.rows.length, list.tab, list.id));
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

/** The columns of `Tasks` a task's line is made of, and the one the page already says another way. */
const TASK_COLUMNS_SAID = ["Day Key", "Subject", "Description", "Category"];

/** A day's tasks, gathered under their subjects side by side, the way a wall board lists them. A
 *  column of the fort's own follows its task under its header. */
export function drawTaskGroups(plan, rows, level) {
  const ownHeaders = headersOfRows(rows, plan.headers.Tasks).filter((header) => !TASK_COLUMNS_SAID.includes(header));
  const groups = new Map();
  for (const row of rows) {
    const subject = plan.shown("Tasks", row, "Subject");
    const said = [plan.shown("Tasks", row, "Description"), plan.shown("Tasks", row, "Category")].filter((part) => part !== null);
    // A row may be all columns of the fort's own: another person's task, of which this keep was given
    // only those.
    for (const header of ownHeaders) {
      const value = plan.shown("Tasks", row, header);
      if (value !== null) said.push(`${header}: ${value}`);
    }
    if (said.length === 0) continue;
    const key = subject === null ? "" : String(subject);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ said, row });
  }
  if (groups.size === 0) return null;
  const wrapper = element("div", "fortnight-task-groups");
  for (const [subject, tasks] of groups) {
    const group = element("section", "fortnight-task-group");
    // One group with no subject is simply the list; a heading is only needed to tell groups apart.
    if (subject !== "" || groups.size > 1) group.appendChild(heading(level, subject === "" ? "No subject" : subject));
    const list = element("ul");
    for (const { said: [first, ...rest], row } of tasks) {
      const item = element("li", null, String(first));
      for (const more of rest) item.append(" ", element("span", "muted", `(${more})`));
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

function listSection(plan, list, dayKey, level) {
  const section = element("section", "panel");
  const title = heading(level, list.tab);
  title.id = list.id;
  // The count in the day's card links here, and a heading takes no focus of its own accord.
  title.tabIndex = -1;
  section.appendChild(title);
  const everyColumnStarred = `Every column of the ${list.tab} tab is marked with ! in the slab, so none of it is shown here.`;
  if (list.rows.length === 0) section.appendChild(element("p", "stone-note muted", `No ${list.tab.toLowerCase()} on day ${dayKey}.`));
  else if (list.tab === "Tasks") section.appendChild(drawTaskGroups(plan, list.rows, level + 1) ?? element("p", "stone-note muted", everyColumnStarred));
  else section.appendChild(renderTabTable(list.rows, { labelledBy: title.id, headers: plan.headers[list.tab], omit: ["Day Key"], starred: plan.starred[list.tab] }) ?? element("p", "stone-note muted", everyColumnStarred));
  const removals = renderSavedRemovals(plan.savedRemovals(list.tab).filter((row) => row["Day Key"] === dayKey), { headers: plan.headers[list.tab], omit: ["Day Key"], starred: plan.starred[list.tab] });
  if (removals !== null) section.appendChild(removals);
  return section;
}

/** Draw the fortnight into `container` with day `shownKey` in the card. `level` is the heading level of
 *  the card's title; the lists under it take the same level and a task's subject the one below.
 *  `agenda`, when given, goes under the card in place of the shown day's lists: `sections` are its
 *  nodes, `idOfTab(tab)` is the id of the heading a count in the card links down to, and `tabs` are
 *  the tabs it draws, so a link in the card to one of them goes down to it and not to this same
 *  page. An agenda stands as it is today, so the card counts into it only when the day shown is today. */
export function drawFortnight(container, plan, { shownKey: askedKey, level, agenda = null }) {
  // A keep someone edited by hand may lack the day asked for. The first day it has is shown instead:
  // a page that draws a keep never throws over one.
  const day = plan.days.find((row) => row["Day Key"] === askedKey) ?? plan.days[0];
  const shownKey = day["Day Key"];
  const idOfTab = agenda?.idOfTab ?? ((tab) => `day-${tab.toLowerCase()}`);
  const lists = listedTabs(plan).map((tab) => ({ tab, id: idOfTab(tab), rows: plan.rowsOn(tab, shownKey) }));
  const countedInCard = agenda === null || shownKey === plan.todayKey ? lists : [];

  const board = element("div", "fortnight-board");
  container.appendChild(board);
  if (plan.undatedReason !== null) board.appendChild(element("p", "stone-note muted", plan.undatedReason));
  if (plan.fortnight?.transitionFrom) {
    const ended = plan.seasonNameForThePage(plan.fortnight.transitionFrom) ?? "one season";
    const starting = plan.seasonNameForThePage(plan.fortnight.season) ?? "the next";
    board.appendChild(element("p", "stone-note", `This is a transition week: ${ended} has ended and ${starting} starts on ${LONG_DATE.format(plan.fortnight.season.startDate)}. These are the first fourteen days after it.`));
  }

  const weekOne = weekStrip(plan, plan.days.slice(0, DAYS_IN_A_WEEK), "Week one", shownKey);
  const weekTwo = weekStrip(plan, plan.days.slice(DAYS_IN_A_WEEK), "Week two", shownKey);
  const dayParts = element("div", "fortnight-day-parts");
  const idOnThisPage = (tab) => (agenda?.tabs?.includes(tab) ? idOfTab(tab) : null);
  dayParts.appendChild(drawDayCard(plan, day, level, countedInCard, idOnThisPage));
  const listParts = element("div", "fortnight-day-parts");
  listParts.append(...(agenda?.sections ?? lists.map((list) => listSection(plan, list, shownKey, level))));

  const weeks = element("div", "fortnight-weeks");
  weeks.appendChild(weekOne);
  board.append(weeks, dayParts, listParts);

  const fourteenAcross = window.matchMedia(FOURTEEN_ACROSS);
  const placeWeekTwo = () => {
    if (fourteenAcross.matches) weeks.appendChild(weekTwo);
    else board.insertBefore(weekTwo, listParts);
  };
  placeWeekTwo();
  fourteenAcross.addEventListener("change", placeWeekTwo);
}
