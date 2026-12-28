// A keep that comes back to its Champion: which of its holder's changes can go into the slab, and
// the slab with the approved ones in it.
//
// A knight changes their keep, on the site or in the file, and sends the file back. Everything in it
// is a request. Nothing the file says about itself is trusted: who the knight is comes from the row
// of the Keep panel Replace was pressed on, and which rows are theirs is worked out again from the
// Champion's own slab (knights-rows.js). The file only says what its holder wants changed, as what
// differs between the rows it was handed and the rows it has now (changes.js).
//
// A keep is taken in only while no changes are saved on the site, so the slab it goes into is the
// profile's and there is one answer to "what does the slab say now".
import { DAYS_IN_A_FORTNIGHT } from "../slab/contract.js";
import { BETWEEN_PEOPLE, normalizeName, peopleNamed } from "../slab/normalize.js";
import { ROW_FORMULAS, ROW_NUMBER } from "../slab/row-facts.js";
import { changedHeaders, changesBetween, sameValue } from "./changes.js";
import { wordForKeep } from "./keep-words.js";
import { HEADERS_ONLY_A_CHAMPION_CHANGES, TABS_A_KNIGHT_ADDS_TO } from "./knights-keep.js";
import { HEADER_THAT_SAYS_WHOSE, codesOf, isOneOfTheirRows, knightsPeople } from "./knights-rows.js";
import { readKeepText } from "./read-keep.js";
import { deleteSavedChanges, lineOfRejected, makeSavedSlabTheProfiles, readSlabsOf, slabTextsOf, storeSlabWithItsFile } from "./saved-slab.js";
import { sortChanges, takeChanges } from "./take-changes.js";

const PEOPLE_TAB = "Friends&Family";
const DAYS_TAB = "Operations";

const cellsOf = (row) => Object.fromEntries(Object.entries(row));
const rowsOfTab = (slab, tab) => (Object.hasOwn(slab.tabs, tab) ? slab.tabs[tab] : []);

/** Read the text of a file as the keep of `holder`, the `{ type, person }` of the row Replace was
 *  pressed on, of the fort `fortName`. Returns `{ ok: true, keep }`, or `{ ok: false, reason }` in
 *  one sentence: not a keep this site reads, another fort's, with both names said, or not that
 *  person's keep. */
export function readReturnedKeep(text, holder, fortName) {
  const read = readKeepText(text);
  if (!read.ok) return { ok: false, reason: read.reason };
  const { type, person, fort } = read.keep.meta;
  if (normalizeName(fort) !== normalizeName(fortName)) {
    return { ok: false, reason: `That file is of the fort ${fort}, and this profile’s slab is the fort ${fortName}’s.` };
  }
  if (type !== holder.type || normalizeName(person) !== normalizeName(holder.person)) {
    const whose = person === null ? `a ${type}’s ${wordForKeep(type)}` : `${person}’s ${wordForKeep(type)}`;
    return { ok: false, reason: `That file is ${whose}, and Replace was pressed on ${holder.person}’s ${wordForKeep(holder.type)}.` };
  }
  return { ok: true, keep: read.keep };
}

/** What `keep`, a keep that read, asks to change: on every tab it carries, what differs between
 *  the rows it says it was handed and those rows now, with every row that has no row of the slab.
 *  A row added to a tab that is not a knight's is among them, so that it is shown and refused. A
 *  row of the slab the keep was not handed is no request at all, whatever the file did to it. */
function requestsOf(keep, slab) {
  const before = {};
  const after = {};
  for (const stone of keep.stones) {
    // A default day is in no row of the slab, and nobody added it: the days of a keep made while
    // the slab's `Operations` was empty, whatever the slab holds by now. Believing the file about
    // this only passes over rows that would be refused.
    const daysAreDefault = rowsOfTab(slab, DAYS_TAB).length === 0 || stone.fortnight?.operationsAreDefault === true;
    for (const tab of Object.keys(stone.tabs)) {
      before[tab] = stone.handedOut?.[tab] ?? [];
      const handedOut = new Set(before[tab].map((row) => row.rowNumber));
      // Only as many as a fortnight has days: a row added beside them is a request like any other.
      let defaultDaysLeft = tab === DAYS_TAB && daysAreDefault ? DAYS_IN_A_FORTNIGHT : 0;
      after[tab] = stone.tabs[tab]
        .map((row, index) => ({ rowNumber: stone.rowNumbers[tab][index], cells: row }))
        .filter((row) => {
          if (row.rowNumber !== null) return handedOut.has(row.rowNumber);
          defaultDaysLeft -= 1;
          return defaultDaysLeft < 0;
        });
    }
  }
  return changesBetween(before, after);
}

