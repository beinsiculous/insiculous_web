// A knight's keep as an options page changes it: which rows are the knight's, what each cell takes,
// and the keep with what was typed written into it.
//
// Any profile that is not a Champion's changes its keep, not a slab. A knight changes the rows that
// were handed out as theirs, their own and those of the people they are responsible for, and adds
// and removes tasks and events. Every other row in the keep is the fort's, shown and not changed.
//
// What is saved here goes into the saved keep, not the profile's (saved-keep.js).
//
// Nothing is recorded as a change. A Knight's keep carries its own rows as they were handed out
// (make-keep.js), and a change is whatever differs between those and the keep's rows now
// (changes.js), so a change made here and one made in the file read the same to the Champion.
//
// A guest changes the one row of the Guest's keep, and nothing else: its name and its code are how
// a guest says who they are, since the keep they were handed is every guest's. A guest adds no
// task and no event.
//
// What a knight sends back is a request. The Champion's side works out again, from its own slab,
// which rows are the knight's; the checks here only keep a knight from saving what would be refused.
import { DAYS_IN_A_FORTNIGHT, MOST_CHARACTERS_IN_A_CODE, NAME_HEADER } from "../slab/contract.js";
import { namesTheGuestsKeep } from "../slab/guests-row.js";
import { FIXED_TYPE_OF_TAB } from "../slab/tab-types.js";
import { normalizeName, peopleNamed } from "../slab/normalize.js";
import { changesBetween } from "./changes.js";
import { dayWordsOf, kindOfColumn, kindOfValue } from "./editable-tab.js";
import { codesOf, headerThatSaysWhose, isOneOfTheirRows, knightsPeople } from "./knights-rows.js";
import { headersOfRows, readKeep, rowsOfType } from "./read-keep.js";

/** Why a knight's change may not give a person the name Guest: with a `Keep` cell that says Guest,
 *  that row would become the Guest's keep the fort hands out. */
export const WHY_NO_KNIGHT_NAMES_A_ROW_GUEST = "The name Guest is the row of the Guest’s keep, which only the fort’s Champion names.";

/** The tabs a knight adds rows to and removes rows from. */
export const TABS_A_KNIGHT_ADDS_TO = Object.freeze(["Events", "Tasks"]);
/** The headers of the people tab a knight never changes: they say who a person is, which keep
 *  they receive and whose rows a knight may change. */
export const HEADERS_ONLY_A_CHAMPION_CHANGES = Object.freeze(["Code", "Keep", "Responsibility"]);
/** The same for the row of the Guest's keep in a guest's hands: the code is the guest's to choose. */
const HEADERS_NO_GUEST_CHANGES = Object.freeze(["Keep", "Responsibility"]);

const isAGuests = (keep) => keep.meta.type === "Guest";
/** The headers of the people tab the holder of `keep` never changes. */
const lockedHeadersOf = (keep) => (isAGuests(keep) ? HEADERS_NO_GUEST_CHANGES : HEADERS_ONLY_A_CHAMPION_CHANGES);
/** Whether the holder of `keep` adds rows to `tab` and removes them from it. */
const takesRowsOn = (keep, tab) => !isAGuests(keep) && TABS_A_KNIGHT_ADDS_TO.includes(tab);
const DAY_KEYS = Array.from({ length: DAYS_IN_A_FORTNIGHT }, (unused, index) => String(index + 1));
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;
const PLAIN_NUMBER_WITH_NO_LEADING_ZERO = /^-?(0|[1-9]\d*)(\.\d+)?$/;

const isBlank = (value) => value === null || value === undefined || value === "";

/** A change that cannot be saved, in a sentence for the person who typed it. `header` is the cell
 *  of the row the sentence is about, when it is about one. */
class KeepRefusal extends Error {
  constructor(reason, header = null) {
    super(reason);
    this.header = header;
  }
}

function stoneOfTab(keep, tab) {
  return keep.stones.find((stone) => Object.hasOwn(stone.tabs, tab));
}

