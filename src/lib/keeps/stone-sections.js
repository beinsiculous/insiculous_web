// The tabs of a stone, each a panel under its own heading: the tab as it stands today
// (stone-today.js), or the sentence saying why there is nothing to show. A stone's page draws its
// tabs with this, and the Overview draws the Fort Knight stone's with it.
import { element, renderSavedRemovals } from "./keep-view.js";
import { HIDDEN_OPTIONS, facePath } from "../faces.js";
import { TABS_LISTED_BY_DAY, underList } from "./fortnight-view.js";
import { drawStoneTab } from "./stone-today.js";

/** Why a tab has no rows, in the keep's own terms. */
function emptyTabNote(keep, tab) {
  const isAKnightsOwnTab = keep.meta.type === "Knight" && (tab === "Events" || tab === "Tasks");
  if (isAKnightsOwnTab) return `Nothing on the ${tab} tab names ${keep.meta.person}.`;
  if (keep.meta.type === "Guest" && (tab === "Events" || tab === "Tasks")) return `Nothing on the ${tab} tab is given to a guest.`;
  return `The ${tab} tab is empty. What an empty tab should default to is not decided yet.`;
}

/** Where the temporary ones of a tab kept off the screen are: they are the profile's own and not the
 *  slab's, so they are not out of reach with it. */
function temporaryAreHiddenNote(tab) {
  const note = element("p", "stone-note", `Your temporary ${tab.toLowerCase()} are listed on the `);
  const link = element("a", null, "Hidden options page");
  link.href = facePath("fortknight", HIDDEN_OPTIONS.path);
  note.append(link, ".");
  return note;
}

/** One panel for each of `tabs` that `cut`, a stone of `keep`, carries, in that order. `level` is
 *  the heading level of a tab's name and `idOfTab(tab)` the id its heading takes. `undatedIsSaid` is
 *  true on a page that has already said why the days have no dates, and `yearIsDrawnBelow` on one
 *  that draws the wheel of the year itself. `moss` is the page's controller (mossOnPage), for the
 *  boxes of `Tasks` and `Events`. */
export function drawStoneSections(keep, plan, cut, tabs, { level, idOfTab, undatedIsSaid = false, yearIsDrawnBelow = false, moss = null }) {
  const sections = [];
  const hasBoxes = (tab) => moss !== null && TABS_LISTED_BY_DAY.includes(tab);
  if (tabs.some((tab) => hasBoxes(tab) && cut.tabs[tab] !== undefined && !plan.isOffScreen(tab))) sections.push(...moss.notesAboveLists());
  for (const tab of tabs) {
    const rows = cut.tabs[tab];
    if (rows === undefined) continue;
    const section = element("section", "panel");
    const heading = element(`h${level}`, null, tab);
    heading.id = idOfTab(tab);
    // A count in the day's card links here, and a heading takes no focus of its own accord.
    heading.tabIndex = -1;
    section.appendChild(heading);
    if (hasBoxes(tab)) moss.isTheHeadingOf(tab, heading);
    sections.push(section);
    if (plan.isOffScreen(tab)) {
      section.appendChild(element("p", "stone-note muted", `The ${tab} tab is marked with ! in the slab, so none of it is shown here.`));
      if (hasBoxes(tab) && plan.temporaryOffScreen(tab).length > 0) section.appendChild(temporaryAreHiddenNote(tab));
      continue;
    }
    const starredCount = (plan.starred[tab] ?? []).length;
    if (starredCount > 0) {
      section.appendChild(element("p", "stone-note muted", `${starredCount === 1 ? "One column of this tab is" : `${starredCount} columns of this tab are`} marked with ! in the slab and not shown here, except a cell that ends in one.`));
    }
    const hasTemporaryOnes = hasBoxes(tab) && (plan.listOfAll(tab).length > 0 || plan.outsideTheseDays(tab).length > 0);
    if (rows.length === 0 && !hasTemporaryOnes) section.appendChild(element("p", "stone-note", emptyTabNote(keep, tab)));
    if (rows.length > 0 || (hasBoxes(tab) && plan.listOfAll(tab).length > 0)) section.appendChild(drawStoneTab(plan, tab, { headingId: heading.id, level, undatedIsSaid, yearIsDrawnBelow, moss }));
    if (hasBoxes(tab)) section.append(...underList(plan, tab, moss, { date: plan.todayText, level: level + 1 }));
    const removals = renderSavedRemovals(plan.savedRemovals(tab), { headers: plan.headers[tab], starred: plan.starred[tab] });
    if (removals !== null) section.appendChild(removals);
  }
  return sections;
}
