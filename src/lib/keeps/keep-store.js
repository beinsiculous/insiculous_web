// Where keeps live in the browser: one per profile, in the visitor's own storage, and nowhere else.
//
// A keep is a household's plan. It is never uploaded, and this repository holds none. Each profile's
// keep has its own key, so saving, moving and deleting one profile's keep never rewrites another's.
//
// The key is new. The site's earlier keep lived under `beinsiculous.keep`, and that file is not read any
// more; a different key is what stops this store ever mistaking one for the other.
import { readKeepText } from "./read-keep.js";

/** Dispatched on document whenever a keep is saved or forgotten, so components that show one can redraw. */
export const KEEP_CHANGED_EVENT = "beinsiculous:fort-knight-keep-changed";

export const KEEP_KEY_PREFIX = "beinsiculous.fort-knight-keep.";
// Shares no prefix with a keep's key, because each store finds its own by prefix.
export const SAVED_KEEP_KEY_PREFIX = "beinsiculous.fort-knight-saved-keep.";

/** The storage key of the keep saved the site read before it was rebuilt. Only ever removed. */
export const OLD_KEEP_KEY = "beinsiculous.keep";

export function keepKey(profileId) {
  return `${KEEP_KEY_PREFIX}${profileId}`;
}

/** Tell the page a keep changed. Called only once storage holds its final state, because a listener
 *  redraws by reading storage back: announcing part-way would draw a keep that is about to be undone. */
export function announceKeepChange() {
  if (typeof document !== "undefined") document.dispatchEvent(new Event(KEEP_CHANGED_EVENT));
}

/** Remove a profile's keep without announcing it. Returns whether the browser allowed it. */
function removeKeep(profileId) {
  try {
    localStorage.removeItem(keepKey(profileId));
    return true;
  } catch {
    return false;
  }
}

/** The stored text of a profile's keep, or null when there is none or the browser refuses storage. */
export function storedKeepText(profileId) {
  try {
    return localStorage.getItem(keepKey(profileId));
  } catch {
    return null;
  }
}

/** Store a profile's keep. Lets a storage refusal throw to the caller, who has something to tell the person. */
export function storeKeepText(profileId, text) {
  localStorage.setItem(keepKey(profileId), text);
  forgetSavedKeep(profileId);
  announceKeepChange();
}

/** Forget a profile's keep, and with it the saved keep: changes saved on the site are changes to
 *  that keep, and do not outlive it. Safe to call when there is none. */
export function forgetKeep(profileId) {
  forgetSavedKeep(profileId);
  if (removeKeep(profileId)) announceKeepChange();
}

function profileIdsUnder(prefix) {
  const ids = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(prefix)) ids.push(key.slice(prefix.length));
    }
  } catch {
    // A browser refusing storage holds no keeps.
  }
  return ids.sort();
}

/** Every profile id a keep is stored under, saved profile or not. */
export function keepProfileIds() {
  return profileIdsUnder(KEEP_KEY_PREFIX);
}

/** The key of a profile's saved keep: its keep with the changes its holder saved on the site and
 *  has not yet made the profile's (saved-keep.js). Stored only while the two differ. */
export function savedKeepKey(profileId) {
  return `${SAVED_KEEP_KEY_PREFIX}${profileId}`;
}

/** The stored text of a profile's saved keep, or null when it has no saved changes or the browser
 *  refuses storage. */
export function storedSavedKeepText(profileId) {
  try {
    return localStorage.getItem(savedKeepKey(profileId));
  } catch {
    return null;
  }
}

/** Every profile id a saved keep is stored under, saved profile or not. */
export function savedKeepProfileIds() {
  return profileIdsUnder(SAVED_KEEP_KEY_PREFIX);
}

/** Forget a profile's saved keep, and with it every change saved to its keep on the site. Safe to
 *  call when there is none. */
export function forgetSavedKeep(profileId) {
  try {
    localStorage.removeItem(savedKeepKey(profileId));
  } catch {
    // A browser refusing storage has nothing to forget.
  }
}

/** A profile's stored keep, made safe to act on. One of:
 *    { status: "keep", keep }      — it passed the same readKeep a picked file goes through;
 *    { status: "none" }            — nothing is stored;
 *    { status: "cleared", reason } — what was stored could not be read at all, so it was forgotten;
 *    { status: "kept", reason }    — it reads, but this page cannot draw it, and it was NOT deleted.
 *  The last two differ on purpose. Wreckage that will not parse helps nobody and would otherwise sit in
 *  storage unseen. A keep that parses and is refused is usually one from a newer version of the site,
 *  open in an older tab: deleting it would destroy a household's keep for want of a reload. */
export function readStoredKeep(profileId) {
  const text = storedKeepText(profileId);
  if (text === null) return { status: "none" };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  if (parsed === null) {
    // Not announced: the caller is already drawing from this result, and a listener that redraws by
    // calling back in here would otherwise be re-entered, without end if the browser refused the removal.
    removeKeep(profileId);
    forgetSavedKeep(profileId);
    return { status: "cleared", reason: "The keep saved here could not be read, so it has been forgotten. Upload your slab or load your keep again." };
  }
  const result = readKeepText(text);
  if (!result.ok) return { status: "kept", reason: `${result.reason} It is still saved here; nothing was deleted.`, bumped: result.bumped === true };
  return { status: "keep", keep: result.keep };
}

/** Whether a keep from before the rebuild is still stored in this browser. */
export function hasOldKeep() {
  try {
    return localStorage.getItem(OLD_KEEP_KEY) !== null;
  } catch {
    return false;
  }
}

/** Delete the keep from before the rebuild. */
export function forgetOldKeep() {
  try {
    localStorage.removeItem(OLD_KEEP_KEY);
  } catch {
    // A browser refusing storage has nothing to forget.
  }
}
