// A Champion's two slabs: the profile's slab, as it was uploaded, and the saved slab, which is the
// profile's with the changes made on the site.
//
// What a Champion types on an options page is nowhere until Save. Save writes it into a copy of the
// slab, and that copy is the saved slab: stored in this browser beside the profile's, only while
// the two differ, and not part of the profile. The pages go on drawing the profile's stored file,
// which is made from the profile's slab, until the saved slab is made the profile's.
//
// The changes saved are never listed anywhere: they are what differs between the two slabs' rows
// (changes.js). Every write here is all or nothing and is refused when another tab wrote first
// (writeTogether in profile-keeps.js).
import { fortNameOfSlab } from "../slab/fort-name.js";
import { normalizeName } from "../slab/normalize.js";
import { patchSlab } from "../slab/patch-slab.js";
import { readSlab } from "../slab/read-slab.js";
import { changesBetween, describeChange, rowsOfSlab } from "./changes.js";
import { keepKey, savedKeepKey, storedKeepText, storedSavedKeepText } from "./keep-store.js";
import { keepsOfSlab } from "./keeps-of-slab.js";
import { COMMIT_SAVED_KEEP_LABEL } from "./saved-keep.js";
import { ProfileChanged, StoreChanged, readActiveKeep, writeTogether } from "./profile-keeps.js";
import { readKeepText } from "./read-keep.js";
import { savedSlabKey, slabKey, slabOfText, slabText, storedSavedSlabText, storedSlabText } from "./slab-store.js";
import { sortChanges, takeChanges, withoutTheSwap } from "./take-changes.js";

const UNREADABLE_SAVED_CHANGES = "The changes saved on this site can no longer be read. The Profile page deletes them.";

/** What a profile's two slabs are stored as now: `{ profileId, slabText, savedText }`, each text
 *  null when there is none. A page keeps this from when it drew, and hands it back with what it
 *  writes, so a write made from something another tab has since replaced is refused. */
export function slabTextsOf(profileId) {
  return { profileId, slabText: storedSlabText(profileId), savedText: storedSavedSlabText(profileId) };
}

/** Read both slabs of `texts` (slabTextsOf). Resolves `{ ok: false, reason }`, or
 *  `{ ok: true, name, fortName, profiles, working, changes }`: the profile's slab as read, the slab
 *  the site is working on as `{ bytes, slab }` (the saved one, or the profile's when nothing is
 *  saved), and the changes between the two. */
export async function readSlabsOf(texts) {
  const stored = texts.slabText === null ? null : slabOfText(texts.slabText);
  if (stored === null) return { ok: false, reason: "No slab is saved on this profile." };
  const fortName = fortNameOfSlab(stored.name);
  const profiles = await readSlab(stored.bytes, fortName);
  if (!profiles.ok) return { ok: false, reason: `The slab saved on this profile no longer reads. ${profiles.reason}` };
  if (texts.savedText === null) return { ok: true, name: stored.name, fortName, profiles, working: { bytes: stored.bytes, slab: profiles }, changes: [] };
  const saved = slabOfText(texts.savedText);
  if (saved === null) return { ok: false, reason: UNREADABLE_SAVED_CHANGES };
  const savedSlab = await readSlab(saved.bytes, fortName);
  if (!savedSlab.ok) return { ok: false, reason: `The slab with the changes saved on this site no longer reads. ${savedSlab.reason}` };
  return {
    ok: true, name: stored.name, fortName, profiles, working: { bytes: saved.bytes, slab: savedSlab },
    changes: changesBetween(rowsOfSlab(profiles), rowsOfSlab(savedSlab), { rowsWithNewNumbersAreAdded: true }),
  };
}

/** Save `edits`, the patcher's (patch-slab.js), into the saved slab of `texts` (slabTextsOf, as the
 *  page read them). The slab they are written into is the saved one, or the profile's when nothing
 *  is saved yet. Resolves `{ ok: false, reason, editIndex }`, `editIndex` the edit the patcher
 *  refused or null, with nothing stored; or `{ ok: true, name, texts, working, changes }`, the slab's
 *  file name, the texts as they are stored now, the slab as read, and every change now saved. A save that leaves the two
 *  slabs with the same rows removes the saved slab. */