/** Why `change` is not one the knight `person` may ask for, in a sentence, or null when it is. */
function whyNotTheirs(slab, change, person, people, everyCode) {
  const { tab } = change;
  if (!Object.hasOwn(HEADER_THAT_SAYS_WHOSE, tab)) return `The ${tab} tab is the fort’s, and only its Champion changes it.`;
  if (change.kind !== "changed" && !TABS_A_KNIGHT_ADDS_TO.includes(tab)) {
    return `A row is ${change.kind} on the ${tab} tab by the fort’s Champion only.`;
  }
  if (change.kind !== "added") {
    const row = rowsOfTab(slab, tab).find((candidate) => candidate[ROW_NUMBER] === change.rowNumber);
    // A row the slab no longer has is said by the sorting every change gets.
    if (row !== undefined && !isOneOfTheirRows(tab, cellsOf(row), people, everyCode)) {
      return `Row ${change.rowNumber} of the slab’s ${tab} tab is not ${person}’s to change.`;
    }
  }
  if (change.kind === "removed") return null;
  if (change.kind === "changed" && tab === PEOPLE_TAB) {
    const locked = changedHeaders(change).find((header) => HEADERS_ONLY_A_CHAMPION_CHANGES.includes(header));
    if (locked !== undefined) return `${locked} is changed by the fort’s Champion only.`;
  }
  // What a knight writes is held tighter than what they were handed, as their own Save holds it
  // (knights-keep.js): a cell they wrote names only their people, and a row handed out as shared
  // with someone else keeps the cell it came with.
  const whose = HEADER_THAT_SAYS_WHOSE[tab];
  const wroteWhose = tab !== PEOPLE_TAB && (change.kind === "added" || changedHeaders(change).includes(whose));
  if (wroteWhose) {
    const written = Object.hasOwn(change.after, whose) ? change.after[whose] : null;
    // Both: a cell that is somebody else's whole code, with an `&` in it, would otherwise be read
    // as its parts.
    if (peopleNamed(written, people) === null || !isOneOfTheirRows(tab, change.after, people, everyCode)) return `${whose} has to name ${person} or someone ${person} is responsible for, and nobody else.`;
  } else if (!isOneOfTheirRows(tab, change.after, people, everyCode)) {
    return `The row would name nobody ${person} changes rows for.`;
  }
  return null;
}

/** Whether the slab's row already holds what a changed row asks for, as it does when the same keep
 *  comes back a second time. */
function isAlreadySo(slab, change) {
  if (change.kind !== "changed") return false;
  const row = rowsOfTab(slab, change.tab).find((candidate) => candidate[ROW_NUMBER] === change.rowNumber);
  if (row === undefined) return false;
  // A formula's cell holds its last result, which the spreadsheet may have worked out again. A
  // change that writes one is said to, by the sorting every change gets.
  if (changedHeaders(change).some((header) => row[ROW_FORMULAS].includes(header))) return false;
  return Object.keys(change.before).filter((header) => !row[ROW_FORMULAS].includes(header)).every((header) => sameValue(Object.hasOwn(change.after, header) ? change.after[header] : null, Object.hasOwn(row, header) ? row[header] : null));
}

/** For a removal of a row that names several people: `{ others, withoutTheKnight }`, the others as
 *  the fort wrote their codes, and the change that takes only the knight's code out of the cell,
 *  which is null when the knight's code is not in it (the row was one of their people's). Null for
 *  a row that names one person. */
function sharedWith(slab, change, person, everyCode) {
  const whose = HEADER_THAT_SAYS_WHOSE[change.tab];
  const cell = change.before[whose];
  const named = peopleNamed(cell, everyCode);
  if (named === null || named.length < 2) return null;
  const own = normalizeName(person);
  const parts = String(cell).split(BETWEEN_PEOPLE).map((part) => part.trim());
  const others = parts.filter((part) => normalizeName(part) !== own);
  const withoutTheKnight = named.includes(own)
    ? { kind: "changed", tab: change.tab, rowNumber: change.rowNumber, before: change.before, after: { ...change.before, [whose]: others.join(String(cell).includes(` ${BETWEEN_PEOPLE} `) ? ` ${BETWEEN_PEOPLE} ` : BETWEEN_PEOPLE) } }
    : null;
  return { others, withoutTheKnight };
}

/** Sort what `keep` asks to change against `slab`, the Champion's slab as read, for the knight
 *  `person` of the fort `fortName`. Resolves take-changes.js's list, `{ change, status }` with a
 *  `reason` when rejected. A removal that is ready and whose row names several people also carries
 *  `shared` (sharedWith). A change that cannot even be sorted is rejected, and no other with it. */
export function sortKnightsChanges(slab, keep, person, fortName) {
  const peopleRows = rowsOfTab(slab, PEOPLE_TAB).map(cellsOf);
  const people = knightsPeople(peopleRows, person, fortName);
  const everyCode = codesOf(peopleRows);
  return requestsOf(keep, slab).map((change) => {
    try {
      const reason = whyNotTheirs(slab, change, person, people, everyCode);
      if (reason !== null) return { change, status: "rejected", reason };
      if (isAlreadySo(slab, change)) return { change, status: "rejected", reason: "The slab already says this." };
      const [entry] = sortChanges(slab, [change]);
      const shared = entry.status === "ready" && change.kind === "removed" ? sharedWith(slab, change, person, everyCode) : null;
      return shared === null ? entry : { ...entry, shared };
    } catch {
      return { change, status: "rejected", reason: "The site could not work out where this change goes." };
    }
  });
}