/** Whether the rows of `tab` in `stone` each belong to someone, by the tab's type. */
function hasSomeonesRows(stone, tab) {
  return headerThatSaysWhose(stone.types[tab]) !== null;
}

/** Whether a keep has rows its holder changes on the options page of the stone `stoneKey`: a
 *  Champion changes every stone of the slab, a knight the stones that hold rows of their own, and a
 *  guest the stone that holds the row of the Guest's keep, when that row was handed out. */
export function hasRowsToChange(keep, stoneKey) {
  if (keep.meta.type === "Champion") return true;
  const stone = keep.stones.find((candidate) => candidate.meta.stone === stoneKey);
  if (stone === undefined) return false;
  if (isAGuests(keep)) return Object.keys(stone.tabs).some((tab) => stone.types[tab] === "people" && (stone.handedOut?.[tab] ?? []).length > 0);
  return Object.keys(stone.tabs).some((tab) => hasSomeonesRows(stone, tab));
}

/** For each row of `tab` in `stone`, whether it is the holder's to change: a row that was handed
 *  out as theirs, or a task or an event with no row of the slab, which they added. */
function whichAreTheirs(stone, tab) {
  const handedOut = new Set((stone.handedOut?.[tab] ?? []).map((row) => row.rowNumber));
  return stone.rowNumbers[tab].map((rowNumber) => (rowNumber === null ? TABS_A_KNIGHT_ADDS_TO.includes(tab) : handedOut.has(rowNumber)));
}

/** What a knight has changed in `keep`, a keep that read, since it was handed out (changes.js). */
export function knightsChanges(keep) {
  const before = {};
  const after = {};
  for (const stone of keep.stones) {
    for (const tab of Object.keys(stone.tabs).filter((candidate) => hasSomeonesRows(stone, candidate))) {
      const theirs = whichAreTheirs(stone, tab);
      before[tab] = stone.handedOut?.[tab] ?? [];
      after[tab] = stone.tabs[tab]
        .map((row, index) => ({ rowNumber: stone.rowNumbers[tab][index], cells: row }))
        .filter((row, index) => theirs[index]);
    }
  }
  return changesBetween(before, after);
}

/** The people a keep's holder changes rows for, as `{ codes, written }`: their codes as
 *  normalizeName reduces them, and as the fort wrote them, the holder's own first. */
function peopleOf(keep) {
  const peopleRows = rowsOfType(keep, "people");
  const codes = knightsPeople(peopleRows, keep.meta.person, keep.meta.fort);
  const own = normalizeName(keep.meta.person ?? "");
  const written = peopleRows
    .filter((row) => Object.hasOwn(row, "Code") && codes.has(normalizeName(row.Code)))
    .map((row) => String(row.Code))
    .sort((first, second) => Number(normalizeName(second) === own) - Number(normalizeName(first) === own));
  return { codes, written, everyCode: codesOf(peopleRows) };
}

/** The `tab` of `keep`, a keep that read and carries the tab, as row-editor.js draws it for its
 *  holder: what editableTab gives for a slab, with each row named, numbered by its place in the keep
 *  and marked `readOnly` when it is not the holder's, `canBePutBack` when it differs from what was
 *  handed out; `locked`, the headers only a Champion changes, each with a sentence; and `removed`,
 *  the rows handed out that the keep no longer has. */
