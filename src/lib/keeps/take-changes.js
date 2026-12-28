// Taking changes into a slab: which of them can go in, and the slab with the approved ones in it.
//
// Every change is a request. Each is first sorted against the slab it would go into: one that can
// no longer be made is rejected with its reason, an added row the tab already has is set aside so
// that the same changes offered twice add nothing the second time, and the rest are ready for a
// person to approve or leave. The approved ones are then written together and the result is read as
// a slab; a change that stops it reading is taken out, with the reader's sentence, and the rest go in.
//
// This is the Champion's mode: the changes are the Champion's own, saved on the site, and the slab
// is a newer one from the spreadsheet.
import { patchSlab } from "../slab/patch-slab.js";
import { readSlab } from "../slab/read-slab.js";
import { ROW_FORMULAS, ROW_IS_FIXED, ROW_NUMBER } from "../slab/row-facts.js";
import { TAB_TYPES, rhythmIn, tabOfType } from "../slab/tab-types.js";
import { changedHeaders, rowsAreEqual } from "./changes.js";

const isBlank = (value) => value === null || value === undefined || value === "";
const cellsOf = (row) => Object.fromEntries(Object.entries(row));

/** Whether `row`, of the slab a change would go into, is as `before` says it was, apart from its
 *  formulas. A formula's cell holds its last result, which the spreadsheet works out again whenever
 *  it likes and the site never writes, so a new result is not the row having been changed. */
function isAsItWas(before, row, { andHoldsNothingMore = false } = {}) {
  const compared = (cells) => Object.fromEntries(Object.entries(cells).filter(([header]) => !row[ROW_FORMULAS].includes(header)));
  const [was, is] = [compared(before), compared(cellsOf(row))];
  return rowsAreEqual(was, is) && (!andHoldsNothingMore || rowsAreEqual(is, was));
}

/** The headers a change writes under. */
function headersWritten(change) {
  if (change.kind === "changed") return changedHeaders(change);
  if (change.kind === "added") return Object.keys(change.after).filter((header) => !isBlank(change.after[header]));
  return [];
}

/** Why a change to `tab` cannot go into `slab` whatever it changes, in a sentence, or null:
 *  `typesWhenMade` gives each tab the type it was when the change was made (tab-types.js), and a
 *  tab that held the fort's own notes then and holds its people now is not the tab the change was
 *  made on, whatever its rows look like. */
export function whyTabIsAnotherType(slab, tab, typesWhenMade) {
  // hasOwn: a tab's name can come from a file, and `constructor` is a name too.
  const typeWhenMade = Object.hasOwn(typesWhenMade, tab) ? typesWhenMade[tab] : undefined;
  const typeNow = Object.hasOwn(slab.types, tab) ? slab.types[tab] : undefined;
  if (typeWhenMade === undefined || typeNow === undefined || typeWhenMade === typeNow) return null;
  if (!Object.hasOwn(TAB_TYPES, typeWhenMade)) return null;
  return `The slab’s ${tab} tab was ${TAB_TYPES[typeWhenMade].words} when this change was made and is ${TAB_TYPES[typeNow].words} now.`;
}

function sorted(slab, change, typesWhenMade) {
  const { tab } = change;
  const anotherType = whyTabIsAnotherType(slab, tab, typesWhenMade);
  if (anotherType !== null) return { status: "rejected", reason: anotherType };
  // hasOwn: a tab's name can come from a file, and `constructor` is a name too.
  const headers = Object.hasOwn(slab.headers, tab) ? slab.headers[tab] : [];
  const missing = headersWritten(change).find((header) => !headers.includes(header));
  if (missing !== undefined) return { status: "rejected", reason: `The slab’s ${tab} tab has no ${missing} column.` };
  const rows = Object.hasOwn(slab.tabs, tab) ? slab.tabs[tab] : [];
  if (change.kind === "added") {
    const isThere = rows.some((row) => rowsAreEqual(change.after, cellsOf(row)) && rowsAreEqual(cellsOf(row), change.after));
    return isThere ? { status: "already-there" } : { status: "ready" };
  }
  const row = rows.find((candidate) => candidate[ROW_NUMBER] === change.rowNumber);
  // A removal empties the whole row, so a cell under a column the slab has gained since is a
  // difference too; a changed cell leaves such a column alone.
  if (row === undefined || !isAsItWas(change.before, row, { andHoldsNothingMore: change.kind === "removed" })) {
    return { status: "rejected", reason: `Row ${change.rowNumber} of the slab’s ${tab} tab is not as it was when this change was made.` };
  }
  if (change.kind === "removed") {
    return row[ROW_IS_FIXED]
      ? { status: "rejected", reason: `Row ${change.rowNumber} of the slab’s ${tab} tab holds a formula, so it is removed in the spreadsheet.` }
      : { status: "ready" };
  }
  const formula = headersWritten(change).find((header) => row[ROW_FORMULAS].includes(header));
  if (formula !== undefined) {
    return { status: "rejected", reason: `The ${formula} cell of row ${change.rowNumber} of the slab’s ${tab} tab holds a formula, which is changed in the spreadsheet.` };
  }
  return { status: "ready" };
}

