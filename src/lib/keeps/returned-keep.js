// A keep that comes back to its Champion: which of its holder's changes can go into the slab, and
// the slab with the approved ones in it.
//
// A knight changes their keep, on the site or in the file, and sends the file back. Everything in it
// is a request. Nothing the file says about itself is trusted: who the knight is comes from the row
// of the Keep panel Upload was pressed on, and which rows are theirs is worked out again from the
// Champion's own slab (knights-rows.js). The file only says what its holder wants changed, as what
// differs between the rows it was handed and the rows it has now (changes.js).
//
// A keep is taken in only while no changes are saved on the site, so the slab it goes into is the
// profile's and there is one answer to "what does the slab say now".
import { MOST_CHARACTERS_IN_A_CODE, NAME_HEADER } from "../slab/contract.js";
import { isTheGuestsKeepRow, namesTheGuestsKeep } from "../slab/guests-row.js";
import { BETWEEN_PEOPLE, normalizeName, peopleNamed } from "../slab/normalize.js";
import { ROW_FORMULAS, ROW_NUMBER } from "../slab/row-facts.js";
import { tabOfType } from "../slab/tab-types.js";
import { changedHeaders, changesBetween, sameValue } from "./changes.js";
import { guestsOwnRow } from "./guests-own-row.js";
import { whoseKeep, wordForKeep } from "./keep-words.js";
import { HEADERS_ONLY_A_CHAMPION_CHANGES, TABS_A_KNIGHT_ADDS_TO, WHY_NO_KNIGHT_NAMES_A_ROW_GUEST } from "./knights-keep.js";
import { codesOf, headerThatSaysWhose, isOneOfTheirRows, knightsPeople } from "./knights-rows.js";
import { readKeepText, typesOfKeep } from "./read-keep.js";
import { deleteSavedChanges, lineOfRejected, makeSavedSlabTheProfiles, readSlabsOf, slabTextsOf, storeSlabWithItsFile } from "./saved-slab.js";
import { sortChanges, takeChanges, whyTabIsAnotherType } from "./take-changes.js";

const cellsOf = (row) => Object.fromEntries(Object.entries(row));
const rowsOfTab = (slab, tab) => (Object.hasOwn(slab.tabs, tab) ? slab.tabs[tab] : []);
/** The rows of the slab's people tab, whichever tab that is. */
const peopleRowsOf = (slab) => rowsOfTab(slab, tabOfType(slab.types, "people"));

/** Read the text of a file as the keep of `holder`, the `{ type, person }` of the row Upload was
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
    const whose = person === null ? `a ${type}’s ${wordForKeep(type)}` : whoseKeep(type, person);
    return { ok: false, reason: `That file is ${whose}, and Upload was pressed on ${holder.person}’s ${wordForKeep(holder.type)}.` };
  }
  return { ok: true, keep: read.keep };
}

/** What `keep`, a keep that read, asks to change: on every tab it carries, what differs between
 *  the rows it says it was handed and those rows now, with every row that has no row of the slab.
 *  A row added to a tab that is not a knight's is among them, so that it is shown and refused. A
 *  row of the slab the keep was not handed is no request at all, whatever the file did to it. */
function requestsOf(keep) {
  const before = {};
  const after = {};
  for (const stone of keep.stones) {
    for (const tab of Object.keys(stone.tabs)) {
      before[tab] = stone.handedOut?.[tab] ?? [];
      const handedOut = new Set(before[tab].map((row) => row.rowNumber));
      after[tab] = stone.tabs[tab]
        .map((row, index) => ({ rowNumber: stone.rowNumbers[tab][index], cells: row }))
        .filter((row) => row.rowNumber === null || handedOut.has(row.rowNumber));
    }
  }
  return changesBetween(before, after);
}