export function knightsTab(keep, tab) {
  const stone = stoneOfTab(keep, tab);
  const rows = stone.tabs[tab];
  const headers = headersOfRows(rows, stone.headers?.[tab] ?? []);
  const theirs = whichAreTheirs(stone, tab);
  const people = peopleOf(keep);
  const changes = knightsChanges(keep).filter((change) => change.tab === tab);
  const changed = new Set(changes.filter((change) => change.kind === "changed").map((change) => change.rowNumber));
  const takesRows = takesRowsOn(keep, tab);
  const whose = headerThatSaysWhose(stone.types[tab]);
  const isTheGuestsRowsTab = isAGuests(keep) && stone.types[tab] === "people";
  const canBeAdded = takesRows && headers.includes(whose) && people.written.length > 0;
  let addedCount = 0;
  let note = null;
  if (headers.length === 0) note = `The ${tab} tab has no headers in your fort’s slab yet, so nothing is added to it here.`;
  else if (takesRows && !canBeAdded) note = `This keep names nobody a row of ${tab} could be for, so rows are not added here.`;
  return {
    tab,
    headers,
    rows: rows.map((row, index) => {
      const rowNumber = stone.rowNumbers[tab][index];
      if (rowNumber === null) addedCount += 1;
      return {
        rowNumber,
        index,
        // Called by this only when it has nothing of its own to be called by (row-editor.js).
        name: rowNumber === null ? `Added row ${addedCount}` : undefined,
        cells: { ...row },
        formulas: [...stone.formulas[tab][index]],
        fixed: stone.fixed[tab][index] === true,
        readOnly: !theirs[index],
        canBePutBack: changed.has(rowNumber),
      };
    }),
    kinds: Object.fromEntries(headers.map((header) => [header, kindOfColumn(rows, header)])),
    choices: takesRows
      ? Object.fromEntries([["Day Key", DAY_KEYS], [whose, people.written]].filter(([header]) => headers.includes(header)))
      : {},
    choiceWords: takesRows && headers.includes("Day Key") ? { "Day Key": dayWordsOf(rowsOfType(keep, "days")) } : {},
    waiting: {},
    locked: stone.types[tab] === "people"
      ? Object.fromEntries(lockedHeadersOf(keep).filter((header) => headers.includes(header)).map((header) => [header, isAGuests(keep) ? "Changed by the fort’s Champion." : "Changed by your fort’s Champion."]))
      : {},
    needed: (isTheGuestsRowsTab ? ["Code", NAME_HEADER] : takesRows ? ["Day Key", whose] : []).filter((header) => headers.includes(header)),
    canBeAdded,
    canBeRemoved: takesRows,
    isOffScreen: (stone.starredTabs ?? []).includes(tab),
    offScreenHeaders: [...(stone.starred?.[tab] ?? [])],
    note,
    readOnlyNote: "This row is the fort’s and not yours to change. Your fort’s Champion changes it.",
    removed: changes.filter((change) => change.kind === "removed").map((change) => ({ rowNumber: change.rowNumber, cells: { ...change.before } })),
  };
}

/** The one kind every filled cell under `header` has, or null when they have several or none. */
function kindTheColumnHolds(rows, header) {
  const kinds = new Set(rows.map((row) => kindOfValue(row[header])).filter((kind) => kind !== null));
  const [only] = kinds;
  return kinds.size === 1 ? only : null;
}

const WHAT_A_KIND_TAKES = {
  checkbox: "is a checkbox, and takes yes or no",
  number: "holds a number, and takes a number",
  date: "holds a date, and takes a date",
  time: "holds a time, and takes a time",
  "date-and-time": "holds a date and a time, and takes both",
};

/** What a cell under `header` holds once `typed` is written into it, as a slab's reader would hand
 *  it out. A cell keeps its kind: a number cell takes a number, a date a date, and text stays text,
 *  so 007 stays 007. A blank cell takes what its column holds, and with nothing to go by a plain
 *  number with no leading zero is a number. */
function cellFor(header, typed, held, rows) {
  if (typed === null || typed === undefined) return null;
  const ownKind = kindOfValue(held);
  if (typeof typed === "boolean") {
    if (ownKind !== null && ownKind !== "checkbox") throw new KeepRefusal(`${header} ${WHAT_A_KIND_TAKES[ownKind] ?? "holds text, and takes text"}.`);
    return typed;
  }
  const text = String(typed).trim();
  if (text === "") return null;
  const kind = ownKind ?? kindTheColumnHolds(rows, header);
  if (kind === "text") return text;
  // A run of digits too long for a number is not one: JSON has no infinity, so the keep as stored
  // would hold nothing where the page showed a number.
  const isANumber = (pattern) => pattern.test(text) && Number.isFinite(Number(text));
  if (kind === null) return isANumber(PLAIN_NUMBER_WITH_NO_LEADING_ZERO) ? Number(text) : text;
  const fits = kind === "number" ? isANumber(PLAIN_NUMBER) : kind !== "checkbox" && kindOfValue(text) === kind;
  if (fits) return kind === "number" ? Number(text) : text;
  // Only the cell's own kind is firm; what its column usually holds is a guess.
  if (ownKind !== null) throw new KeepRefusal(`${header} ${WHAT_A_KIND_TAKES[kind]}.`);
  return text;
}

