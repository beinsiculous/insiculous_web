// The one way a code, a color, a game's look or a profile's picture is saved onto a profile: from a
// running game, from the player page and from the Profile page.
//
// Each save reads the settings again and changes only the fields it was given. It names its profile,
// because another tab can switch the active one while a game is asking.
import { renameProfileWithKeep } from "./keeps/profile-keeps.js";
import { isPlayerColor, parseLook, parsePlayerCode, playerOf, profilePictureOf } from "./shared/player-code.js";
import { unusedProfileName } from "./shared/profile-names.js";
import { withProfilesLock } from "./shared/profiles-lock.js";
import {
  announceProfiles, emptyProfile, loadSettings, loadSettingsToChange, saveSettings, takenProfileIds,
} from "./shared/user-settings.js";

/** The given fields, checked. Throws on one that is not what it says. */
function checkedChanges({ code, color, look, gameSlug, picture }) {
  const changes = {};
  if (code !== undefined) {
    changes.code = parsePlayerCode(code);
    if (changes.code === null) throw new Error("A code is 1 to 3 letters or numbers.");
  }
  if (color !== undefined) {
    if (!isPlayerColor(color)) throw new Error("That is not one of the eight colors.");
    changes.color = color;
  }
  if (look !== undefined) {
    const parsed = parseLook(look);
    if (parsed === null || !gameSlug) throw new Error("That look cannot be saved.");
    changes.looks = { [gameSlug]: parsed };
  }
  if (picture !== undefined) {
    if (picture !== null && profilePictureOf({ picture }) === null) throw new Error("That picture cannot be saved.");
    changes.picture = picture;
  }
  return changes;
}

/** Put the changes on the profile `id` of a settings record, which its caller saves. */
function applyChanges(settings, id, changes) {
  const profile = settings.weightsProfiles[id] ?? emptyProfile(id);
  const { picture, ...ofThePlayer } = changes;
  const player = { ...profile.player, ...ofThePlayer };
  if (changes.looks) player.looks = { ...profile.player?.looks, ...changes.looks };
  const changed = { ...profile, player };
  if (picture === null) delete changed.picture;
  else if (picture !== undefined) changed.picture = picture;
  settings.weightsProfiles = { ...settings.weightsProfiles, [id]: changed };
}

function requireStored(id, changes) {
  const profile = loadSettings().weightsProfiles[id];
  const stored = playerOf(profile);
  const isStored = (changes.picture === undefined || profilePictureOf(profile) === changes.picture)
    && (changes.code === undefined || stored.code === changes.code)
    && (changes.color === undefined || stored.color === changes.color)
    && Object.entries(changes.looks ?? {}).every(([slug, look]) => JSON.stringify(stored.looks[slug]) === JSON.stringify(look));
  if (!isStored) throw new Error("The browser did not keep the change.");
}

function writeChanges(profileId, changes) {
  const settings = loadSettingsToChange();
  const profiles = settings.weightsProfiles;
  const id = profileId ?? unusedProfileName(takenProfileIds(settings));
  // The active profile can be one nobody has saved yet. Any other missing one was renamed or deleted.
  if (profileId !== null && !(id in profiles) && id !== settings.activeWeightsId) {
    throw new Error(`There is no profile called ${id} any more.`);
  }
  applyChanges(settings, id, changes);
  saveSettings(settings);
  requireStored(id, changes);
  return id;
}

/** Save `code`, `color`, `look` (for `gameSlug`) and `picture` (a game's slug, or null for none),
 *  whichever are given, onto `profileId`. A null
 *  or missing profileId makes a new profile, which does not become the active one. Resolves to the profile's id
 *  and rejects, having saved nothing, when the profile is gone or the browser refuses. */
export async function savePlayer({ profileId, ...fields }) {
  const changes = checkedChanges(fields);
  const id = await withProfilesLock(() => writeChanges(profileId ?? null, changes));
  announceProfiles();
  return id;
}

/** savePlayer and a new name for the profile, in one write: a refusal leaves both as they were. The
 *  profile's keep follows its name. Resolves to the new id. */
export async function renamePlayer({ profileId, name, ...fields }) {
  const changes = checkedChanges(fields);
  const id = await withProfilesLock(() => {
    const newId = renameProfileWithKeep(profileId, name, (settings, renamed) => applyChanges(settings, renamed, changes));
    requireStored(newId, changes);
    return newId;
  });
  announceProfiles();
  return id;
}

/** What a page gives its game through the engine's `set_profile_saver`. The game sends
 *  `{ profile, code, color, look }` as JSON and is always answered, `{ profile }` or `{ error }`. */
export function profileSaverFor(gameSlug) {
  return async (requestText) => {
    try {
      const { profile, code, color, look } = JSON.parse(requestText);
      if (profile !== null && typeof profile !== "string") throw new Error("The game did not name a profile.");
      return JSON.stringify({ profile: await savePlayer({ profileId: profile, code, color, look, gameSlug }) });
    } catch (error) {
      return JSON.stringify({ error: String(error?.message ?? error) });
    }
  };
}
