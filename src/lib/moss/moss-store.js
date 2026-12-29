// Where a profile's moss lives in the browser: beside its keep, under a key of its own, and nowhere
// else. It is never uploaded.
//
// changeMoss is the one way a moss is written, so that two tabs checking tasks off at once do not
// each write back what the other had not seen. Moving and deleting a moss with its profile is
// keeps/profile-keeps.js's, and both hold the profiles' lock, which is why changeMoss holds that one
// and not a lock of its own: a check written while its profile is renamed would otherwise be left
// under a name no profile has.
//
// This module and user-settings.js import each other: a moss is written only onto a saved profile, and
// a new profile may not take a name a moss is stored under. Neither may call the other while loading.
import { withProfilesLock } from "../shared/profiles-lock.js";
import { loadSettings, profileIds } from "../shared/user-settings.js";
import { emptyMoss, readMossText } from "./moss.js";

/** Dispatched on document whenever a moss is changed, moved or forgotten, so what draws one can redraw. */
export const MOSS_CHANGED_EVENT = "beinsiculous:fort-knight-moss-changed";

// Shares no prefix with a keep's or a slab's keys, because each store finds its own by prefix.
export const MOSS_KEY_PREFIX = "beinsiculous.fort-knight-moss.";

const STORAGE_REFUSED = "This browser would not store that: its storage for this site is full or blocked. Nothing was changed.";

export function mossKey(profileId) {
  return `${MOSS_KEY_PREFIX}${profileId}`;
}

/** Tell the page a moss changed. Called only once storage holds its final state, because a listener
 *  redraws by reading storage back. */
export function announceMossChange() {
  if (typeof document !== "undefined") document.dispatchEvent(new Event(MOSS_CHANGED_EVENT));
}

/** The stored text of a profile's moss, readable or not, or null when there is none or the browser
 *  refuses storage. */
export function storedMossText(profileId) {
  try {
    return localStorage.getItem(mossKey(profileId));
  } catch {
    return null;
  }
}

function mossOfText(text) {
  if (text === null) return { none: true };
  const read = readMossText(text);
  return read.ok ? { moss: read.moss } : { unreadable: true, reason: read.reason };
}

/** A profile's stored moss: `{ moss }`, `{ none: true }`, or `{ unreadable: true, reason }` when what is
 *  stored is not a moss this site can read. That is left where it is: it may be a newer site's. */
export function storedMoss(profileId) {
  return mossOfText(storedMossText(profileId));
}

/** Every profile id a moss is stored under, saved profile or not. */
export function mossProfileIds() {
  const ids = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(MOSS_KEY_PREFIX)) ids.push(key.slice(MOSS_KEY_PREFIX.length));
    }
  } catch {
    // A browser refusing storage holds no moss.
  }
  return ids.sort();
}

/** Forget a profile's moss without announcing it. Safe to call when there is none. */
export function forgetMoss(profileId) {
  try {
    localStorage.removeItem(mossKey(profileId));
  } catch {
    // A browser refusing storage has nothing to forget.
  }
}

/** Read, change and store in one go. It must not wait for anything in between. */
function changeStoredMoss(profileId, change, overUnreadable) {
  const refuse = (reason) => ({ ok: false, reason });
  if (!profileIds(loadSettings()).includes(profileId)) {
    return refuse(`There is no profile called ${profileId} any more, so nothing was changed. Reload the page.`);
  }
  let text;
  try {
    text = localStorage.getItem(mossKey(profileId));
  } catch {
    return refuse(STORAGE_REFUSED);
  }
  const stored = mossOfText(text);
  if (stored.unreadable && !overUnreadable) return refuse(`${stored.reason} It is still saved here, and nothing was changed.`);
  let changed;
  try {
    changed = change(stored.moss ?? emptyMoss());
  } catch (error) {
    console.warn("moss not changed", error);
    return refuse("That could not be done, and nothing was changed. Reload the page and try again.");
  }
  if (changed.refusal) return refuse(changed.refusal);
  // Read back before it is stored: a moss the reader refuses would lock its holder out of their own.
  const changedText = JSON.stringify(changed);
  const read = readMossText(changedText);
  if (!read.ok) return refuse(read.reason);
  try {
    localStorage.setItem(mossKey(profileId), changedText);
  } catch {
    return refuse(STORAGE_REFUSED);
  }
  return { ok: true, moss: read.moss };
}

/** Change a profile's moss. `change` is handed the stored moss, or an empty one when none is stored,
 *  and returns the new one, or `{ refusal }` to change nothing. It must not be async.
 *
 *  Never call it from inside withProfilesLock: it asks for that lock itself, a lock is not handed to
 *  its own holder twice, and the change would wait out the lock's time and be refused.
 *
 *  Resolves to `{ ok: true, moss }`, or to `{ ok: false, reason }`, a sentence for the page to say,
 *  with storage as it was. It never rejects. A stored moss that cannot be read is written over only
 *  with `overUnreadable`, for a person who asked for that. */
export async function changeMoss(profileId, change, { overUnreadable = false } = {}) {
  let outcome;
  try {
    outcome = await withProfilesLock(() => changeStoredMoss(profileId, change, overUnreadable));
  } catch (error) {
    // Only the lock throws here, and what it says is a sentence for the page: another tab is saving.
    return { ok: false, reason: error.message };
  }
  if (outcome.ok) announceMossChange();
  return outcome;
}
