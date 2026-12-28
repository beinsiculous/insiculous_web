// A knight's two keeps: the profile's keep, as it was loaded, and the saved keep, which is the
// profile's with the changes its holder saved on the site. It works as a Champion's two slabs do
// (saved-slab.js).
//
// An options page edits a copy of the profile's keep, and that copy is the saved keep: stored in
// this browser beside the profile's, only while its rows differ. The site's pages draw it with each
// change marked. A downloaded keep and a downloaded profile carry the profile's keep, so a change
// reaches the fort's Champion only once the saved keep is made the profile's.
//
// The saved keep is the keep it was saved over with rows changed, so it does not outlive that keep:
// whatever replaces or removes the profile's keep removes the saved one (keep-store.js,
// profile-keeps.js, profile-import.js), and a slab does not make the keep again over it
// (saved-slab.js).
import { normalizeName } from "../slab/normalize.js";
import { rowsAreEqual } from "./changes.js";
import { keepKey, savedKeepKey, storedKeepText, storedSavedKeepText } from "./keep-store.js";
import { withKnightsEdits } from "./knights-keep.js";
import { writeTogether } from "./profile-keeps.js";
import { readKeepText } from "./read-keep.js";
import { SAVED_CHANGE, SAVED_OVER, SAVED_REMOVALS } from "./saved-marks.js";

/** What the button that makes the saved keep the profile's keep says, wherever a page has one. */
export const COMMIT_SAVED_KEEP_LABEL = "Commit saved changes to my profile";

const NOT_AS_SHOWN = "The saved changes are not as this page shows them any more, so nothing was done. Reload the page to see them as they are.";

/** A profile's two keeps as they are stored, for a page to hand back with what it does to them. */
export function keepTextsOf(profileId) {
  return { profileId, keepText: storedKeepText(profileId), savedText: storedSavedKeepText(profileId) };
}

const sameCells = (first, second) => rowsAreEqual(first, second) && rowsAreEqual(second, first);

/** Each row of `tab` in `stone` with its row of the slab, or none for a stone without the tab. */
function numberedRows(stone, tab) {
  if (stone === undefined || !Object.hasOwn(stone.tabs, tab)) return [];
  return stone.tabs[tab].map((row, index) => ({ rowNumber: stone.rowNumbers?.[tab]?.[index] ?? null, row }));
}

/** What differs between `profiles`, the profile's keep, and `saved`, the saved one, both keeps that
 *  read: a list of `{ kind: "changed", tab, rowNumber, before, row }`,
 *  `{ kind: "added", tab, rowNumber, row }` and `{ kind: "removed", tab, rowNumber, before }`,
 *  `before` a row of the profile's keep and `row` the row itself of the saved one.
 *
 *  A row of the slab is paired by its row number. A row a knight added has none, and nothing else
 *  says which is which, so those are paired by what they hold: one changed after it became the
 *  profile's reads as that row removed and another added. */
export function changesBetweenKeeps(profiles, saved) {
  const changes = [];
  const stoneOf = (keep, key) => keep.stones.find((candidate) => candidate.meta.stone === key);
  for (const key of new Set([...saved.stones, ...profiles.stones].map((stone) => stone.meta.stone))) {
    const stone = stoneOf(saved, key);
    const profilesStone = stoneOf(profiles, key);
    for (const tab of new Set([...Object.keys(stone?.tabs ?? {}), ...Object.keys(profilesStone?.tabs ?? {})])) {
      const before = numberedRows(profilesStone, tab);
      const after = numberedRows(stone, tab);
      const numberedBefore = new Map(before.filter((entry) => entry.rowNumber !== null).map((entry) => [entry.rowNumber, entry.row]));
      const unnumberedBefore = before.filter((entry) => entry.rowNumber === null).map((entry) => entry.row);
      for (const { rowNumber, row } of after) {
        if (rowNumber === null) {
          const same = unnumberedBefore.findIndex((candidate) => sameCells(candidate, row));
          if (same === -1) changes.push({ kind: "added", tab, rowNumber, row });
          else unnumberedBefore.splice(same, 1);
        } else if (!numberedBefore.has(rowNumber)) {
          changes.push({ kind: "added", tab, rowNumber, row });
        } else {
          const was = numberedBefore.get(rowNumber);
          numberedBefore.delete(rowNumber);
          if (!sameCells(was, row)) changes.push({ kind: "changed", tab, rowNumber, before: was, row });
        }
      }
      for (const [rowNumber, was] of numberedBefore) changes.push({ kind: "removed", tab, rowNumber, before: was });
      for (const was of unnumberedBefore) changes.push({ kind: "removed", tab, rowNumber: null, before: was });
    }
  }
  return changes;
}

/** Whether two keeps are the same person's keep of the same fort. */
function areOnePersons(first, second) {
  const same = (one, other) => normalizeName(one ?? "") === normalizeName(other ?? "");
  return first.meta.type === second.meta.type && same(first.meta.person, second.meta.person) && same(first.meta.fort, second.meta.fort);
}

/** Read a profile's two keeps from `texts` (keepTextsOf). Returns `{ ok: false, reason }`, or
 *  `{ ok: true, profiles, working, changes }`: the profile's keep, the keep an options page works
 *  on, which is the saved one when there is one, and the changes between them. */
