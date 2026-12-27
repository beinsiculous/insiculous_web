// The chisel: a slab's ten tabs, already read and checked, cut into the eight stones.
//
// A stone is a JSON document holding the rows of the tabs it is cut from, each row keyed by its headers
// exactly as the slab has them, in the slab's order: the required ones and the fort's own alike. Nothing is interpreted here: a stone carries the plan as the fort wrote
// it, so a person or an assistant reading one sees the spreadsheet's own words.
//
// A row stays in the stone of the tab it was written on. A `Tasks` row whose `Category` cell says
// Cleaning is still a task, and is cut with the tasks.
//
// A fort keeps a column off the screen by starring its header. The star is cut off the header, so a
// row is keyed the same whether its column is starred or not, and the stone lists its starred columns
// under `starred`. The cells keep whatever the fort wrote, a closing star included: a stone is the plan,
// and what a screen shows of it is the reader's business. A fort keeps a whole tab off the screen by
// starring the tab's name, and the stone lists those tabs under `starredTabs` the same way.
//
// A stone lists each tab's headers in the slab's order under `headers`, so an empty tab still says what
// its columns are and a reader need not trust the order of a row's keys.
//
// The Fix Knit stone carries one thing its tab only implies: the weekday the fortnight starts on, which
// is the weekday of day 1. A fort chooses it by what it writes there.
import { DAYS_IN_A_FORTNIGHT, DEFAULT_START_WEEKDAY, SLAB_TABS, STONES, WEEKDAYS } from "./contract.js";
import { ROW_FORMULAS, ROW_IS_FIXED, ROW_NUMBER } from "./row-facts.js";

export const STONE_FORMAT = "stone";
/** 8 since a stone says which row of the slab each of its rows is, which of its cells hold a formula
 *  and which rows cannot be removed, and a fort's people have a `Responsibility`. 7 since a fort's people are told apart by their `Code`, as 6 was for the header `Name`. 5 since a tab's columns became the fort's own, but for the required ones: a reader that knows only
 *  the version before draws the columns it expects and would leave a fort's own out. 4 was for the mark
 *  becoming an exclamation point, 3 for starred tabs and 2 for starred columns. */
export const STONE_VERSION = 8;

/** A tab's row as a stone holds it: its headers, in order, and nothing else. The reader's row number
 *  rides under a symbol, which this leaves behind. */
function stoneRow(row) {
  return Object.fromEntries(Object.entries(row));
}

/** The fourteen days an empty `Operations` tab stands for: numbered from the default start weekday,
 *  with no focus or prep marks and no inspections, under the tab's `headers`. */
function defaultOperations(headers) {
  const startIndex = WEEKDAYS.indexOf(DEFAULT_START_WEEKDAY);
  return Array.from({ length: DAYS_IN_A_FORTNIGHT }, (unused, index) => ({
    ...Object.fromEntries(headers.map((header) => [header, null])),
    "Day Key": index + 1,
    Weekday: WEEKDAYS[(startIndex + index) % WEEKDAYS.length],
  }));
}

/** Cut what readSlab returned into the eight stones, in the order of STONES: its `tabs`, the `headers`
 *  of each in the slab's order, the headers the fort `starred`, by tab, and the `starredTabs`. */
export function chisel({ tabs, headers, starred = {}, starredTabs = [], shared = {}, sharedTabs = [] }) {
  const contracts = new Map(SLAB_TABS.map((contract) => [contract.tab, contract]));
  return STONES.map((stone) => {
    const cut = {
      meta: {
        format: STONE_FORMAT,
        version: STONE_VERSION,
        stone: stone.key,
        name: stone.name,
        categories: stone.tabs.map((tab) => contracts.get(tab).category),
      },
      tabs: Object.fromEntries(stone.tabs.map((tab) => [tab, tabs[tab].map(stoneRow)])),
      // The order of a tab's columns. A row's keys cannot carry it: JSON keeps keys in the order an
      // object has them, and an object puts a header that is a whole number before every other.
      headers: Object.fromEntries(stone.tabs.map((tab) => [tab, [...headers[tab]]])),
      // Three lists beside each tab's rows, one entry for each row in the same order: where the row is in
      // the slab, which of its cells hold a formula, and whether it can be removed. They are lists and
      // not keys of a row because a row is keyed by its fort's headers and by nothing else.
      rowNumbers: Object.fromEntries(stone.tabs.map((tab) => [tab, tabs[tab].map((row) => row[ROW_NUMBER] ?? null)])),
      formulas: Object.fromEntries(stone.tabs.map((tab) => [tab, tabs[tab].map((row) => [...(row[ROW_FORMULAS] ?? [])])])),
      fixed: Object.fromEntries(stone.tabs.map((tab) => [tab, tabs[tab].map((row) => row[ROW_IS_FIXED] === true)])),
    };
    const starredHere = stone.tabs.filter((tab) => (starred[tab] ?? []).length > 0).map((tab) => [tab, [...starred[tab]]]);
    if (starredHere.length > 0) cut.starred = Object.fromEntries(starredHere);
    const starredTabsHere = stone.tabs.filter((tab) => starredTabs.includes(tab));
    if (starredTabsHere.length > 0) cut.starredTabs = starredTabsHere;
    // What the fort marked for every keep, listed the way its stars are: the keep maker reads them.
    const sharedHere = stone.tabs.filter((tab) => (shared[tab] ?? []).length > 0).map((tab) => [tab, [...shared[tab]]]);
    if (sharedHere.length > 0) cut.shared = Object.fromEntries(sharedHere);
    const sharedTabsHere = stone.tabs.filter((tab) => sharedTabs.includes(tab));
    if (sharedTabsHere.length > 0) cut.sharedTabs = sharedTabsHere;
    if (stone.key === "fix-knit") {
      const operationsAreDefault = cut.tabs.Operations.length === 0;
      if (operationsAreDefault) {
        // A tab left empty but for its header row keeps the columns its fort gave it.
        if (cut.headers.Operations.length === 0) cut.headers.Operations = [...contracts.get("Operations").required];
        cut.tabs.Operations = defaultOperations(cut.headers.Operations);
        // A default day is in no row of the slab.
        cut.rowNumbers.Operations = cut.tabs.Operations.map(() => null);
        cut.formulas.Operations = cut.tabs.Operations.map(() => []);
        cut.fixed.Operations = cut.tabs.Operations.map(() => false);
      }
      // operationsAreDefault travels with the stone so a page can say the days are a starting point the
      // fort has not filled in, rather than presenting them as the fort's own plan.
      cut.fortnight = {
        startWeekday: cut.tabs.Operations.find((row) => row["Day Key"] === 1).Weekday,
        operationsAreDefault,
      };
    }
    return cut;
  });
}
