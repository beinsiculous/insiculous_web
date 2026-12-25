// The fortnight, drawn: two weeks of day tiles, the card of the day shown, the periods that day falls
// in, and its tasks and events. The Overview draws today with it and a day's page draws that day, so
// the two pages cannot drift apart.
//
// Everything is built with createElement and textContent, like the rest of a keep's drawing
// (keep-view.js). What to draw comes worked out from fortnight-plan.js.
//
// The second week sits under the day's card and periods on a narrow screen, above the day's lists, and
// beside the first week on a wide one. It is moved in the document, not only on the screen, so the
// order a keyboard walks is the order the eye reads at every width.
import { facePath, stonePath } from "../faces.js";
import { element, renderTabTable } from "./keep-view.js";
import { drawPeriod } from "./period-view.js";

const DAYS_IN_A_WEEK = 7;
/** Wide enough for fourteen tiles in one row. In em, so a browser set to larger text keeps two rows. */
const FOURTEEN_ACROSS = "(min-width: 62em)";

const formatter = (options) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options });
const WEEKDAY_NAME = formatter({ weekday: "long" });
const SHORT_DATE = formatter({ month: "short", day: "numeric" });
const LONG_DATE = formatter({ month: "long", day: "numeric" });
const DAY_OF_MONTH = formatter({ day: "numeric" });

export function shortDate(date) {
  return SHORT_DATE.format(date);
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
  const written = plan.shown("Operations", day, "Weekday");
  return written === null ? null : String(written);
}