export function readKeepsOf(texts) {
  const profiles = texts.keepText === null ? { ok: false, reason: "No keep is saved on this profile." } : readKeepText(texts.keepText);
  if (!profiles.ok) return { ok: false, reason: profiles.reason };
  if (texts.savedText === null) return { ok: true, profiles: profiles.keep, working: profiles.keep, changes: [] };
  const saved = readKeepText(texts.savedText);
  if (!saved.ok) return { ok: false, reason: `The keep with the changes saved on this site no longer reads. ${saved.reason} The Profile page deletes them.` };
  if (!areOnePersons(profiles.keep, saved.keep)) {
    return { ok: false, reason: "The changes saved on this site were made to another keep than the one on this profile. The Profile page deletes them." };
  }
  return { ok: true, profiles: profiles.keep, working: saved.keep, changes: changesBetweenKeeps(profiles.keep, saved.keep) };
}

/** Save `edits`, the row editor's (knights-keep.js, withKnightsEdits), into the saved keep of
 *  `texts` (keepTextsOf, as the page read them). Returns `{ ok: false, reason, editIndex }` with
 *  nothing stored, as when another tab has changed either keep since; or
 *  `{ ok: true, keep, texts, changes }`: the keep the page now works on, the texts as they are
 *  stored now, and what differs from the profile's keep. A save that leaves the two keeps with the
 *  same rows removes the saved keep, and the keep to work on is then the profile's: a row's place
 *  is how the next save finds it, and the same rows may stand in another order. */
export function saveKnightsEdits(texts, edits) {
  const keeps = readKeepsOf(texts);
  if (!keeps.ok) return { ok: false, reason: keeps.reason, editIndex: null };
  const changed = withKnightsEdits(keeps.working, edits);
  if (!changed.ok) return changed;
  const changes = changesBetweenKeeps(keeps.profiles, changed.keep);
  const savedText = changes.length === 0 ? null : JSON.stringify(changed.keep);
  try {
    writeTogether(
      texts.profileId,
      { [keepKey(texts.profileId)]: texts.keepText, [savedKeepKey(texts.profileId)]: texts.savedText },
      { [savedKeepKey(texts.profileId)]: savedText },
    );
  } catch (error) {
    return { ok: false, reason: error.message, editIndex: null };
  }
  return { ok: true, keep: savedText === null ? keeps.profiles : changed.keep, texts: { ...texts, savedText }, changes };
}

function isStillAsShown(texts, shown) {
  return shown === null || (texts.keepText === shown.keepText && texts.savedText === shown.savedText);
}

/** Make the saved keep the profile's keep. A page that drew the changes passes `shown`, the texts
 *  it read, and is refused when another tab has changed them since. Returns `{ ok: true }`, or
 *  `{ ok: false, reason }` with nothing changed. */
export function makeSavedKeepTheProfiles(profileId, shown = null) {
  const texts = keepTextsOf(profileId);
  if (!isStillAsShown(texts, shown)) return { ok: false, reason: NOT_AS_SHOWN };
  if (texts.savedText === null) return { ok: false, reason: "No changes are saved, so the profile’s keep is as it was." };
  const keeps = readKeepsOf(texts);
  if (!keeps.ok) return { ok: false, reason: keeps.reason };
  try {
    writeTogether(
      profileId,
      { [keepKey(profileId)]: texts.keepText, [savedKeepKey(profileId)]: texts.savedText },
      { [keepKey(profileId)]: texts.savedText, [savedKeepKey(profileId)]: null },
    );
  } catch (error) {
    return { ok: false, reason: error.message };
  }
  return { ok: true };
}

/** Delete every change saved to the keep on the site, so the profile's keep is the only one again.
 *  `shown` is as for makeSavedKeepTheProfiles. Returns `{ ok: true }` or `{ ok: false, reason }`. */
export function deleteSavedKeepChanges(profileId, shown = null) {
  const texts = keepTextsOf(profileId);
  if (!isStillAsShown(texts, shown)) return { ok: false, reason: NOT_AS_SHOWN };
  try {
    writeTogether(profileId, { [savedKeepKey(profileId)]: texts.savedText }, { [savedKeepKey(profileId)]: null });
  } catch (error) {
    return { ok: false, reason: error.message };
  }
  return { ok: true };
}

/** What a knight's pages draw while changes are saved on the site: `{ keep, count, texts, of }`,
 *  the saved keep with each row that differs from the profile's marked (saved-marks.js), how many
 *  changes are saved, the two keeps' stored texts as they were read, and `of`, which says the
 *  changes are a keep's. Null when the pages should draw the profile's keep as it is: nothing is
 *  saved, or what is saved no longer reads as that keep with rows changed. */
export function keepWithSavedKeepChanges(profileId) {
  const texts = keepTextsOf(profileId);
  if (texts.savedText === null) return null;
  const keeps = readKeepsOf(texts);
  if (!keeps.ok || keeps.changes.length === 0) return null;
  const removals = {};
  for (const change of keeps.changes) {
    if (change.kind === "removed") {
      (removals[change.tab] ??= []).push({ ...change.before, [SAVED_OVER]: "keep" });
    } else {
      change.row[SAVED_CHANGE] = change.kind === "changed" ? { kind: "changed", before: change.before } : { kind: "added" };
      change.row[SAVED_OVER] = "keep";
    }
  }
  keeps.working[SAVED_REMOVALS] = removals;
  return { keep: keeps.working, count: keeps.changes.length, texts, of: "keep" };
}