export async function saveEdits(texts, edits) {
  const slabs = await readSlabsOf(texts);
  if (!slabs.ok) return { ok: false, reason: slabs.reason, editIndex: null };
  // A row removed in an earlier save is an empty line of the saved slab. A row added now goes under
  // the last row of the profile's slab all the same, so that it is never taken for that row changed.
  const appendBelow = Object.fromEntries(Object.entries(rowsOfSlab(slabs.profiles))
    .filter(([, rows]) => rows.some((row) => row.rowNumber !== null))
    .map(([tab, rows]) => [tab, Math.max(...rows.map((row) => row.rowNumber ?? 0))]));
  const patched = await patchSlab(slabs.working.bytes, edits, { appendBelow });
  if (!patched.ok) return { ok: false, reason: patched.reason, editIndex: patched.editIndex };
  const slab = await readSlab(patched.bytes, slabs.fortName);
  if (!slab.ok) return { ok: false, reason: slab.reason, editIndex: null };
  const changes = changesBetween(rowsOfSlab(slabs.profiles), rowsOfSlab(slab), { rowsWithNewNumbersAreAdded: true });
  const savedText = changes.length === 0 ? null : slabText(slabs.name, patched.bytes);
  try {
    writeTogether(
      texts.profileId,
      { [slabKey(texts.profileId)]: texts.slabText, [savedSlabKey(texts.profileId)]: texts.savedText },
      { [savedSlabKey(texts.profileId)]: savedText },
    );
  } catch (error) {
    return { ok: false, reason: error.message, editIndex: null };
  }
  return { ok: true, name: slabs.name, texts: { ...texts, savedText }, working: { bytes: patched.bytes, slab }, changes };
}

const NOT_AS_SHOWN = "The saved changes are not as this page shows them any more, so nothing was done. Reload the page to see them as they are.";

/** Whether the two slabs stored for a profile are still the ones a page drew. `shown` is the
 *  texts the page read (slabTextsOf), or null for a page that shows no change of its own. */
function isStillAsShown(texts, shown) {
  return shown === null || (texts.slabText === shown.slabText && texts.savedText === shown.savedText);
}

/** Make the saved slab the profile's slab. A page that drew the changes passes `shown`, the texts
 *  it read, and is refused when another tab has changed them since. The profile's stored file is made again from it when the
 *  slab still makes a file of the same type for the same person, and is otherwise left as it is: no
 *  file is ever replaced by one of another type, and a profile with no file stays without one.
 *
 *  Resolves `{ ok: false, reason }` with nothing changed, or `{ ok: true, stored }`, `stored` one
 *  of `"remade"`, `"left"` (the slab no longer makes that file) and `"none"`. */
export async function makeSavedSlabTheProfiles(profileId, shown = null) {
  const texts = slabTextsOf(profileId);
  if (!isStillAsShown(texts, shown)) return { ok: false, reason: NOT_AS_SHOWN };
  if (texts.savedText === null) return { ok: false, reason: "No changes are saved, so the profile’s slab is as it was." };
  const saved = slabOfText(texts.savedText);
  if (saved === null) return { ok: false, reason: UNREADABLE_SAVED_CHANGES };
  const written = await storeSlabWithItsFile(texts, saved.name, saved.bytes);
  return written.ok || !written.doesNotRead ? written : { ok: false, reason: `The slab with the saved changes no longer reads, so it was not made the profile’s. ${written.reason}` };
}

/** Store `bytes`, a slab under the file name `name`, as the profile's slab with no saved slab
 *  beside it, and make the profile's stored file again from it, all together. `texts` is the two
 *  slabs as the caller read them (slabTextsOf), and the write is refused when they have changed.
 *  The stored file is made again when the slab makes a file of the same type for the same person,
 *  and is otherwise left as it is. A keep with changes saved to it on the site (saved-keep.js) is
 *  not made again over them: the write is refused, in a sentence that says where they are settled.
 *
 *  Resolves `{ ok: true, stored }`, `stored` one of `"remade"`, `"left"` and `"none"`, or
 *  `{ ok: false, reason }` with nothing changed, `doesNotRead` true when the slab made no keeps. */
export async function storeSlabWithItsFile(texts, name, bytes) {
  const { profileId } = texts;
  // Read before the slab's keeps are made, which takes a moment: a change another tab saves to
  // the keep meanwhile then refuses the write.
  const savedKeepText = storedSavedKeepText(profileId);
  const made = await keepsOfSlab(bytes, fortNameOfSlab(name));
  if (!made.ok) return { ok: false, reason: made.reason, doesNotRead: true };
  const keepText = storedKeepText(profileId);
  const write = { [slabKey(profileId)]: slabText(name, bytes), [savedSlabKey(profileId)]: null };
  let stored = "none";
  if (keepText !== null) {
    const file = readKeepText(keepText);
    const holder = file.ok ? holderOfFile(made.holders, file.keep.meta, name) : undefined;
    stored = holder === undefined ? "left" : "remade";
    if (holder !== undefined && savedKeepText !== null) {
      return { ok: false, reason: `Changes are saved on this site to the keep on profile ${profileId} and are not in it yet, and the slab would make that keep again without them. Press “${COMMIT_SAVED_KEEP_LABEL}”, or delete every change to the keep, on the Profile page first.` };
    }
    if (holder !== undefined) write[keepKey(profileId)] = JSON.stringify(holder.keep);
  }
  try {
    writeTogether(
      profileId,
      { [slabKey(profileId)]: texts.slabText, [savedSlabKey(profileId)]: texts.savedText, [keepKey(profileId)]: keepText, [savedKeepKey(profileId)]: savedKeepText },
      write,
    );
  } catch (error) {
    return { ok: false, reason: error.message };
  }
  return { ok: true, stored };
}