/** Hold a task or an event a knight changed to the rules of the slab it goes back to: a day of the
 *  fortnight, and a `Category` that names one of the knight's people. A `Category` the knight wrote,
 *  which `whoseWasWritten` says, names nobody else: a row handed out as shared with others keeps the
 *  cell it came with. */
function checkTheirRow(tab, row, people, whoseWasWritten) {
  if (!TABS_A_KNIGHT_ADDS_TO.includes(tab)) return;
  if (Object.hasOwn(row, "Day Key") && !(Number.isInteger(row["Day Key"]) && row["Day Key"] >= 1 && row["Day Key"] <= DAYS_IN_A_FORTNIGHT)) {
    throw new KeepRefusal(`Day Key takes a day of the fortnight, from 1 to ${DAYS_IN_A_FORTNIGHT}.`, "Day Key");
  }
  // The tabs a knight adds to are the two whose type is their name's.
  const type = FIXED_TYPE_OF_TAB[tab];
  const whose = headerThatSaysWhose(type);
  if (isBlank(row[whose])) throw new KeepRefusal(`${whose} cannot be left empty.`, whose);
  const namesOnlyTheirs = peopleNamed(row[whose], people.codes) !== null;
  if (whoseWasWritten ? !namesOnlyTheirs : !isOneOfTheirRows(type, row, people.codes, people.everyCode)) {
    throw new KeepRefusal(`${whose} has to name you or someone you are responsible for: ${people.written.join(", ")}. Your fort’s Champion would not take the row otherwise.`, whose);
  }
}

/** Hold the row of the Guest's keep, as a guest changed it, to what its fort's Champion can take:
 *  a name and a code, and with a name of the guest's own a code of their own too, since the code
 *  it was handed out with is the Guest's keep's on the slab. `handedOut` is the row as handed out. */
function checkTheGuestsRow(row, handedOut) {
  if (Object.hasOwn(row, NAME_HEADER) && isBlank(row[NAME_HEADER])) throw new KeepRefusal(`${NAME_HEADER} cannot be left empty.`, NAME_HEADER);
  const code = isBlank(row.Code) ? "" : String(row.Code).trim();
  if (code === "") throw new KeepRefusal("Code cannot be left empty.", "Code");
  if ([...code].length > MOST_CHARACTERS_IN_A_CODE) throw new KeepRefusal(`A Code is one to ${MOST_CHARACTERS_IN_A_CODE} characters.`, "Code");
  const hasTheCodeHandedOut = normalizeName(code) === normalizeName(handedOut.Code);
  // A fort that keeps its Name column off the screen hands out a row with no name to change.
  if (!Object.hasOwn(row, NAME_HEADER) && !hasTheCodeHandedOut) throw new KeepRefusal(`This keep’s row has no ${NAME_HEADER} to put yours under, so its code stays ${handedOut.Code}. Ask the fort’s Champion to show the ${NAME_HEADER} column.`, "Code");
  const isNamedGuest = !Object.hasOwn(row, NAME_HEADER) || namesTheGuestsKeep(row[NAME_HEADER]);
  if (isNamedGuest && !hasTheCodeHandedOut) throw new KeepRefusal(`The code ${handedOut.Code} is the Guest’s keep’s. Put your own name under ${NAME_HEADER} to choose a code of your own.`, "Code");
  if (!isNamedGuest && hasTheCodeHandedOut) throw new KeepRefusal(`The code ${handedOut.Code} is the Guest’s keep’s. Choose a code of your own, of one to ${MOST_CHARACTERS_IN_A_CODE} characters, to go with your name.`, "Code");
}