/** `changes`, made on `slab`, without what they say of the days' rhythm column: a swap saved on
 *  the site is not carried to a newer slab, whose own rhythm stands. The fourteen cells only read
 *  together, so they could not be approved or left one at a time, and a newer slab may already
 *  say the days the other way round. A change to a day's row keeps its other cells, and one that
 *  was the swap alone is no change. */
export function withoutTheSwap(slab, changes) {
  const daysTab = tabOfType(slab.types, "days");
  const rhythm = daysTab === null ? null : rhythmIn(slab.headers[daysTab]);
  if (rhythm === null) return changes;
  const without = (cells) => Object.fromEntries(Object.entries(cells).filter(([header]) => header !== rhythm.header));
  return changes
    .map((change) => (change.tab === daysTab && change.kind === "changed" ? { ...change, before: without(change.before), after: without(change.after) } : change))
    .filter((change) => change.kind !== "changed" || changedHeaders(change).length > 0);
}

/** Sort each of `changes` (changes.js) against `slab`, a slab that read. `typesWhenMade` gives each
 *  tab the type it was when the changes were made (tab-types.js): a change to a tab that is another
 *  type in `slab` is rejected for that. Resolves a list in the same order of `{ change, status }`,
 *  `status` one of `"ready"`, `"already-there"` and `"rejected"`, the last with its `reason` in a
 *  sentence. A change that cannot even be sorted is rejected, and no other with it. */
export function sortChanges(slab, changes, typesWhenMade = slab.types) {
  return changes.map((change) => {
    try {
      return { change, ...sorted(slab, change, typesWhenMade) };
    } catch {
      return { change, status: "rejected", reason: "The site could not work out where this change goes." };
    }
  });
}

/** The patcher's edits for some changes, and which change each edit is for. */
function editsOf(changes) {
  const edits = [];
  const changeOfEdit = [];
  changes.forEach((change, index) => {
    const own = [];
    if (change.kind === "removed") own.push({ kind: "remove", tab: change.tab, rowNumber: change.rowNumber });
    else if (change.kind === "added") {
      own.push({ kind: "append", tab: change.tab, cells: Object.fromEntries(headersWritten(change).map((header) => [header, change.after[header]])) });
    } else {
      for (const header of headersWritten(change)) own.push({ kind: "set", tab: change.tab, rowNumber: change.rowNumber, header, value: change.after[header] ?? null });
    }
    edits.push(...own);
    changeOfEdit.push(...own.map(() => index));
  });
  return { edits, changeOfEdit };
}

/** Write `changes` into the slab and read the result. Resolves `{ ok: true, bytes, slab }`, or
 *  `{ ok: false, reason, culprit }`, `culprit` the index of the change the patcher refused, or
 *  null when the whole did not read or something threw. */
async function attempt(bytes, fortName, changes) {
  try {
    const { edits, changeOfEdit } = editsOf(changes);
    const patched = await patchSlab(bytes, edits);
    if (!patched.ok) return { ok: false, reason: patched.reason, culprit: patched.editIndex === null ? null : changeOfEdit[patched.editIndex] };
    const slab = await readSlab(patched.bytes, fortName);
    return slab.ok ? { ok: true, bytes: patched.bytes, slab } : { ok: false, reason: slab.reason, culprit: null };
  } catch {
    return { ok: false, reason: "The site could not write this change into the slab.", culprit: null };
  }
}

/** Take `changes`, the approved ones, into the slab `bytes` of the fort `fortName`. Resolves
 *  `{ bytes, taken, rejected }`: the slab with every change of `taken` in it, which reads as a slab,
 *  and `rejected`, a list of `{ change, reason }` for each change that could not go in. With
 *  nothing taken, `bytes` is the slab as it came.
 *
 *  When the changes together do not read, one whose removal lets the rest read is looked for and
 *  taken out. When no single removal helps, more than one is at fault: each is tried on its own and
 *  those that do not read alone are taken out, with their own reasons. Only when each reads alone
 *  and they do not read together is the last taken out. And so on until what is left reads. */
export async function takeChanges(bytes, fortName, changes) {
  let remaining = [...changes];
  const rejected = [];
  while (remaining.length > 0) {
    const whole = await attempt(bytes, fortName, remaining);
    if (whole.ok) return { bytes: whole.bytes, taken: remaining, rejected };
    let culprit = whole.culprit;
    let withoutIt = null;
    if (culprit === null) {
      for (let index = 0; index < remaining.length && culprit === null && remaining.length > 1; index += 1) {
        const rest = remaining.filter((unused, position) => position !== index);
        const result = await attempt(bytes, fortName, rest);
        if (result.ok) {
          culprit = index;
          withoutIt = { bytes: result.bytes, taken: rest };
        }
      }
      if (culprit === null && remaining.length > 1) {
        const alone = await Promise.all(remaining.map((change) => attempt(bytes, fortName, [change])));
        if (alone.some((result) => !result.ok)) {
          alone.forEach((result, index) => { if (!result.ok) rejected.push({ change: remaining[index], reason: result.reason }); });
          remaining = remaining.filter((unused, index) => alone[index].ok);
          continue;
        }
      }
      if (culprit === null) culprit = remaining.length - 1;
    }
    rejected.push({ change: remaining[culprit], reason: whole.reason });
    if (withoutIt !== null) return { ...withoutIt, rejected };
    remaining = remaining.filter((unused, position) => position !== culprit);
  }
  return { bytes, taken: [], rejected };
}