/** Why `change` is not one the knight `person` may ask for, in a sentence, or null when it is. */
function whyNotTheirs(slab, change, person, people, everyCode) {
  const { tab } = change;
  const type = slab.types[tab];
  const whose = headerThatSaysWhose(type);
  if (whose === null) return `The ${tab} tab is the fort’s, and only its Champion changes it.`;
  if (change.kind !== "changed" && !TABS_A_KNIGHT_ADDS_TO.includes(tab)) {
    return `A row is ${change.kind} on the ${tab} tab by the fort’s Champion only.`;
  }
  if (change.kind !== "added") {
    const row = rowsOfTab(slab, tab).find((candidate) => candidate[ROW_NUMBER] === change.rowNumber);
    // A row the slab no longer has is said by the sorting every change gets.
    if (row !== undefined && !isOneOfTheirRows(type, cellsOf(row), people, everyCode)) {
      return `Row ${change.rowNumber} of the slab’s ${tab} tab is not ${person}’s to change.`;
    }
  }
  if (change.kind === "removed") return null;
  if (change.kind === "changed" && type === "people") {
    const locked = changedHeaders(change).find((header) => HEADERS_ONLY_A_CHAMPION_CHANGES.includes(header));
    if (locked !== undefined) return `${locked} is changed by the fort’s Champion only.`;
    if (changedHeaders(change).includes(NAME_HEADER) && namesTheGuestsKeep(change.after[NAME_HEADER])) return WHY_NO_KNIGHT_NAMES_A_ROW_GUEST;
  }
  // What a knight writes is held tighter than what they were handed, as their own Save holds it
  // (knights-keep.js): a cell they wrote names only their people, and a row handed out as shared
  // with someone else keeps the cell it came with.
  const wroteWhose = type !== "people" && (change.kind === "added" || changedHeaders(change).includes(whose));
  if (wroteWhose) {
    const written = Object.hasOwn(change.after, whose) ? change.after[whose] : null;
    // Both: a cell that is somebody else's whole code, with an `&` in it, would otherwise be read
    // as its parts.
    if (peopleNamed(written, people) === null || !isOneOfTheirRows(type, change.after, people, everyCode)) return `${whose} has to name ${person} or someone ${person} is responsible for, and nobody else.`;
  } else if (!isOneOfTheirRows(type, change.after, people, everyCode)) {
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
  const whose = headerThatSaysWhose(slab.types[change.tab]);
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
  const peopleRows = peopleRowsOf(slab).map(cellsOf);
  const people = knightsPeople(peopleRows, person, fortName);
  const everyCode = codesOf(peopleRows);
  const typesWhenMade = typesOfKeep(keep);
  return requestsOf(keep).map((change) => {
    try {
      // First, so that its reason is the one shown: whose a row is means nothing on a tab that is
      // no longer what the knight was handed.
      const reason = whyTabIsAnotherType(slab, change.tab, typesWhenMade) ?? whyNotTheirs(slab, change, person, people, everyCode);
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

/** The profile's slab ready to take a file into, with the file read against it. A file is taken in
 *  only while no changes are saved on the site, so with some saved `askAboutSavedChanges` is asked
 *  first. `readFile(fortName)` reads the file as what Upload was pressed for, of the fort
 *  `fortName`, and is asked again when the slab was read again. Resolves
 *  `{ ok: true, texts, slabs, keep, settled }`, or `{ ok: false, outcome }`, the outcome to hand
 *  back: refused or cancelled. */
async function slabReadyFor(profileId, readFile, askAboutSavedChanges) {
  let settled = null;
  const refused = (reason) => ({ ok: false, outcome: { status: "refused", reason, settled } });
  let texts = slabTextsOf(profileId);
  let slabs = await readSlabsOf(texts);
  if (!slabs.ok) return refused(slabs.reason);
  let returned = readFile(slabs.fortName);
  if (!returned.ok) return refused(returned.reason);

  if (texts.savedText !== null) {
    const answer = await askAboutSavedChanges(slabs.changes.length);
    if (answer !== "make" && answer !== "delete") return { ok: false, outcome: { status: "cancelled", settled } };
    const result = answer === "make" ? await makeSavedSlabTheProfiles(profileId, texts) : deleteSavedChanges(profileId, texts);
    if (!result.ok) return refused(result.reason);
    settled = answer === "make" ? "made" : "deleted";
    texts = slabTextsOf(profileId);
    // Another tab may have saved a change in the moment since. Going on would put it into the
    // profile's slab with the keep's, unasked.
    if (texts.savedText !== null) return refused("Another tab saved a change to the slab meanwhile, so the keep was not looked at. Press Upload again.");
    slabs = await readSlabsOf(texts);
    if (!slabs.ok) return refused(slabs.reason);
    // And the slab itself may be another by now, of another fort.
    returned = readFile(slabs.fortName);
    if (!returned.ok) return refused(returned.reason);
  }
  return { ok: true, texts, slabs, keep: returned.keep, settled };
}

/** Ask about `sorted`, the changes a keep asks for, and put the approved ones into the profile's
 *  slab. `ready` is what slabReadyFor resolved. Resolves takeReturnedKeep's "same", "cancelled",
 *  "refused" or "taken". */
async function takeSorted(ready, sorted, askAboutChanges) {
  const { texts, slabs, settled } = ready;
  if (sorted.length === 0) return { status: "same", settled };
  const approved = await askAboutChanges(sorted, slabs.fortName);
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
  if (!written.ok) return { status: "refused", reason: written.reason, settled };
  return { status: "taken", taken: result.taken, notTaken, stored: written.stored, settled };
}

/** Take a keep that came back into the slab of the profile `profileId`. `text` is the file's text
 *  and `holder` the `{ type, person }` of the row Upload was pressed on. The file is read and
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
  const ready = await slabReadyFor(profileId, (fortName) => readReturnedKeep(text, holder, fortName), askAboutSavedChanges);
  if (!ready.ok) return ready.outcome;
  const slab = ready.slabs.profiles;
  // The saved changes may have taken the person out of the slab, or given them another keep.
  const isStillNamed = peopleRowsOf(slab).some((row) => normalizeName(row.Code) === normalizeName(holder.person) && row.Keep === holder.type);
  if (!isStillNamed) return { status: "refused", reason: `The slab no longer names ${holder.person} a ${holder.type}’s ${wordForKeep(holder.type)}.`, settled: ready.settled };
  return takeSorted(ready, sortKnightsChanges(slab, ready.keep, holder.person, ready.slabs.fortName), askAboutChanges);
}

// ----- the Guest's keep -----
//
// Every guest of a fort is handed the same Guest's keep, so the file that comes back says who its
// guest is: the name in its row. With a name of the guest's own the row is saved as that guest on
// the slab, a row of its own beside the Guest's keep's, once the Champion ticks it in the pop-up a
// knight's changes are asked about in; a code that cannot go in, because someone of the fort has
// it, is typed again there, and nothing else is. With the name still Guest the file is the Guest's
// keep itself, and what was changed in its row is asked about the same way.

/** Read the text of a file as a Guest's keep of the fort `fortName`. Returns `{ ok: true, keep }`,
 *  or `{ ok: false, reason }` in one sentence. */
export function readReturnedGuestsKeep(text, fortName) {
  const read = readKeepText(text);
  if (!read.ok) return { ok: false, reason: read.reason };
  const { type, person, fort } = read.keep.meta;
  if (normalizeName(fort) !== normalizeName(fortName)) {
    return { ok: false, reason: `That file is of the fort ${fort}, and this profile’s slab is the fort ${fortName}’s.` };
  }
  if (type !== "Guest") {
    const whose = person === null ? `a ${type}’s ${wordForKeep(type)}` : whoseKeep(type, person);
    return { ok: false, reason: `That file is ${whose}, and Upload was pressed on the Guest’s keep.` };
  }
  return { ok: true, keep: read.keep };
}

const saysGuest = (value) => normalizeName(value) === normalizeName("Guest");

/** The row of a Guest's keep that is its guest's, as `{ cells, formulas }`, or null when the file
 *  has none (guests-own-row.js). */
function guestsRowOf(keep) {
  const own = guestsOwnRow(keep);
  return own === null ? null : { cells: own.cells, formulas: own.stone.formulas[own.tab][own.index] };
}

/** Why `typed` cannot be the code of a guest added to the people `rows`, in a sentence, or null
 *  when it can. */
function whyNotThisCode(rows, typed) {
  const code = String(typed ?? "").trim();
  if (code === "") return "A person of a fort is told by their code, and this guest has none.";
  if ([...code].length > MOST_CHARACTERS_IN_A_CODE) return `A Code is one to ${MOST_CHARACTERS_IN_A_CODE} characters, and ${code} is longer.`;
  if (rows.some((row) => normalizeName(row.Code) === normalizeName(code))) return `The slab already names someone ${code}, and each code must be different.`;
  return null;
}

/** What saves `guest` (guestsRowOf), a guest with a name of their own, on `slab`, as an entry
 *  for the Champion to approve: `{ change, status: "ready", isNew }`. The row whose name and code
 *  match theirs is given what the file says, and a row is added when none does. `change` is null
 *  when the slab already says it all. A new guest whose code cannot go into the slab, for want of
 *  one or because someone has it, also carries `code`, the one thing the Champion types:
 *  `{ label, value, why, whyNot(typed), withCode(typed) }`, the last giving the change with that
 *  code in it. A cell that holds a formula is the spreadsheet's, and whom a knight looks after is
 *  the Champion's to say, so neither is written. */
function entryThatSavesAGuest(slab, guest) {
  const tab = tabOfType(slab.types, "people");
  const rows = rowsOfTab(slab, tab);
  const name = String(guest.cells[NAME_HEADER]).trim();
  const code = normalizeName(guest.cells.Code);
  // A column the slab has lost since the keep was handed out has nowhere to go, in a new row as in a row brought up to date.
  const headers = Object.hasOwn(slab.headers, tab) ? slab.headers[tab] : [];
  const written = Object.fromEntries(Object.entries(guest.cells).filter(([header]) => header !== "Responsibility" && headers.includes(header) && !guest.formulas.includes(header)));
  written.Keep = "Guest";
  const theirs = code === "" ? undefined : rows.find((row) => saysGuest(row.Keep) && !isTheGuestsKeepRow(row) && normalizeName(row.Code) === code && normalizeName(row[NAME_HEADER]) === normalizeName(name));
  if (theirs !== undefined) {
    const before = cellsOf(theirs);
    const after = { ...before, ...Object.fromEntries(Object.entries(written).filter(([header]) => !theirs[ROW_FORMULAS].includes(header))) };
    const change = { kind: "changed", tab, rowNumber: theirs[ROW_NUMBER], before, after };
    return { change: changedHeaders(change).length === 0 ? null : change, status: "ready", isNew: false };
  }
  const change = { kind: "added", tab, after: written };
  const why = whyNotThisCode(rows, guest.cells.Code);
  if (why === null) return { change, status: "ready", isNew: true };
  return {
    change,
    status: "ready",
    isNew: true,
    code: {
      label: `Code for ${name}`,
      value: String(guest.cells.Code ?? "").trim(),
      why: `${why} Type a code for ${name} to save them under.`,
      whyNot: (typed) => whyNotThisCode(rows, typed),
      withCode: (typed) => ({ ...change, after: { ...written, Code: String(typed).trim() } }),
    },
  };
}

/** Sort what `keep`, the Guest's keep still named Guest, asks to change against `slab`: only its
 *  own row of the people tab is a guest's to change, and of that not what only a Champion says. */
export function sortGuestsChanges(slab, keep) {
  const peopleTab = tabOfType(slab.types, "people");
  const guestsRow = rowsOfTab(slab, peopleTab).find((row) => isTheGuestsKeepRow(row));
  const typesWhenMade = typesOfKeep(keep);
  const whyNotTheGuests = (change) => {
    if (change.tab !== peopleTab || change.kind !== "changed") return "A Guest’s keep changes only its own row of the people tab.";
    if (change.rowNumber !== guestsRow[ROW_NUMBER]) return `Row ${change.rowNumber} of the slab’s ${change.tab} tab is not the row of the Guest’s keep.`;
    const locked = changedHeaders(change).find((header) => HEADERS_ONLY_A_CHAMPION_CHANGES.includes(header));
    return locked === undefined ? null : `${locked} is changed by the fort’s Champion only.`;
  };
  return requestsOf(keep).map((change) => {
    try {
      const reason = whyTabIsAnotherType(slab, change.tab, typesWhenMade) ?? whyNotTheGuests(change);
      if (reason !== null) return { change, status: "rejected", reason };
      if (isAlreadySo(slab, change)) return { change, status: "rejected", reason: "The slab already says this." };
      return sortChanges(slab, [change])[0];
    } catch {
      return { change, status: "rejected", reason: "The site could not work out where this change goes." };
    }
  });
}

/** Take a Guest's keep that came back into the slab of the profile `profileId`. `text` is the
 *  file's text, and the questions are takeReturnedKeep's. Resolves what takeReturnedKeep does. A
 *  guest with a name of their own is one entry in `askAboutChanges`, the row to add or to bring up
 *  to the file, with the code to type when theirs cannot go in (entryThatSavesAGuest), and resolves:
 *  - `{ status: "guest-saved", name, code, isNew, stored }`: the guest's row is on the slab now,
 *    added or brought up to the file, under the code it went in with, and what became of the
 *    profile's stored file;
 *  - `{ status: "same", name }`: the slab already says everything the file does of that guest;
 *  - `{ status: "taken", taken: [], notTaken, stored: null }` when the Champion left it. */
export async function takeReturnedGuestsKeep({ profileId, text }, { askAboutSavedChanges, askAboutChanges }) {
  const ready = await slabReadyFor(profileId, (fortName) => readReturnedGuestsKeep(text, fortName), askAboutSavedChanges);
  if (!ready.ok) return ready.outcome;
  const { texts, slabs, keep, settled } = ready;
  const refused = (reason) => ({ status: "refused", reason, settled });
  const slab = slabs.profiles;
  if (!peopleRowsOf(slab).some((row) => isTheGuestsKeepRow(row))) return refused("The slab no longer has a row named Guest, so the fort hands out no Guest’s keep to take back.");
  const guest = guestsRowOf(keep);
  if (guest === null) return refused("That keep has no guest’s row in it.");
  if (!Object.hasOwn(guest.cells, NAME_HEADER) || namesTheGuestsKeep(guest.cells[NAME_HEADER])) return takeSorted(ready, sortGuestsChanges(slab, keep), askAboutChanges);

  const name = String(guest.cells[NAME_HEADER] ?? "").trim();
  if (name === "") return refused("The keep’s row has no name. Ask the guest to put their name in and send the keep again.");
  const entry = entryThatSavesAGuest(slab, guest);
  if (entry.change === null) return { status: "same", name, settled };
  const approved = await askAboutChanges([entry], slabs.fortName);
  if (approved === null) return { status: "cancelled", settled };
  if (approved.length === 0) return { status: "taken", taken: [], notTaken: [lineOfRejected(entry.change, "You left it.")], stored: null, settled };
  const [change] = approved;
  // What the pop-up held the code to is held again here: the answer is only a request too.
  if (entry.code !== undefined && entry.code.whyNot(change.after.Code) !== null) return refused(`${name} was not saved on the slab. ${entry.code.whyNot(change.after.Code)}`);
  const result = await takeChanges(slabs.working.bytes, slabs.fortName, [change]);
  if (result.taken.length === 0) return refused(`${name} was not saved on the slab. ${result.rejected[0].reason}`);
  const written = await storeSlabWithItsFile(texts, slabs.name, result.bytes);
  if (!written.ok) return refused(written.reason);
  return { status: "guest-saved", name, code: String(change.after.Code).trim(), isNew: entry.isNew, stored: written.stored, settled };
}
