// The Fort Knight slab's contract: its ten tabs and the exact header text of each. The one place it
// lives in code.
//
// Its twin is the `slab-contract` block of docs/fort-knight.md in the working set, which is what M rules
// on; the working set's scripts/check-slab-contract.sh holds the two together. Change one, change the
// other.
//
// The ten categories are closed: a fort does not add, drop or rename one, and each has exactly one tab,
// named without spaces. `category` is the name as a person writes it in a `Category` cell.

export const SLAB_TABS = Object.freeze([
  { tab: "Cleaning", category: "Cleaning", headers: ["Area", "Bagua", "Room"] },
  {
    tab: "Friends&Family",
    category: "Friends & Family",
    headers: [
      "Recipient", "Date Verified", "Code", "Keep", "Shirt", "Pants", "Shoe", "Height", "Sun-sign",
      "Venus-rising", "Physical Coloring", "Waist", "Inseam", "Bust", "Style", "Body Type", "Notes",
    ],
  },
  { tab: "Health", category: "Health", headers: ["Conditions", "Reminder"] },
  {
    tab: "Meals",
    category: "Meals",
    headers: [
      "Season", "Veg - Hero", "Veg - Secondary", "Veg - Tertiary", "Veg - Quaternary", "Fruit - Hero",
      "Fruit - Secondary", "Fruit - Tertiary", "Starch Hero", "Protein Hero", "Flavor Hero",
      "Special Occasion Meals", "Salad Dressings", "Soup - Sandwich - Salad on Cooking Saturdays",
      "Desserts", "Special Occasion Desserts",
    ],
  },
  { tab: "Operations", category: "Operations", headers: ["Day Key", "Weekday", "MEAL/TASK", "Day Type", "7:30 AM Inspection"] },
  {
    tab: "Spirituality&Development",
    category: "Spirituality & Development",
    headers: ["Season", "Season Start On The Sunday...", "Gregorian Equivalent", "Celebrated Heritage", "Bible Concept Focus", "Other Themes"],
  },
  { tab: "Work", category: "Work", headers: ["Block", "Timeframe"] },
  {
    tab: "Events",
    category: "Events",
    headers: [
      "Day Key", "Description", "Estimated Start", "Estimated End", "Flexibility", "Travel/Prep Complete",
      "Time Start", "Time Finished", "Category", "Link",
    ],
  },
  { tab: "Shopping", category: "Shopping", headers: ["Points", "Requirements"] },
  { tab: "Tasks", category: "Tasks", headers: ["Day Key", "Category", "Subject", "Task"] },
]);

/** The eight stones a slab is chiselled into, and the tabs each one is cut from. Ten categories make
 *  eight stones because the Fort Knight stone, the agenda itself, takes three. `key` is the stone's
 *  name in a file and in an address; it is immutable once published. */
export const STONES = Object.freeze([
  { key: "fort-knight", name: "Fort Knight", tabs: ["Shopping", "Events", "Tasks"] },
  { key: "fix-knit", name: "Fix Knit", tabs: ["Operations"] },
  { key: "fork-knife", name: "Fork Knife", tabs: ["Meals"] },
  { key: "fresh-keep", name: "Fresh Keep", tabs: ["Cleaning"] },
  { key: "folk-knowledge", name: "Folk Knowledge", tabs: ["Friends&Family"] },
  { key: "foe-kiss", name: "Foe Kiss", tabs: ["Spirituality&Development"] },
  { key: "fun-knee", name: "Fun Knee", tabs: ["Health"] },
  { key: "fret-knot", name: "Fret Knot", tabs: ["Work"] },
]);

/** The mark a fort ends a tab's name, a header or a cell with to say what a screen shows: a marked tab
 *  or column stays off the screen, and a marked cell of a marked column is shown after all. The code and
 *  the stone format call a marked thing starred, because the mark was an asterisk first. It could not
 *  stay one: a spreadsheet file allows no asterisk in a tab's name, so Google Sheets drops it on export
 *  and the tab arrives unmarked. */
export const OFF_SCREEN_MARK = "!";
/** The mark before this one, named only to tell a fort that still writes it what to write instead. */
export const FORMER_OFF_SCREEN_MARK = "*";

/** Headers a fort cannot star. The site reads these columns to lay out the fortnight, to match a room to
 *  its inspection, to know who a row is for and to make each person's keep, so a cell of one is never
 *  only for display, and a star at its end would change what it says. */
export const HEADERS_THE_SITE_READS = Object.freeze({
  Cleaning: ["Room"],
  "Friends&Family": ["Recipient", "Keep"],
  Operations: ["Day Key", "Weekday", "7:30 AM Inspection"],
  Events: ["Day Key", "Category"],
  Tasks: ["Day Key", "Category"],
});

/** The weekday a fortnight starts on when the slab's `Operations` tab is empty. */
export const DEFAULT_START_WEEKDAY = "Sunday";

/** The keep a `Friends&Family` row can name in its `Keep` cell, as the site writes each one. */
export const KEEP_TYPES = Object.freeze(["Champion", "Knight", "Royal", "Guest"]);

/** The weekdays, as the site writes each one, in the order a week runs. */
export const WEEKDAYS = Object.freeze(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]);

export const DAYS_IN_A_FORTNIGHT = 14;
export const MOST_BLOCKS_IN_A_DAY = 24;