/** Take a keep that came back into the slab of the profile `profileId`. `text` is the file's text
 *  and `holder` the `{ type, person }` of the row Replace was pressed on. The file is read and
 *  checked before anything is asked. The two questions are the caller's to put on a screen:
 *
 *  - `askAboutSavedChanges(count)`, asked when changes are saved on the site, since a keep is taken
 *    in only while there are none: resolves `"make"` (the saved slab becomes the profile's),
 *    `"delete"` (every saved change is deleted) or null to cancel;
 *  - `askAboutChanges(sorted)`, given every change the keep asks for (sortKnightsChanges):
 *    resolves the changes approved, a shared removal's `withoutTheKnight` standing for "keep it
 *    for the others", or null to cancel.
 *
 *  Resolves one of these, each with `settled`: `"made"`, `"deleted"` or null, what became of the
 *  saved changes on the way, which holds even when nothing was taken.
 *  - `{ status: "refused", reason }`;
 *  - `{ status: "cancelled" }`;
 *  - `{ status: "same" }`: the keep asks for nothing, which is not to say the file is as it was
 *    handed out: what it did to rows that are not its holder's is no request;
 *  - `{ status: "taken", taken, notTaken, stored }`: the changes now in the profile's slab, one
 *    line for each that is not, left or rejected, and what became of the profile's stored file
 *    (storeSlabWithItsFile), null when nothing went in and nothing was stored. */
export async function takeReturnedKeep({ profileId, holder, text }, { askAboutSavedChanges, askAboutChanges }) {
  let settled = null;
  const refused = (reason) => ({ status: "refused", reason, settled });
  let texts = slabTextsOf(profileId);
  let slabs = await readSlabsOf(texts);
  if (!slabs.ok) return refused(slabs.reason);
  const returned = readReturnedKeep(text, holder, slabs.fortName);
  if (!returned.ok) return refused(returned.reason);

  if (texts.savedText !== null) {
    const answer = await askAboutSavedChanges(slabs.changes.length);
    if (answer !== "make" && answer !== "delete") return { status: "cancelled", settled };
    const result = answer === "make" ? await makeSavedSlabTheProfiles(profileId, texts) : deleteSavedChanges(profileId, texts);
    if (!result.ok) return refused(result.reason);
    settled = answer === "make" ? "made" : "deleted";
    texts = slabTextsOf(profileId);
    // Another tab may have saved a change in the moment since. Going on would put it into the
    // profile's slab with the keep's, unasked.
    if (texts.savedText !== null) return refused("Another tab saved a change to the slab meanwhile, so the keep was not looked at. Press Replace again.");
    slabs = await readSlabsOf(texts);
    if (!slabs.ok) return refused(slabs.reason);
    // And the slab itself may be another by now, of another fort.
    const stillTheirs = readReturnedKeep(text, holder, slabs.fortName);
    if (!stillTheirs.ok) return refused(stillTheirs.reason);
  }
  const slab = slabs.profiles;
  // The saved changes may have taken the person out of the slab, or given them another keep.
  const isStillNamed = rowsOfTab(slab, PEOPLE_TAB).some((row) => normalizeName(row.Code) === normalizeName(holder.person) && row.Keep === holder.type);
  if (!isStillNamed) return refused(`The slab no longer names ${holder.person} a ${holder.type}’s ${wordForKeep(holder.type)}.`);

  const sorted = sortKnightsChanges(slab, returned.keep, holder.person, slabs.fortName);
  if (sorted.length === 0) return { status: "same", settled };
  const approved = await askAboutChanges(sorted);
  if (approved === null) return { status: "cancelled", settled };
  const result = await takeChanges(slabs.working.bytes, slabs.fortName, approved);
  const wasAnswered = (entry) => approved.includes(entry.change) || (entry.shared?.withoutTheKnight != null && approved.includes(entry.shared.withoutTheKnight));
  const notTaken = [
    ...sorted.filter((entry) => entry.status === "rejected").map((entry) => lineOfRejected(entry.change, entry.reason)),
    ...sorted.filter((entry) => entry.status !== "rejected" && !wasAnswered(entry))
      .map((entry) => lineOfRejected(entry.change, entry.status === "already-there" ? "The slab already has a row like it." : "You left it.")),
    ...result.rejected.map((entry) => lineOfRejected(entry.change, entry.reason)),
  ];
  if (result.taken.length === 0) return { status: "taken", taken: [], notTaken, stored: null, settled };
  const written = await storeSlabWithItsFile(texts, slabs.name, result.bytes);
  if (!written.ok) return refused(written.reason);
  return { status: "taken", taken: result.taken, notTaken, stored: written.stored, settled };
}
