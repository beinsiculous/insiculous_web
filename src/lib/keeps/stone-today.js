// A stone's tab as it stands today, by the type of tab it is (tab-types.js): the rows for today on a
// tab kept by day, the row of the season it is on a tab kept by season, the row of the block the
// clock is in on the blocks tab. The people tab shows the row of the person whose keep it is. Any
// other tab has no time in it and is drawn whole. What "today" is comes worked out from fortnight-plan.js.
//
// A tab kept by a stretch of time gets a wheel of those stretches, and names the other tabs kept by the
// same ones.
import { facePath, stonePath } from "../faces.js";
import { fortKnightGroups, ownFortKnightRow } from "./fort-knights.js";
import { TABS_LISTED_BY_DAY, dateInWords, drawListed, drawListedOnAllDays, drawYearWheel, showsNoRow, spanInWords } from "./fortnight-view.js";
import { element, renderTabTable } from "./keep-view.js";
import { drawPeriodTab } from "./period-view.js";
import { drawWheelPicture } from "./season-wheel.js";

/** Where a period stands among periods listed from now on. `firstIsNow` is false when the first of
 *  them has not started. */
function standing(index, firstIsNow) {
  const afterNow = firstIsNow ? index : index + 1;
  return afterNow === 0 ? "Now" : afterNow === 1 ? "Next" : "Later";
}

/** The types of tab whose rows each belong to one of the fourteen days. */
const TYPES_KEPT_BY_DAY = Object.freeze(["days", "events", "tasks"]);

/** Every row of the people tab, under a heading for each type of keep. */
function drawFortKnightGroups(plan, tab, level, table) {
  const wrapper = element("div", "fort-knight-groups");
  fortKnightGroups(plan.tabs[tab]).forEach((group, index) => {
    const heading = element(`h${level}`, null, group.title);
    heading.id = `fortKnights-${index}`;
    // Rows that carry only some columns are drawn with those columns, not with a blank under every other.
    const headers = group.sharedOnly ? plan.headers[tab].filter((header) => group.rows.some((row) => Object.hasOwn(row, header))) : plan.headers[tab];
    wrapper.append(heading, table(group.rows, { labelledBy: heading.id, headers }));
  });
  return wrapper;
}

/** A wheel under its own heading. */
function wheelSection(title, level, picture) {
  const section = element("div", "period-wheel");
  section.append(element(`h${level}`, null, title), picture);
  return section;
}

/** Draw one tab of a stone for today. `headingId` is the id of the tab's heading, `level` that
 *  heading's level. The tab has rows, or temporary ones on one of the days, and its fort shows it.
 *  `undatedIsSaid` is true on a page that
 *  has already said why the days have no dates, and `yearIsDrawnBelow` on a page that draws the
 *  wheel of the year itself, so a tab kept by season does not draw a second one. `moss` is the page's
 *  controller (mossOnPage), which gives each task and event its box. */