/** The one of `holders` (keepsOfSlab) whose file a stored file is, or undefined when the slab under
 *  the file name `slabName` makes no such file. `file` says the stored file's `type`, `person` and
 *  `fort`, which a file an update to the site left behind still does. The same type for the same
 *  person; and a slab has one Champion, so a Champion who changed their own code still has their
 *  fort made again, as the pages that show the saved changes draw it (saved-view.js). */
function holderOfFile(holders, file, slabName) {
  const isTheFortsChampion = file.type === "Champion" && normalizeName(file.fort ?? "") === normalizeName(fortNameOfSlab(slabName));
  return holders.find((candidate) => candidate.made && candidate.type === file.type
    && (isTheFortsChampion || normalizeName(candidate.person) === normalizeName(file.person)));
}

/** What the pages say, once, when a file was made again because the site was updated. */
const FILE_WAS_MADE_AGAIN = "This site was updated since the keep on this profile was made, so the keep was made again from the profile’s slab.";

/** Make a Champion's stored file again when an update to the site left it behind and the profile
 *  holds the slab it was made from: the Champion has what makes it, so is not sent to upload it.
 *  Anyone else's file was made from a slab this browser does not hold, and stays as it is. So does
 *  a fort of another name than the slab's: a profile may hold one fort's file beside another's slab,
 *  and nobody asked for the one to replace the other.
 *
 *  Resolves `{ remade, reason }`: whether the file was made again, and why not, in a sentence,
 *  when the slab no longer reads or the browser would not store the file; null otherwise. Another
 *  tab that wrote first, or switched profiles, is no failure: storage holds what that tab made of it. */
export async function remakeBumpedFile(profileId) {
  const left = { remade: false, reason: null };
  const keepText = storedKeepText(profileId);
  const file = keepText === null ? null : readKeepText(keepText);
  if (file === null || file.ok || file.bumped !== true || file.type !== "Champion") return left;
  const itsSlabText = storedSlabText(profileId);
  const stored = itsSlabText === null ? null : slabOfText(itsSlabText);
  if (stored === null) return left;
  // A file from before files named their fort says none, and is matched by its person alone.
  if (typeof file.fort === "string" && normalizeName(file.fort) !== normalizeName(fortNameOfSlab(stored.name))) return left;
  let made;
  try {
    made = await keepsOfSlab(stored.bytes, fortNameOfSlab(stored.name));
  } catch {
    // The pages start from this, so a slab whose bytes cannot be read at all must not stop them.
    return { remade: false, reason: "The slab saved on this profile could not be read, so the keep was not made again from it." };
  }
  if (!made.ok) return { remade: false, reason: `The slab saved on this profile no longer reads, so the keep was not made again from it. ${made.reason}` };
  const holder = holderOfFile(made.holders, file, stored.name);
  if (holder === undefined) return left;
  try {
    writeTogether(profileId, { [slabKey(profileId)]: itsSlabText, [keepKey(profileId)]: keepText }, { [keepKey(profileId)]: JSON.stringify(holder.keep) });
  } catch (error) {
    return error instanceof StoreChanged || error instanceof ProfileChanged ? left : { remade: false, reason: error.message };
  }
  return { remade: true, reason: null };
}

/** What a page that draws the active profile's file starts from: readActiveKeep, once a file an
 *  update left behind has been made again where it can be (remakeBumpedFile). `remadeNote` is the
 *  sentence to say when it was, and null otherwise; a file that could not be made again says why
 *  after its own reason. The listeners of a keep's change read storage and never call this, so
 *  the write it makes cannot bring it round again. */
export async function readActiveKeepRemade() {
  const { profileId } = readActiveKeep();
  const { remade, reason } = await remakeBumpedFile(profileId);
  const stored = readActiveKeep();
  if (reason !== null && typeof stored.reason === "string") stored.reason = `${stored.reason} ${reason}`;
  return { ...stored, remadeNote: remade ? FILE_WAS_MADE_AGAIN : null };
}

/** Delete every change saved on the site, so the profile's slab is the only one again. `shown` is
 *  as for makeSavedSlabTheProfiles. Resolves `{ ok: true }` or `{ ok: false, reason }`. */