function dayTile(plan, day, shownKey) {
  const dayKey = day["Day Key"];
  const date = plan.dateOf(dayKey);
  const weekday = weekdayOf(plan, day);
  const events = plan.rowsOn("Events", dayKey).length;
  const tasks = plan.rowsOn("Tasks", dayKey).length;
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
  tile.appendChild(element("span", "fortnight-tally", `${counted(events, "event")}, ${counted(tasks, "task")}`));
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

function dayCard(plan, day, level, lists) {
  const dayKey = day["Day Key"];
  const date = plan.dateOf(dayKey);
  const weekday = weekdayOf(plan, day);
  const card = element("section", "panel fortnight-card");

  const title = heading(level, null, "fortnight-card-title");
  title.id = "fortnightDay";
  title.appendChild(element("span", "fortnight-card-weekday", weekday ?? `Day ${dayKey}`));
  if (date !== null) title.append(" ", element("span", "fortnight-card-date", shortDate(date)));
  card.setAttribute("aria-labelledby", title.id);
  card.appendChild(title);

  const marks = [weekday === null ? null : `Day ${dayKey}`, plan.todayKey === dayKey ? "Today" : null];
  const dayType = [plan.shown("Operations", day, "MEAL/TASK"), plan.shown("Operations", day, "Day Type")].filter((part) => part !== null);
  if (dayType.length > 0) marks.push(dayType.join(" "));
  card.appendChild(element("p", "fortnight-card-marks", marks.filter((mark) => mark !== null).join(" · ")));

  const inspection = plan.shown("Operations", day, "7:30 AM Inspection");
  if (inspection !== null) card.appendChild(element("p", "fortnight-card-inspection", `7:30 AM inspection: ${inspection}`));

  const counts = element("p", "fortnight-counts");
  for (const list of lists) counts.appendChild(countLink(list.rows.length, list.tab, list.id));
  if (lists.length > 0) card.appendChild(counts);
  return card;
}

/** The periods the shown day falls in: the block of the day the clock is in, on today's card only, and
 *  the season, once for each tab that keeps its rows by season. */
function periodCards(plan, day) {
  const cards = element("div", "fortnight-periods");
  const dayKey = day["Day Key"];
  const stoneHref = (tab) => facePath("fortknight", stonePath(plan.stoneOfTab(tab).key));
  if (plan.todayKey === dayKey) {
    const blocks = plan.blocksFromNow();
    if (blocks.length > 0) {
      cards.appendChild(drawPeriod({
        category: plan.blockTab.category,
        periods: blocks.map((block, index) => ({ name: block.name, span: block.timeframe === null ? null : String(block.timeframe), when: index === 0 ? "Now" : index === 1 ? "Next" : "Later" })),
        nextLabel: "Next block",
        allLabel: "All blocks",
        allHref: stoneHref(plan.blockTab.tab),
      }));
    }
  }
  const date = plan.dateOf(dayKey);
  if (date !== null) {
    for (const contract of plan.seasonTabs) {
      const seasons = plan.seasonPeriods(contract.tab, date);
      // A tab with no row for this day's own season has nothing to say about the day.
      if (seasons.length === 0 || !(seasons[0].startDate <= date && date < seasons[0].endDate)) continue;
      cards.appendChild(drawPeriod({
        category: contract.category,
        periods: seasons.map((season, index) => ({
          name: season.name,
          span: `${shortDate(season.startDate)} to ${shortDate(new Date(season.endDate.getTime() - 86400000))}`,
          when: index === 0 ? (plan.todayKey === dayKey ? "Now" : "On this day") : index === 1 ? "Next" : "Later",
        })),
        nextLabel: "Next season",
        allLabel: "All seasons",
        allHref: stoneHref(contract.tab),
      }));
    }
  }
  return cards.children.length > 0 ? cards : null;
}

/** A day's tasks, gathered under their subjects side by side, the way a wall board lists them. */
function taskGroups(plan, rows, level) {
  const groups = new Map();
  for (const row of rows) {
    const subject = plan.shown("Tasks", row, "Subject");
    const said = [plan.shown("Tasks", row, "Task"), plan.shown("Tasks", row, "Category")].filter((part) => part !== null);
    if (said.length === 0) continue;
    const key = subject === null ? "" : String(subject);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(said);
  }
  if (groups.size === 0) return null;
  const wrapper = element("div", "fortnight-task-groups");
  for (const [subject, tasks] of groups) {
    const group = element("section", "fortnight-task-group");
    // One group with no subject is simply the list; a heading is only needed to tell groups apart.
    if (subject !== "" || groups.size > 1) group.appendChild(heading(level, subject === "" ? "No subject" : subject));
    const list = element("ul");
    for (const [first, ...rest] of tasks) {
      const item = element("li", null, String(first));
      for (const more of rest) item.append(" ", element("span", "muted", `(${more})`));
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
  const everyColumnStarred = `Every column of the ${list.tab} tab is starred in the slab, so none of it is shown here.`;
  if (list.rows.length === 0) section.appendChild(element("p", "stone-note muted", `No ${list.tab.toLowerCase()} on day ${dayKey}.`));
  else if (list.tab === "Tasks") section.appendChild(taskGroups(plan, list.rows, level + 1) ?? element("p", "stone-note muted", everyColumnStarred));
  else section.appendChild(renderTabTable(list.tab, list.rows, { labelledBy: title.id, omit: ["Day Key"], starred: plan.starred[list.tab] }) ?? element("p", "stone-note muted", everyColumnStarred));
  return section;
}

/** Draw the fortnight into `container` with day `shownKey` in the card. `level` is the heading level of
 *  the card's title; the lists under it take the same level and a task's subject the one below. */
export function drawFortnight(container, plan, { shownKey: askedKey, level }) {
  // A keep someone edited by hand may lack the day asked for. The first day it has is shown instead:
  // a page that draws a keep never throws over one.
  const day = plan.days.find((row) => row["Day Key"] === askedKey) ?? plan.days[0];
  const shownKey = day["Day Key"];
  const lists = ["Tasks", "Events"]
    .filter((tab) => plan.tabs[tab] !== undefined)
    .map((tab) => ({ tab, id: `day-${tab.toLowerCase()}`, rows: plan.rowsOn(tab, shownKey) }));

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
  dayParts.appendChild(dayCard(plan, day, level, lists));
  const periods = periodCards(plan, day);
  if (periods !== null) dayParts.appendChild(periods);
  const listParts = element("div", "fortnight-day-parts");
  for (const list of lists) listParts.appendChild(listSection(plan, list, shownKey, level));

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
