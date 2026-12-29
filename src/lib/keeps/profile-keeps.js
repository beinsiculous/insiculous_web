// Keeping a profile and its keep together.
//
// A keep is saved onto a profile, and the two are stored separately: the profiles in one settings
// record, each keep under its own key. Saving, renaming and deleting therefore each take two writes, and
// a browser can refuse the second one (storage full, storage blocked). Every operation here is ordered
// so that a refusal at any step leaves the person with what they had: a profile is never left pointing
// at a keep that is gone, and a household's keep is never stranded under a name no profile has.
//
// The profile operations in user-settings.js stay pure and know nothing of keeps. Pages that rename or
// delete a profile call these instead. Call each one that saves inside withProfilesLock.
import { unlockAchievement } from "../achievements.js";
import { KEEP_VERSION } from "./make-keep.js";
import { unusedProfileName } from "../shared/profile-names.js";
import { profilePictureOf } from "../shared/player-code.js";
import {
  announceProfiles, activeWeights, createProfile, deleteProfile, emptyProfile, forgetDeviceDefaultProfileId, loadSettings, loadSettingsToChange, newProfileId, profileIds, renameProfile, saveSettings, setActiveWeights, takenProfileIds,
} from "../shared/user-settings.js";
import { announceMossChange, forgetMoss, mossKey, mossProfileIds, storedMossText } from "../moss/moss-store.js";
import { announceKeepChange, forgetSavedKeep, keepKey, keepProfileIds, readStoredKeep, savedKeepKey, savedKeepProfileIds, storedKeepText, storedSavedKeepText } from "./keep-store.js";
import { forgetSavedSlab, forgetSlab, savedSlabKey, savedSlabProfileIds, setSlabText, slabProfileIds, slabText, storedSavedSlabText, storedSlabText } from "./slab-store.js";

/** Thrown when the active profile is no longer the one the person was shown and agreed to. */
export class ProfileChanged extends Error {}
/** Thrown when what an operation read from storage is no longer what storage holds: another tab
 *  wrote meanwhile. */
export class StoreChanged extends Error {}
/** Thrown when the browser would not store what an operation wrote, having put back what was there. */
export class StoreRefused extends Error {}

