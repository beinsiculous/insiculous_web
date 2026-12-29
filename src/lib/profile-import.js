// Bringing a downloaded profile back onto a device (profile-download.js writes the file).
//
// The file is one someone was handed, so nothing in it is trusted: it is checked here, what it
// carries is stored as data, and each part is read again by the reader that part always goes through
// before any page draws it (read-keep.js for the keep, read-slab.js for the slab).

import { mergeSiteAchievements } from "./achievements.js";
import { announceKeepChange, forgetSavedKeep, keepKey, storedKeepText, storedSavedKeepText } from "./keeps/keep-store.js";
import { setSlabText, slabOfText, storedSavedSlabText, storedSlabText } from "./keeps/slab-store.js";
import { storedMossText } from "./moss/moss-store.js";
import { PROFILE_DOWNLOAD_FORMAT, PROFILE_DOWNLOAD_VERSION } from "./profile-download.js";
import { announceProfiles, emptyProfile, loadSettings, loadSettingsToChange, profileIds, saveSettings, setActiveWeights, slugifyId, withPlayerKept } from "./shared/user-settings.js";

const isAPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** Check a profile file's text. Resolves to { ok: false, reason }, one plain sentence, or to
 *  { ok: true, profileId, saved, keepText, slabText, achievements, gameProgressText,
 *  hasUnreadGameSaves }, where each of the four before the last is null when the file carries none.
 *
 *  `keepText` and `slabText` are undefined, not null, for a part that is not being imported: one the
 *  file was downloaded without, or one the caller turns away with `withKeep` or `withSlab` false.
 *  importProfile leaves this device's alone for those.
 *
 *  A game progress backup from before game progress moved into the profile's file resolves to
 *  { ok: true, onlyGameProgress: true, gameProgressText }: there is no profile in it to import. */
export function readProfileFile(text, { withSlab = true, withKeep = true } = {}) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "That file is not a profile downloaded from this site." };
  }
  // The games' backup this site once exported on its own. No such file is made any more, and one
  // someone still holds is restored: it names no profile, so it carries the games' saves and nothing else.
  if (isAPlainObject(parsed) && parsed.format === "beinsiculous.game-progress") {
    return { ok: true, onlyGameProgress: true, gameProgressText: text, hasUnreadGameSaves: false };
  }
  if (!isAPlainObject(parsed) || parsed.meta?.format !== PROFILE_DOWNLOAD_FORMAT) {
    return { ok: false, reason: "That file is not a profile downloaded from this site." };
  }
  const { version } = parsed.meta;
  if (!Number.isInteger(version) || version < 1) {
    return { ok: false, reason: "That file is not a profile downloaded from this site." };
  }
  if (version > PROFILE_DOWNLOAD_VERSION) {
    return { ok: false, reason: "That profile was downloaded from a newer version of this site. Reload the page and import it again." };
  }
  // slugifyId falls back to a default name; a name with nothing to make an id from is refused first.
  const name = typeof parsed.profile?.name === "string" ? parsed.profile.name : "";
  const profileId = /[a-z0-9]/i.test(name) ? slugifyId(name) : "";
  if (!profileId) return { ok: false, reason: "That profile file names no profile." };
  const slabAsText = isAPlainObject(parsed.slab) ? JSON.stringify(parsed.slab) : null;
  const carries = (part) => Object.hasOwn(parsed, part);
  return {
    ok: true,
    profileId,
    saved: isAPlainObject(parsed.profile.saved) ? parsed.profile.saved : null,
    keepText: !withKeep || !carries("keep") ? undefined : isAPlainObject(parsed.keep) ? JSON.stringify(parsed.keep) : null,
    slabText: !withSlab || !carries("slab") ? undefined : slabAsText !== null && slabOfText(slabAsText) !== null ? slabAsText : null,
    achievements: isAPlainObject(parsed.achievements) ? parsed.achievements : null,
    gameProgressText: typeof parsed.gameProgress === "string" ? parsed.gameProgress : null,
    // A version 1 file's game saves, in a form nothing restores: the page says so, not nothing.
    hasUnreadGameSaves: isAPlainObject(parsed.games) && Object.keys(parsed.games).length > 0,
  };
}

/** Whether this device already holds anything under a profile file's name. */
export function profileIsOnThisDevice(profileId) {
  return profileIds(loadSettings()).includes(profileId) || storedKeepText(profileId) !== null || storedSavedKeepText(profileId) !== null || storedSlabText(profileId) !== null || storedSavedSlabText(profileId) !== null || storedMossText(profileId) !== null;
}

/** Put a read profile file onto this device and make it the active profile. The profile becomes what
 *  the file says: its keep and its slab replace the ones stored under that name, and are removed
 *  when the file says the profile has none. Changes saved on the site to a keep that is replaced or
 *  removed go with it: the page asks first. A part that is not being imported (undefined) is left
 *  as this device has it, and so are a code, a color or a game's look that the file says nothing of.
 *  Call it inside withProfilesLock. The site's achievements are added to, never replaced. The games' saves
 *  are the caller's to restore, since that waits on open game pages.
 *
 *  The keep and the slab are written before the settings and put back if a later write is refused,
 *  so a refusal leaves the device as it was. Throws what the browser threw. */
export function importProfile(file) {
  const { profileId } = file;
  const earlierKeepText = storedKeepText(profileId);
  const earlierSlabText = storedSlabText(profileId);
  const setKeepText = (text) => (text === null ? localStorage.removeItem(keepKey(profileId)) : localStorage.setItem(keepKey(profileId), text));
  const takesKeep = file.keepText !== undefined;
  const takesSlab = file.slabText !== undefined;
  try {
    if (takesKeep) setKeepText(file.keepText);
    if (takesSlab) setSlabText(profileId, file.slabText);
    const settings = loadSettingsToChange();
    const imported = { ...emptyProfile(profileId), ...file.saved, id: profileId };
    setActiveWeights(settings, withPlayerKept(imported, settings.weightsProfiles[profileId]));
    saveSettings(settings);
  } catch (error) {
    // Storage that is full is the likeliest refusal, so what the import wrote is removed first, to
    // make room, and each earlier text is put back on its own: one refusal must not stop the other.
    // A part the import never wrote is not touched here either: removing it to put it back could
    // lose it for good in storage that is full.
    const undoKeep = takesKeep ? [() => setKeepText(null), () => setKeepText(earlierKeepText)] : [];
    const undoSlab = takesSlab ? [() => setSlabText(profileId, null), () => setSlabText(profileId, earlierSlabText)] : [];
    for (const undo of [undoKeep[0], undoSlab[0], undoSlab[1], undoKeep[1]].filter(Boolean)) {
      try {
        undo();
      } catch {
        // The browser refused a write that would have restored what was there.
      }
    }
    throw error;
  }
  if (takesKeep) forgetSavedKeep(profileId);
  if (file.achievements) mergeSiteAchievements(file.achievements);
  announceProfiles();
  announceKeepChange();
  return profileId;
}
