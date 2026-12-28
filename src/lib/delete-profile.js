// Deleting a profile from this device, with or without what the browser holds beside it.
//
// A profile's own are its name, its player, its slab, its keep and the changes saved to either
// (keeps/profile-keeps.js). The achievements, the games' saves and settings, the preferences and
// the game-editor projects are the browser's, shared by every profile on it (device-data.js). A
// person deleting a profile chooses whether those stay: "save game progress".
import { deleteEditorProjects, forgetSharedData, gameOrEditorPagesAreOpen } from "./device-data.js";
import { withExclusiveGameProgressMutation } from "./game-progress-lock.js";
import { deleteProfileWithKeep } from "./keeps/profile-keeps.js";
import { withProfilesLock } from "./shared/profiles-lock.js";
import { forgetSettingsBackups, loadSettings, profileIds } from "./shared/user-settings.js";

/** Delete the profile `profileId`. With `keepGameProgress` the browser's shared data stays, and
 *  the last profile's player is carried onto a new profile. Without it everything goes.
 *
 *  Resolves `{ status: "deleted", carriedTo, editorProjects }`: `carriedTo` the id of the profile
 *  the player went to, or null; `editorProjects` what deleteEditorProjects answered, or "kept".
 *  A browser that cannot say which pages are open deletes all the same: the pop-up has told the
 *  person to close them (delete-profile-dialog.js).
 *  Resolves `{ status: "busy" }`, having deleted nothing, when everything was to go and a game
 *  page or an editor page is open: it would write its saves back after they were deleted.
 *  Rejects, having deleted nothing, when the browser refuses the write. */
export async function deleteProfileFromThisDevice(profileId, { keepGameProgress }) {
  if (keepGameProgress) {
    const carriedTo = await withProfilesLock(() => deleteProfileWithKeep(profileId, { carryPlayer: true }));
    return { status: "deleted", carriedTo, editorProjects: "kept" };
  }
  if (await gameOrEditorPagesAreOpen()) return { status: "busy" };
  // The profile goes first: when the browser refuses that write, nothing else has been touched.
  const outcome = await withProfilesLock(() => withExclusiveGameProgressMutation(() => {
    deleteProfileWithKeep(profileId);
    const profilesRemain = profileIds(loadSettings()).length > 0;
    forgetSharedData({ profilesRemain });
    if (!profilesRemain) forgetSettingsBackups();
  }, { allowWithoutLock: true }));
  if (outcome.status !== "ok") return { status: "busy" };
  return { status: "deleted", carriedTo: null, editorProjects: await deleteEditorProjects() };
}
