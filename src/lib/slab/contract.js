// The Fort Knight slab's contract: its ten tabs and its eight stones. The one place they live in code.
// What a tab holds is its type, which its columns decide: tab-types.js is the one place for that.
//
// Its twin is the `slab-contract` block of docs/fort-knight.md in the working set, which is what M rules
// on; the working set's scripts/check-slab-contract.sh holds the two together. Change one, change the
// other.
//
// The ten categories are closed: a fort does not add, drop or rename one, and each has exactly one tab,
// named without spaces. `category` is the name as a person writes it in a `Category` cell.
//

export const SLAB_TABS = Object.freeze([
  { tab: "Cleaning", category: "Cleaning" },
  { tab: "Friends&Family", category: "Friends & Family" },
  { tab: "Health", category: "Health" },
  { tab: "Meals", category: "Meals" },
  { tab: "Operations", category: "Operations" },
  { tab: "Spirituality&Development", category: "Spirituality & Development" },
  { tab: "Work", category: "Work" },
  { tab: "Events", category: "Events" },
  { tab: "Shopping", category: "Shopping" },
  { tab: "Tasks", category: "Tasks" },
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
/** The mark a fort ends a tab's name or a header with to say that every keep carries it: a marked
 *  column travels with every row of its tab, and a marked tab travels whole, whoever the keep is for.
 *  The mark is on the tab or the column, never part of its name. */
export const SHARED_MARK = "@";
/** What a fort starts a tab's name or a header with to keep it to the slab: such a tab or column is
 *  not read, so it is in no stone and no keep, the Champion's included, and on no page. */
export const SLAB_ONLY_PREFIX = "000";
/** The same three rules in words, for a fort that would sooner choose from a dropdown than type a mark:
 *  a rules row, the row directly under a tab's headers, says one of these under a column, in any letter
 *  case. What a rules row says is added to what the header's own marks say. */
export const RULES_ROW_WORDS = Object.freeze({
  "slab only": Object.freeze({ slabOnly: true }),
  "off screen": Object.freeze({ offScreen: true }),
  "every keep": Object.freeze({ everyKeep: true }),
  "off screen and every keep": Object.freeze({ offScreen: true, everyKeep: true }),
  "every keep and off screen": Object.freeze({ offScreen: true, everyKeep: true }),
});
/** The mark before this one, named only to tell a fort that still writes it what to write instead. */
export const FORMER_OFF_SCREEN_MARK = "*";

/** The column of the days tab that names the room a day inspects, a `Room` of the rooms tab. */
export const INSPECTION_HEADER = "7:30 AM Inspection";

/** A column the site reads when a tab has it: an emoji for each row. On a tab whose rows are the slices
 *  of a wheel, the seasons and the blocks of the day, the emojis stand in the slices where numbers
 *  otherwise do. It is never required. */
export const EMOJI_HEADER = "Emoji";

/** The column a row of tasks or events is called by wherever one row is told from another: what the
 *  task or the event is. The tasks tab must have it, and the events tab is read for it. */
export const DESCRIPTION_HEADER = "Description";

/** The column of the people tab that says what a person is called. A person is told apart by their
 *  `Code`, and the site reads this one only to find the row of the Guest's keep. */
export const NAME_HEADER = "Name";

/** The keep types a `Responsibility` cell may name the holders of: a knight is responsible for royals
 *  and guests, never for another knight or the Champion. */
export const KEEP_TYPES_LOOKED_AFTER = Object.freeze(["Royal", "Guest"]);

/** The keep a `Friends&Family` row can name in its `Keep` cell, as the site writes each one. */
export const KEEP_TYPES = Object.freeze(["Champion", "Knight", "Royal", "Guest"]);

/** The weekdays, as the site writes each one, in the order a week runs. */
export const WEEKDAYS = Object.freeze(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]);

/** The most characters a `Code` of `Friends&Family` has. It has at least one: a blank one is refused. */
export const MOST_CHARACTERS_IN_A_CODE = 3;

export const DAYS_IN_A_FORTNIGHT = 14;
export const MOST_BLOCKS_IN_A_DAY = 24;
