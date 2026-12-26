// Keeping a profile and its keep together.
//
// A keep is saved onto a profile, and the two are stored separately: the profiles in one settings
// record, each keep under its own key. Saving, renaming and deleting therefore each take two writes, and
// a browser can refuse the second one (storage full, storage blocked). Every operation here is ordered
// so that a refusal at any step leaves the person with what they had: a profile is never left pointing
// at a keep that is gone, and a household's keep is never stranded under a name no profile has.
//
// The profile operations in user-settings.js stay pure and know nothing of keeps. Pages that rename or
// delete a profile call these instead.
import { unlockAchievement } from "../achievements.js";
import { KEEP_VERSION } from "./make-keep.js";
import {
  announceProfiles, activeWeights, deleteProfile, loadSettings, newProfileId, profileIds, renameProfile, saveSettings, setActiveWeights,
} from "../shared/user-settings.js";
import { announceKeepChange, keepKey, keepProfileIds, readStoredKeep, storedKeepText } from "./keep-store.js";
import { forgetSlab, setSlabText, slabProfileIds, slabText, storedSlabText } from "./slab-store.js";

/** Thrown when the active profile is no longer the one the person was shown and agreed to. */
export class ProfileChanged extends Error {}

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

/** Save a keep onto the active profile and return that profile's id. A profile that is active but not
 *  saved yet is saved first, under the name it already has, so the keep is never stored under a name
 *  the profile list does not hold. Throws when the browser refuses storage, having changed nothing.
 *
 *  `expectedProfileId` is the profile the person was shown, and asked about when it already held a
 *  keep. Another tab can switch profiles while that question is open; the save is then refused with
 *  ProfileChanged, because the profile it would land on is not the one they agreed to replace. */
export function saveKeepToActiveProfile(keep, expectedProfileId) {
  const settings = loadSettings();
  const profileId = settings.activeWeightsId;
  if (expectedProfileId !== undefined && profileId !== expectedProfileId) {
    throw new ProfileChanged(`The active profile changed from ${expectedProfileId} to ${profileId} in another tab. Nothing was saved. Choose Save again to save to ${profileId}.`);
  }
  const earlierText = storedKeepText(profileId);
  const profileIsNew = !activeWeights(settings);
  localStorage.setItem(keepKey(profileId), JSON.stringify(keep));
  if (profileIsNew) {
    try {
      setActiveWeights(settings, { id: profileId, questionnaire: { answers: {} } });
      saveSettings(settings);
    } catch (error) {
      restoreKeepText(profileId, earlierText);
      throw error;
    }
    announceProfiles();
  }
  announceKeepChange();
  return profileId;
}

/** Save a slab onto the active profile, replacing the one it held, and return that profile's id. A
 *  profile that is active but not saved yet is saved first, as for a keep. Throws when the browser
 *  refuses storage, having changed nothing. */
export function saveSlabToActiveProfile(name, bytes) {
  const settings = loadSettings();
  const profileId = settings.activeWeightsId;
  const earlierText = storedSlabText(profileId);
  setSlabText(profileId, slabText(name, bytes));
  if (!activeWeights(settings)) {
    try {
      setActiveWeights(settings, { id: profileId, questionnaire: { answers: {} } });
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

/** Rename a profile and move its keep and its slab with it. Returns the new id. The keep is written under the new
 *  name before the settings are saved and removed from the old name only after, so a refusal part-way
 *  leaves the profile and its keep where they were.
 *
 *  Throws, having changed nothing, when the profile is no longer there (another tab renamed or deleted
 *  it), and, through newProfileId, when a keep is already stored under the new name: that keep is a
 *  household's, left by an interrupted operation, and a rename must neither overwrite it nor hand it
 *  to this profile. */
export function renameProfileWithKeep(fromId, typedName) {
  const settings = loadSettings();
  if (!profileIds(settings).includes(fromId) && settings.activeWeightsId !== fromId) {
    throw new Error(`There is no profile called ${fromId} any more. Reload the page and try again.`);
  }
  const newId = newProfileId(settings, typedName);
  renameProfile(settings, fromId, typedName);
  const keepText = storedKeepText(fromId);
  const itsSlabText = storedSlabText(fromId);
  if (keepText !== null) localStorage.setItem(keepKey(newId), keepText);
  try {
    // The slab moves as the keep does: written under the new name first, removed from the old last.
    if (itsSlabText !== null) setSlabText(newId, itsSlabText);
    saveSettings(settings);
  } catch (error) {
    if (keepText !== null) restoreKeepText(newId, null);
    if (itsSlabText !== null) forgetSlab(newId);
    throw error;
  }
  if (itsSlabText !== null) forgetSlab(fromId);
  if (keepText !== null) {
    restoreKeepText(fromId, null);
    announceKeepChange();
  }
  return newId;
}

/** Delete a profile, its keep and its slab. The settings are saved first: if that is refused the keep is untouched,
 *  and once it succeeds the keep is removed, so deleting a profile never leaves its keep behind. */
export function deleteProfileWithKeep(profileId) {
  const settings = loadSettings();
  deleteProfile(settings, profileId);
  saveSettings(settings);
  const hadKeep = storedKeepText(profileId) !== null;
  restoreKeepText(profileId, null);
  forgetSlab(profileId);
  if (hadKeep) announceKeepChange();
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