/** Where a row with the slab row `rowNumber` goes among `rowNumbers`: before the first row further
 *  down the slab, and otherwise before the rows that have no place in it. */
function placeFor(rowNumber, rowNumbers) {
  const below = rowNumbers.findIndex((other) => other === null || other > rowNumber);
  return below === -1 ? rowNumbers.length : below;
}

/** `keep`, a keep that read, with `edits` written into it; `keep` itself is left as it was. An edit
 *  is one of row-editor.js's: `{ kind: "set", tab, rowIndex, header, value }`,
 *  `{ kind: "remove", tab, rowIndex }`, `{ kind: "append", tab, cells }` and
 *  `{ kind: "restore", tab, rowNumber }`, which puts a row back as it was handed out, removed or not.
 *  `rowIndex` is the row's place in the keep's tab, since a row a knight added has no row of the slab.
 *
 *  Returns `{ ok: true, keep }`, or `{ ok: false, reason, editIndex }` with the edit that was
 *  refused, or null when the keep as a whole would no longer read. */
export function withKnightsEdits(keep, edits) {
  const changed = JSON.parse(JSON.stringify(keep));
  const people = peopleOf(changed);
  // Each edit is tied to its row itself before any row moves: a removal shifts every place below it.
  const targets = edits.map((edit) => {
    const stone = stoneOfTab(changed, edit.tab);
    return { edit, stone, row: stone !== undefined && Number.isInteger(edit.rowIndex) ? stone.tabs[edit.tab][edit.rowIndex] : undefined };
  });
  const theirsOf = new Map();
  for (const { stone, edit } of targets) {
    if (stone !== undefined && !theirsOf.has(edit.tab)) {
      const theirs = whichAreTheirs(stone, edit.tab);
      theirsOf.set(edit.tab, new Set(stone.tabs[edit.tab].filter((row, index) => theirs[index])));
    }
  }
  /** The rows to hold to the slab's rules once every edit is in, each with the edits that touched
   *  it: a map from the header an edit wrote to that edit's place in `edits`. A row that was added
   *  is one edit, under `ADDED`. */
  const touched = new Map();
  const ADDED = Symbol("the edit that added the row");
  const touch = (row, header, editIndex) => touched.set(row, new Map([...(touched.get(row) ?? []), [header, editIndex]]));
  const placeOf = (stone, tab, row) => stone.tabs[tab].indexOf(row);

  function apply({ edit, stone, row }, editIndex) {
    const { tab } = edit;
    if (stone === undefined || !hasSomeonesRows(stone, tab)) throw new KeepRefusal(`The ${tab} tab is the fort’s, and its Champion changes it.`);
    const rows = stone.tabs[tab];
    const lists = [stone.rowNumbers[tab], stone.formulas[tab], stone.fixed[tab]];
    if (edit.kind === "append") {
      if (!takesRowsOn(changed, tab)) throw new KeepRefusal(`Rows are added to ${tab} by your fort’s Champion.`);
      const headers = headersOfRows(rows, stone.headers?.[tab] ?? []);
      const added = Object.fromEntries(headers.map((header) => [header, Object.hasOwn(edit.cells, header) ? cellFor(header, edit.cells[header], null, rows) : null]));
      rows.push(added);
      stone.rowNumbers[tab].push(null);
      stone.formulas[tab].push([]);
      stone.fixed[tab].push(false);
      touch(added, ADDED, editIndex);
      return;
    }
    if (edit.kind === "restore") {
      const handedOut = (stone.handedOut?.[tab] ?? []).find((candidate) => candidate.rowNumber === edit.rowNumber);
      if (handedOut === undefined) throw new KeepRefusal("That row was not handed out with this keep, so there is nothing to put it back to.");
      const place = stone.rowNumbers[tab].indexOf(edit.rowNumber);
      if (place !== -1) {
        // The row stays the one it was, so an edit tied to it still finds it.
        for (const header of Object.keys(rows[place])) delete rows[place][header];
        Object.assign(rows[place], handedOut.cells);
        touched.delete(rows[place]);
        return;
      }
      const at = placeFor(edit.rowNumber, stone.rowNumbers[tab]);
      rows.splice(at, 0, { ...handedOut.cells });
      // A row with a formula is not removed on the site, so a row put back is given none.
      stone.rowNumbers[tab].splice(at, 0, edit.rowNumber);
      stone.formulas[tab].splice(at, 0, []);
      stone.fixed[tab].splice(at, 0, false);
      return;
    }
    if (row === undefined || !theirsOf.get(tab).has(row)) throw new KeepRefusal("That row is the fort’s and not yours to change.");
    const place = placeOf(stone, tab, row);
    if (place === -1) throw new KeepRefusal("That row was removed by another change in the same save.");
    if (edit.kind === "remove") {
      if (!takesRowsOn(changed, tab)) throw new KeepRefusal(`Rows are removed from ${tab} by your fort’s Champion.`);
      if (stone.fixed[tab][place] === true) throw new KeepRefusal("That row holds a formula, so it is removed in the spreadsheet.");
      rows.splice(place, 1);
      for (const list of lists) list.splice(place, 1);
      touched.delete(row);
      return;
    }
    if (edit.kind !== "set") throw new KeepRefusal("That is not a change a keep takes.");
    if (!headersOfRows(rows, stone.headers?.[tab] ?? []).includes(edit.header)) throw new KeepRefusal(`The ${tab} tab has no ${edit.header} column.`);
    if (stone.types[tab] === "people" && lockedHeadersOf(changed).includes(edit.header)) throw new KeepRefusal(`${edit.header} is changed by your fort’s Champion.`);
    // A guest who gave the row a name may give it the name Guest back: it is the Guest's keep's own.
    if (stone.types[tab] === "people" && !isAGuests(changed) && edit.header === NAME_HEADER && namesTheGuestsKeep(edit.value)) throw new KeepRefusal(WHY_NO_KNIGHT_NAMES_A_ROW_GUEST, edit.header);
    if (stone.formulas[tab][place].includes(edit.header)) throw new KeepRefusal(`${edit.header} holds a formula, which is changed in the spreadsheet.`);
    row[edit.header] = cellFor(edit.header, edit.value, row[edit.header], rows);
    touch(row, edit.header, editIndex);
  }

  // Cells first, then rows put back, then rows removed and last rows added, so that no edit meets a
  // row another one has already moved or taken away.
  const order = ["set", "restore", "remove", "append"];
  const inOrder = targets.map((target, editIndex) => ({ target, editIndex })).sort((first, second) => order.indexOf(first.target.edit.kind) - order.indexOf(second.target.edit.kind));
  for (const { target, editIndex } of inOrder) {
    try {
      apply(target, editIndex);
    } catch (error) {
      if (!(error instanceof KeepRefusal)) throw error;
      return { ok: false, reason: error.message, editIndex };
    }
  }
  for (const [row, editOfHeader] of touched) {
    const editIndexes = [...editOfHeader.values()];
    const { edit: { tab }, stone } = targets[editIndexes[0]];
    try {
      if (isAGuests(changed) && stone.types[tab] === "people") {
        const rowNumber = stone.rowNumbers[tab][stone.tabs[tab].indexOf(row)];
        checkTheGuestsRow(row, stone.handedOut[tab].find((candidate) => candidate.rowNumber === rowNumber).cells);
      }
      checkTheirRow(tab, row, people, editOfHeader.has(ADDED) || editOfHeader.has(headerThatSaysWhose(FIXED_TYPE_OF_TAB[tab])));
    } catch (error) {
      if (!(error instanceof KeepRefusal)) throw error;
      // The edit that wrote the cell the sentence is about, when one did, and otherwise the row's first.
      return { ok: false, reason: error.message, editIndex: editOfHeader.get(error.header) ?? editIndexes[0] };
    }
  }
  const read = readKeep(changed);
  if (!read.ok) return { ok: false, reason: `That would leave a keep this site cannot read, so nothing was saved. ${read.reason}`, editIndex: null };
  return { ok: true, keep: read.keep };
}
