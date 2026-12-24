// The chisel: a slab's ten tabs, already read and checked, cut into the eight stones.
//
// A stone is a JSON document holding the rows of the tabs it is cut from, each row keyed by its header
// exactly as the slab has it. Nothing is interpreted here: a stone carries the plan as the fort wrote
// it, so a person or an assistant reading one sees the spreadsheet's own words.
//
// A row stays in the stone of the tab it was written on. A `Tasks` row whose `Category` cell says
// Cleaning is still a task, and is cut with the tasks.
//
// The Fix Knit stone carries one thing its tab only implies: the weekday the fortnight starts on, which
// is the weekday of day 1. A fort chooses it by what it writes there.
import { DAYS_IN_A_FORTNIGHT, DEFAULT_START_WEEKDAY, SLAB_TABS, STONES, WEEKDAYS } from "./contract.js";

export const STONE_FORMAT = "stone";
export const STONE_VERSION = 1;

/** A tab's row as a stone holds it: the contract's headers, in order, and nothing else. */
function stoneRow(contract, row) {
  return Object.fromEntries(contract.headers.map((header) => [header, row[header] ?? null]));
}

/** The fourteen days an empty `Operations` tab stands for: numbered from the default start weekday,
 *  with no focus or prep marks and no inspections. */
function defaultOperations(contract) {
  const startIndex = WEEKDAYS.indexOf(DEFAULT_START_WEEKDAY);
  return Array.from({ length: DAYS_IN_A_FORTNIGHT }, (unused, index) => ({
    ...stoneRow(contract, {}),
    "Day Key": index + 1,
    Weekday: WEEKDAYS[(startIndex + index) % WEEKDAYS.length],
  }));
}

/** Cut the tabs readSlab returned into the eight stones, in the order of STONES. */
export function chisel(tabs) {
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
      tabs: Object.fromEntries(stone.tabs.map((tab) => [tab, tabs[tab].map((row) => stoneRow(contracts.get(tab), row))])),
    };
    if (stone.key === "fix-knit") {
      const operationsAreDefault = cut.tabs.Operations.length === 0;
      if (operationsAreDefault) cut.tabs.Operations = defaultOperations(contracts.get("Operations"));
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
