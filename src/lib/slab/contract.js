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

/** The keep a `Friends&Family` row can name in its `Keep` cell, as the site writes each one. */
export const KEEP_TYPES = Object.freeze(["Champion", "Knight", "Royal", "Guest"]);

/** The weekdays, as the site writes each one, in the order a week runs. */
export const WEEKDAYS = Object.freeze(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]);

export const DAYS_IN_A_FORTNIGHT = 14;
export const MOST_BLOCKS_IN_A_DAY = 24;