export function deleteSavedChanges(profileId, shown = null) {
  const texts = slabTextsOf(profileId);
  if (!isStillAsShown(texts, shown)) return { ok: false, reason: NOT_AS_SHOWN };
  try {
    writeTogether(profileId, { [savedSlabKey(profileId)]: texts.savedText }, { [savedSlabKey(profileId)]: null });
  } catch (error) {
    return { ok: false, reason: error.message };
  }
  return { ok: true };
}

/** The line a change that was not taken is listed and copied as. */
export function lineOfRejected(change, reason) {
  return `${describeChange(change)} Not taken: ${reason}`;
}

/** Offer a profile's saved changes to another slab: a newer one from the spreadsheet, as a file
 *  `name` of `bytes` that already reads as a slab. The two questions are the caller's to put on a
 *  screen:
 *
 *  - `confirmOtherFort(profilesFortName, newFortName)`, asked when the slab is another fort's by
 *    its name, resolves whether to go on;
 *  - `askAboutChanges(sorted)`, given every saved change sorted against the new slab
 *    (take-changes.js), resolves the changes approved, or null to cancel. A swap of the days'
 *    rhythm is not among them: the new slab's own rhythm stands (withoutTheSwap).
 *
 *  Resolves `{ status: "cancelled" }`, having stored nothing; `{ status: "refused", reason }` when
 *  the saved changes cannot be worked out; or `{ status: "taken", texts, bytes, taken, notTaken }`:
 *  the new slab with the approved changes in it, the changes that went in, one line for each that
 *  did not, left or rejected, and the texts to hand to storeSlabOverSavedChanges. Nothing is stored
 *  here. */
export async function offerSavedChangesTo({ profileId, name, bytes }, { confirmOtherFort, askAboutChanges }) {
  const texts = slabTextsOf(profileId);
  const slabs = await readSlabsOf(texts);
  if (!slabs.ok) return { status: "refused", reason: slabs.reason };
  const fortName = fortNameOfSlab(name);
  if (normalizeName(fortName) !== normalizeName(slabs.fortName) && !(await confirmOtherFort(slabs.fortName, fortName))) return { status: "cancelled" };
  const newSlab = await readSlab(bytes, fortName);
  if (!newSlab.ok) return { status: "refused", reason: newSlab.reason };
  const sorted = sortChanges(newSlab, withoutTheSwap(slabs.working.slab, slabs.changes), slabs.working.slab.types);
  const approved = await askAboutChanges(sorted);
  if (approved === null) return { status: "cancelled" };
  const result = await takeChanges(bytes, fortName, approved);
  const notTaken = [
    ...sorted.filter((entry) => entry.status === "rejected").map((entry) => lineOfRejected(entry.change, entry.reason)),
    ...sorted.filter((entry) => entry.status !== "rejected" && !approved.includes(entry.change))
      .map((entry) => lineOfRejected(entry.change, entry.status === "already-there" ? "The slab already has a row like it." : "You left it.")),
    ...result.rejected.map((entry) => lineOfRejected(entry.change, entry.reason)),
  ];
  return { status: "taken", texts, bytes: result.bytes, taken: result.taken, notTaken };
}

/** Store a new slab as the profile's and remove the saved slab, together: the end of
 *  offerSavedChangesTo, with the `texts` it resolved. Throws what writeTogether throws. */
export function storeSlabOverSavedChanges(texts, name, bytes) {
  writeTogether(
    texts.profileId,
    { [slabKey(texts.profileId)]: texts.slabText, [savedSlabKey(texts.profileId)]: texts.savedText },
    { [slabKey(texts.profileId)]: slabText(name, bytes), [savedSlabKey(texts.profileId)]: null },
  );
}

/** Run `write`, which stores something else over a profile (an imported profile's file), with the
 *  saved slab of `texts` (slabTextsOf, as the page read them) removed first, so a store that is
 *  nearly full has the room. Resolves `{ ok: false, reason }`, with nothing run, when another tab
 *  has changed either slab since `texts` was read: what was asked about is no longer what is
 *  stored. When `write` throws, the saved slab is put back and the error thrown on. */
export function writeOverSavedChanges(texts, write) {
  const now = slabTextsOf(texts.profileId);
  if (now.slabText !== texts.slabText || now.savedText !== texts.savedText) {
    return { ok: false, reason: `Another tab changed what is saved on profile ${texts.profileId}, so nothing was changed here. Reload the page to see it.` };
  }
  const key = savedSlabKey(texts.profileId);
  localStorage.removeItem(key);
  try {
    write();
  } catch (error) {
    if (texts.savedText !== null) localStorage.setItem(key, texts.savedText);
    throw error;
  }
  return { ok: true };
}