function textAt(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Write several keys of the profile `profileId` together, all or nothing. `read` maps each key the
 *  operation read to the text it read there, null for none, and `write` each key it writes to its
 *  new text, null to remove it.
 *
 *  Nothing is written when the active profile is no longer `profileId` (ProfileChanged) or when a
 *  key of `read` holds something else now (StoreChanged): the result would be made from what another
 *  tab has since replaced. What the result no longer has is removed before what it adds is written,
 *  so a write never fails for want of the room it is about to free. When the browser refuses a write,
 *  every key is put back as it was and StoreRefused is thrown.
 *
 *  A keep among the keys is announced once storage holds its final state. */
export function writeTogether(profileId, read, write) {
  const activeId = loadSettings().activeWeightsId;
  if (activeId !== profileId) {
    throw new ProfileChanged(`The active profile changed from ${profileId} to ${activeId} in another tab. Nothing was changed. Reload the page.`);
  }
  for (const [key, text] of Object.entries(read)) {
    if (textAt(key) !== text) throw new StoreChanged(`Another tab changed what is saved on profile ${profileId}. Nothing was changed here. Reload the page to see it.`);
  }
  const earlier = Object.keys(write).map((key) => [key, textAt(key)]);
  const removed = Object.keys(write).filter((key) => write[key] === null);
  const added = Object.keys(write).filter((key) => write[key] !== null);
  try {
    for (const key of removed) localStorage.removeItem(key);
    for (const key of added) localStorage.setItem(key, write[key]);
  } catch {
    // What was written goes first, to make room, and each earlier text is put back on its own: one
    // refusal must not stop the others.
    for (const undo of [...added.map((key) => () => localStorage.removeItem(key)), ...earlier.filter(([, text]) => text !== null).map(([key, text]) => () => localStorage.setItem(key, text))]) {
      try {
        undo();
      } catch {
        // The browser refused a write that would have restored what was there.
      }
    }
    throw new StoreRefused("This browser would not store that: its storage for this site is full or blocked. Nothing was changed.");
  }
  if (Object.hasOwn(write, keepKey(profileId))) announceKeepChange();
}

/** Put back what a key held before an operation that did not finish. Nothing is announced by this
 *  module until an operation has finished, so an undone write is one no listener ever saw. */
function restoreKeepText(profileId, earlierText) {
  try {
    if (earlierText === null) localStorage.removeItem(keepKey(profileId));
    else localStorage.setItem(keepKey(profileId), earlierText);
  } catch {
    // The browser refused the write that would have restored it; nothing more can be done from here.
  }
}

/** The active profile's keep, as readStoredKeep reports it, with the profile's id. What every page that
 *  draws a keep boots from. */
export function readActiveKeep() {
  moveTheFormerBumpNote();
  const profileId = loadSettings().activeWeightsId;
  const stored = readStoredKeep(profileId);
  if (stored.bumped) awardTheBumpOnce();
  return { profileId, ...stored };
}

/** Where this browser notes the version of the site whose bump it has already been given the
 *  achievement for. */
const BUMP_AWARDED_KEY = "beinsiculous.fort-knight-bump-awarded";
/** Where the note was first kept. It began like a keep's key, so the profile page listed it as a keep
 *  saved under the name bump-awarded; it is read once more here and removed. */
const FORMER_BUMP_AWARDED_KEY = "beinsiculous.fort-knight-keep.bump-awarded";

/** An update to the site left a keep behind: give the achievement, once for each update. A bumped keep
 *  stays saved and every page reads it, so without the note a visitor who deleted their achievements
 *  would be handed this one back on the next page. */
function moveTheFormerBumpNote() {
  try {
    const formerNote = localStorage.getItem(FORMER_BUMP_AWARDED_KEY);
    if (formerNote === null) return;
    localStorage.setItem(BUMP_AWARDED_KEY, formerNote);
    localStorage.removeItem(FORMER_BUMP_AWARDED_KEY);
  } catch {
    // Storage the browser refuses holds no note to move.
  }
}

function awardTheBumpOnce() {
  try {
    if (localStorage.getItem(BUMP_AWARDED_KEY) === String(KEEP_VERSION)) return;
    unlockAchievement("bump-in-the-road");
    localStorage.setItem(BUMP_AWARDED_KEY, String(KEEP_VERSION));
  } catch {
    // Storage the browser refuses holds no achievement either.
  }
}

/** The profile a keep would be saved onto now, and whether a keep is already saved there. */
export function activeProfileKeep() {
  const settings = loadSettings();
  return { profileId: settings.activeWeightsId, hasKeep: storedKeepText(settings.activeWeightsId) !== null };
}

function refuseAnotherProfile(profileId, expectedProfileId) {
  if (expectedProfileId === undefined || profileId === expectedProfileId) return;
  throw new ProfileChanged(`The active profile changed from ${expectedProfileId} to ${profileId} in another tab. Nothing was saved. Choose Save again to save to ${profileId}.`);
}

/** Save a keep onto the active profile and return that profile's id. Changes saved on the site to
 *  the keep it replaces go with that keep: the page asks before it calls this. A profile that is active but not
 *  saved yet is saved first, under the name it already has, so the keep is never stored under a name
 *  the profile list does not hold. Throws when the browser refuses storage, having changed nothing.
 *
 *  `expectedProfileId` is the profile the person was shown, and asked about when it already held a
 *  keep. Another tab can switch profiles while that question is open; the save is then refused with
 *  ProfileChanged, because the profile it would land on is not the one they agreed to replace. */
export function saveKeepToActiveProfile(keep, expectedProfileId) {
  const settings = loadSettingsToChange();
  const profileId = settings.activeWeightsId;
  refuseAnotherProfile(profileId, expectedProfileId);
  const earlierText = storedKeepText(profileId);
  const profileIsNew = !activeWeights(settings);
  localStorage.setItem(keepKey(profileId), JSON.stringify(keep));
  if (profileIsNew) {
    try {
      setActiveWeights(settings, emptyProfile(profileId));
      saveSettings(settings);
    } catch (error) {
      restoreKeepText(profileId, earlierText);
      throw error;
    }
    announceProfiles();
  }
  forgetSavedKeep(profileId);
  announceKeepChange();
  return profileId;
}

/** Save a slab onto the active profile, replacing the one it held, and return that profile's id. A
 *  profile that is active but not saved yet is saved first, as for a keep. Throws when the browser
 *  refuses storage, having changed nothing, and with ProfileChanged when the slab goes with a keep
 *  just saved on `expectedProfileId` and another tab has switched profiles since. */
export function saveSlabToActiveProfile(name, bytes, expectedProfileId) {
  const settings = loadSettingsToChange();
  const profileId = settings.activeWeightsId;
  refuseAnotherProfile(profileId, expectedProfileId);
  const earlierText = storedSlabText(profileId);
  setSlabText(profileId, slabText(name, bytes));
  if (!activeWeights(settings)) {
    try {
      setActiveWeights(settings, emptyProfile(profileId));
      saveSettings(settings);
    } catch (error) {
      try {
        setSlabText(profileId, earlierText);
      } catch {
        // The browser refused the write that would have restored it.
      }
      throw error;
    }
    announceProfiles();
  }
  return profileId;
}

/** Rename a profile and move its keep, its saved keep, its slab, its saved slab and its moss with it. Returns the new id. The keep is written under the new
 *  name before the settings are saved and removed from the old name only after, so a refusal part-way
 *  leaves the profile and its keep where they were.
 *
 *  Throws, having changed nothing, when the profile is no longer there (another tab renamed or deleted
 *  it), and, through newProfileId, when a keep is already stored under the new name: that keep is a
 *  household's, left by an interrupted operation, and a rename must neither overwrite it nor hand it
 *  to this profile.
 *
 *  `change(settings, newId)`, when given, changes the renamed profile in the same write, so the two are
 *  saved together or not at all. */
export function renameProfileWithKeep(fromId, typedName, change) {
  const settings = loadSettingsToChange();
  if (!profileIds(settings).includes(fromId) && settings.activeWeightsId !== fromId) {
    throw new Error(`There is no profile called ${fromId} any more. Reload the page and try again.`);
  }
  const newId = newProfileId(settings, typedName);
  renameProfile(settings, fromId, typedName);
  change?.(settings, newId);
  const keepText = storedKeepText(fromId);
  const itsSlabText = storedSlabText(fromId);
  const itsSavedSlabText = storedSavedSlabText(fromId);
  const itsSavedKeepText = storedSavedKeepText(fromId);
  const itsMossText = storedMossText(fromId);
  if (keepText !== null) localStorage.setItem(keepKey(newId), keepText);
  try {
    if (itsSavedKeepText !== null) localStorage.setItem(savedKeepKey(newId), itsSavedKeepText);
    // The slabs move as the keep does: written under the new name first, removed from the old last.
    if (itsSlabText !== null) setSlabText(newId, itsSlabText);
    if (itsSavedSlabText !== null) localStorage.setItem(savedSlabKey(newId), itsSavedSlabText);
    if (itsMossText !== null) localStorage.setItem(mossKey(newId), itsMossText);
    saveSettings(settings);
  } catch (error) {
    if (keepText !== null) restoreKeepText(newId, null);
    if (itsSlabText !== null) forgetSlab(newId);
    if (itsSavedSlabText !== null) forgetSavedSlab(newId);
    if (itsSavedKeepText !== null) forgetSavedKeep(newId);
    if (itsMossText !== null) forgetMoss(newId);
    throw error;
  }
  if (itsSavedKeepText !== null) forgetSavedKeep(fromId);
  if (itsSlabText !== null) forgetSlab(fromId);
  if (itsSavedSlabText !== null) forgetSavedSlab(fromId);
  if (keepText !== null) {
    restoreKeepText(fromId, null);
    announceKeepChange();
  }
  if (itsMossText !== null) {
    forgetMoss(fromId);
    announceMossChange();
  }
  return newId;
}

/** Delete a profile, its keep, its saved keep, its slab, its saved slab and its moss. The settings are saved first: if that is refused the keep is untouched,
 *  and once it succeeds the keep is removed, so deleting a profile never leaves its keep behind.
 *
 *  With `carryPlayer`, the last profile's code, color, looks and picture are kept: a player lives on a profile
 *  and nowhere else, so they go onto a new one under a name of its own, which becomes the active
 *  profile. Returns that profile's id, or null when nothing was carried: other profiles are left,
 *  each with its own player, or the deleted one had none. Throws, having changed nothing, when no
 *  saved profile has that id. */
export function deleteProfileWithKeep(profileId, { carryPlayer = false } = {}) {
  const settings = loadSettingsToChange();
  // Another tab can rename or delete it while this one shows it. Going on would delete nothing
  // of that profile and, for a caller that deletes more beside it, everything else.
  if (!profileIds(settings).includes(profileId)) throw new Error(`There is no profile called ${profileId} any more. Reload this page to see the profiles saved now.`);
  const storedPlayer = settings.weightsProfiles[profileId].player;
  const player = storedPlayer !== null && typeof storedPlayer === "object" ? storedPlayer : {};
  const picture = profilePictureOf(settings.weightsProfiles[profileId]) ?? null;
  deleteProfile(settings, profileId);
  let carriedTo = null;
  if (profileIds(settings).length === 0) {
    forgetDeviceDefaultProfileId();
    if (carryPlayer && (Object.keys(player).length > 0 || picture !== null)) {
      // Never the deleted name: a game still open on it would save the profile back into being.
      createProfile(settings, unusedProfileName([...takenProfileIds(settings), profileId]), player, picture);
      carriedTo = settings.activeWeightsId;
    }
  }
  saveSettings(settings);
  const hadKeep = storedKeepText(profileId) !== null;
  const hadMoss = storedMossText(profileId) !== null;
  restoreKeepText(profileId, null);
  forgetSavedKeep(profileId);
  forgetSlab(profileId);
  forgetSavedSlab(profileId);
  forgetMoss(profileId);
  if (hadKeep) announceKeepChange();
  if (hadMoss) announceMossChange();
  return carriedTo;
}

/** Profile ids that have a keep stored and no saved profile: what an interrupted operation, or another
 *  tab, can leave behind. The Profile page lists them so that every keep on a device can be deleted. */
export function keepsWithoutAProfile() {
  const saved = new Set(profileIds(loadSettings()));
  return keepProfileIds().filter((profileId) => !saved.has(profileId));
}

/** The same for slabs: profile ids that have a slab stored and no saved profile. */
export function slabsWithoutAProfile() {
  const saved = new Set(profileIds(loadSettings()));
  return slabProfileIds().filter((profileId) => !saved.has(profileId));
}

/** And for saved slabs, the changes made on the site: profile ids that have one stored and no
 *  saved profile. */
export function savedSlabsWithoutAProfile() {
  const saved = new Set(profileIds(loadSettings()));
  return savedSlabProfileIds().filter((profileId) => !saved.has(profileId));
}

/** And for saved keeps, the changes a knight saved on the site: profile ids that have one stored
 *  and no saved profile. */
export function savedKeepsWithoutAProfile() {
  const saved = new Set(profileIds(loadSettings()));
  return savedKeepProfileIds().filter((profileId) => !saved.has(profileId));
}

/** And for mosses: profile ids that have one stored and no saved profile. */
export function mossesWithoutAProfile() {
  const saved = new Set(profileIds(loadSettings()));
  return mossProfileIds().filter((profileId) => !saved.has(profileId));
}