export function drawStoneTab(plan, tab, { headingId, level, undatedIsSaid = false, yearIsDrawnBelow = false, moss = null }) {
  const rows = plan.tabs[tab];
  const type = plan.types[tab];
  const nothingShown = () => element("p", "stone-note", "Every column of this tab is marked with ! in the slab, so none of it is shown here.");
  const table = (shownRows, options = {}) =>
    renderTabTable(shownRows, { labelledBy: headingId, headers: plan.headers[tab], starred: plan.starred[tab], ...options }) ?? nothingShown();
  const isListedByDay = TABS_LISTED_BY_DAY.includes(tab);
  const whole = () => {
    if (!isListedByDay || moss === null) return table(rows);
    return listedOr(nothingShown, plan.listOfAll(tab), () => drawListedOnAllDays(plan, tab, { labelledBy: headingId, level: level + 1, moss }));
  };
  /** What `draw` makes of `entries`, under the sentence saying the fort shows no row of the tab where that
   *  is so: temporary ones are listed all the same. With no entries, that sentence or `nothing`'s. */
  const listedOr = (nothing, entries, draw) => {
    if (entries.length === 0) return showsNoRow(plan, tab) ? nothingShown() : nothing();
    if (!showsNoRow(plan, tab)) return draw();
    const both = element("div");
    both.append(nothingShown(), draw());
    return both;
  };
  const wrapper = element("div", "stone-today");

  if (TYPES_KEPT_BY_DAY.includes(type)) {
    if (plan.fortnight === null) {
      wrapper.append(element("p", "stone-note muted", undatedIsSaid ? "The days have no dates, so all fourteen are shown." : `${plan.undatedReason} All fourteen days are shown.`), whole());
      return wrapper;
    }
    const todayKey = plan.todayKey;
    const today = todayKey === null
      ? { when: "Today", name: "a transition week", span: "no day of the fortnight" }
      : { when: "Today", name: dateInWords(plan.dateOf(todayKey)), span: `Day ${todayKey}` };
    const wasOnAllDays = moss?.isOnAllDays(tab) ?? false;
    const periodTab = drawPeriodTab({
      subject: tab,
      periods: [today],
      allLabel: "All 14 days",
      drawAllRows: () => {
        moss?.setOnAllDays(tab, true);
        return whole();
      },
      drawPeriodRows: () => {
        moss?.setOnAllDays(tab, false);
        const nothingToday = () => element("p", "stone-note muted", `No ${tab.toLowerCase()} today.`);
        if (isListedByDay) {
          const entries = todayKey === null ? [] : plan.listOn(tab, todayKey);
          return listedOr(nothingToday, entries, () => drawListed(plan, tab, entries, { labelledBy: headingId, level: level + 1, moss, stacksOneRow: true }) ?? nothingShown());
        }
        const todaysRows = todayKey === null ? [] : plan.rowsOn(tab, todayKey);
        if (todaysRows.length === 0) return nothingToday();
        return table(todaysRows, { omit: ["Day Key"], stacked: todaysRows.length === 1 });
      },
    });
    // Lists drawn again stay on all fourteen days when they were: the button itself is pressed, so that
    // the tab and what it says of itself agree.
    if (wasOnAllDays) periodTab.querySelector("button[aria-pressed]").click();
    wrapper.appendChild(periodTab);
    return wrapper;
  }

  const seasonHeader = plan.seasonHeaderOf(tab);
  if (seasonHeader !== null) {
    const seasons = plan.fortnight === null ? [] : plan.seasonPeriods(tab, plan.today);
    if (seasons.length === 0) {
      const seasonIsStarred = (plan.starred[tab] ?? []).includes(seasonHeader);
      const reason = plan.undatedReason
        ?? (seasonIsStarred ? "This tab’s Season column is marked with ! in the slab, so its rows are not shown by season." : "No row of this tab is for a season of the slab, so every row is shown.");
      wrapper.append(element("p", "stone-note muted", reason), whole());
      return wrapper;
    }
    const firstIsNow = seasons[0].startDate <= plan.today;
    wrapper.appendChild(drawPeriodTab({
      subject: tab,
      periods: seasons.map((season, index) => ({ when: standing(index, firstIsNow), name: season.name, span: spanInWords(season), rows: season.rows })),
      nextLabel: "Next season",
      allLabel: "All seasons",
      drawAllRows: whole,
      drawPeriodRows: (period) => table(period.rows, { stacked: period.rows.length === 1 }),
    }));
    const wheel = yearIsDrawnBelow ? null : drawYearWheel(plan);
    if (wheel !== null) wrapper.appendChild(wheelSection("The year in seasons", level + 1, wheel));
    const others = plan.seasonTabs.filter((contract) => contract.tab !== tab);
    if (others.length > 0) {
      const shared = element("p", "button-row period-shared");
      shared.appendChild(element("span", "muted", "Kept by the same seasons:"));
      for (const contract of others) {
        const link = element("a", "button", contract.category);
        link.href = facePath("fortknight", stonePath(plan.stoneOfTab(contract.tab).key));
        shared.appendChild(link);
      }
      wrapper.appendChild(shared);
    }
    return wrapper;
  }

  if (type === "blocks") {
    const { blocks, makeOneDay } = plan.blocksFromNow();
    if (blocks.length === 0) {
      wrapper.appendChild(whole());
      return wrapper;
    }
    wrapper.appendChild(drawPeriodTab({
      subject: tab,
      periods: blocks.map((block, index) => ({ when: standing(index, true), name: block.name, span: block.timeframe === null ? null : String(block.timeframe), row: block.row })),
      nextLabel: "Next block",
      allLabel: "All blocks",
      drawAllRows: whole,
      drawPeriodRows: (period) => table([period.row], { stacked: true }),
    }));
    // A wheel is a whole day. Blocks that leave part of the day out, or share part of it, are not one.
    if (makeOneDay) {
      const slices = blocks.map((block) => ({ name: block.name, size: block.lengthMinutes, span: block.timeframe === null ? null : String(block.timeframe), emoji: plan.emojiOf(tab, block.row) }));
      wrapper.appendChild(wheelSection("The day in blocks", level + 1, drawWheelPicture(slices, { whole: "day", part: "block" })));
    }
    return wrapper;
  }

  if (type === "people") {
    const own = ownFortKnightRow(rows, plan.person);
    // A Knight's keep holds no row but their own, so there is nobody else to offer.
    if (own !== null && rows.length === 1) {
      wrapper.appendChild(table([own], { stacked: true }));
      return wrapper;
    }
    wrapper.appendChild(drawPeriodTab({
      subject: tab,
      // The row of the Guest's keep has a code and is nobody: every guest reads it as their own.
      periods: [{ when: "You", name: plan.isTheGuests ? "a guest of the fort" : plan.person ?? "nobody this keep names", span: own?.Keep && !plan.isTheGuests ? String(own.Keep) : null }],
      allLabel: "All fort knights",
      drawAllRows: () => drawFortKnightGroups(plan, tab, level + 1, table),
      drawPeriodRows: () => (own === null
        ? element("p", "stone-note muted", "No row of this tab is for the person this keep is for.")
        : table([own], { stacked: true })),
    }));
    return wrapper;
  }

  wrapper.appendChild(whole());
  return wrapper;
}
