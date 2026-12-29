// What this browser holds for the site apart from a profile's own record, slab, keep and moss: the
// achievements, the games' saves and settings, the display preferences and the game-editor projects.
// None of it belongs to one profile. Every profile on the device shares it, so it is deleted only
// when a person asks for everything to go (delete-profile.js).
import { GAME_PROGRESS_LOCK } from "./game-progress-lock.js";
import { KEEP_KEY_PREFIX, SAVED_KEEP_KEY_PREFIX } from "./keeps/keep-store.js";
import { SAVED_SLAB_KEY_PREFIX, SLAB_KEY_PREFIX } from "./keeps/slab-store.js";
import { MOSS_KEY_PREFIX } from "./moss/moss-store.js";
import { PLAYER_MIRROR_KEY } from "./shared/player-mirror.js";

/** Every key the site stores under starts with this, but for the profiles' record (user-settings.js). */
const SITE_KEY_PREFIX = "beinsiculous.";
/** What a profile that stays keeps: its keep, its slab, the changes saved to either, and its moss. */
const A_PROFILES_OWN_PREFIXES = Object.freeze([KEEP_KEY_PREFIX, SAVED_KEEP_KEY_PREFIX, SLAB_KEY_PREFIX, SAVED_SLAB_KEY_PREFIX, MOSS_KEY_PREFIX]);

/** The database the game editors keep their projects in (the engine's playground store). */
export const EDITOR_PROJECTS_DATABASE = "beinsiculous.playground";
/** An open editor page holds a lock named this and its project's slug. */
const EDITOR_LOCK_PREFIX = "beinsiculous.playground:";

function siteKeys() {
  const keys = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key !== null && key.startsWith(SITE_KEY_PREFIX)) keys.push(key);
  }
  return keys;
}

/** Remove what the browser stores for the site and is no profile's own: the achievements, every
 *  game's saves and settings, and the preferences. With `profilesRemain` false nothing of the site
 *  is left at all, a keep or a slab stranded under a name no profile has included.
 *
 *  It goes by prefix and not by a list of keys, so a store added later is deleted without this
 *  file hearing of it. Run it inside the games' exclusive lock (game-progress-lock.js): a game
 *  page open meanwhile would write its saves straight back. */
export function forgetSharedData({ profilesRemain }) {
  for (const key of siteKeys()) {
    const isAProfiles = key === PLAYER_MIRROR_KEY || A_PROFILES_OWN_PREFIXES.some((prefix) => key.startsWith(prefix));
    if (profilesRemain && isAProfiles) continue;
    localStorage.removeItem(key);
  }
}

/** Whether this browser can say which pages are open. Without that a person is told to close the
 *  game and editor pages themselves before everything is deleted. */
export function openPagesCanBeSeen() {
  return Boolean(globalThis.navigator?.locks?.query);
}

/** Whether a game page or an editor page is open in this browser, holding saves it would write
 *  back: true, false, or null when the browser cannot say. */
export async function gameOrEditorPagesAreOpen() {
  if (!openPagesCanBeSeen()) return null;
  const { held = [] } = await globalThis.navigator.locks.query();
  return held.some((lock) => lock.name === GAME_PROGRESS_LOCK || String(lock.name).startsWith(EDITOR_LOCK_PREFIX));
}

/** Delete the game-editor projects. Resolves "deleted", which a browser with no such store also
 *  answers, having none to hold; "blocked" when an editor page still has them open, in which case
 *  the browser deletes them once that page closes; or "refused" when the browser would not. */
export function deleteEditorProjects() {
  return new Promise((resolve) => {
    let request;
    try {
      request = globalThis.indexedDB?.deleteDatabase(EDITOR_PROJECTS_DATABASE);
    } catch {
      request = undefined;
    }
    if (!globalThis.indexedDB) {
      resolve("deleted");
      return;
    }
    if (!request) {
      resolve("refused");
      return;
    }
    request.onsuccess = () => resolve("deleted");
    request.onerror = () => resolve("refused");
    request.onblocked = () => resolve("blocked");
  });
}
