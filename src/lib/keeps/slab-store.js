// Where a profile's slab lives in the browser: beside its keep, in the visitor's own storage.
//
// The slab is the fort's spreadsheet, kept as the file it was, so that it can be downloaded again
// byte for byte and its keeps made again after the site changes how it reads one. Like a keep it is a
// household's plan: it is never uploaded, and this repository holds none.
//
// A Champion's profile has a second one, the saved slab: the profile's slab with the changes made on
// the site, stored only while the two differ. It is not part of the profile: a profile's file does not
// carry it, and it is lost with the browser's storage.
//
// No key here shares a prefix with a keep's or with the other's, because each store finds its own by
// prefix.

export const SLAB_KEY_PREFIX = "beinsiculous.fort-knight-slab.";
export const SAVED_SLAB_KEY_PREFIX = "beinsiculous.fort-knight-saved-slab.";

export function slabKey(profileId) {
  return `${SLAB_KEY_PREFIX}${profileId}`;
}

// In pieces, because String.fromCharCode refuses an argument list as long as a spreadsheet.
function base64OfBytes(bytes) {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
}

function bytesOfBase64(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** The text a slab is stored as: its file name and its bytes in base64. */
export function slabText(name, bytes) {
  return JSON.stringify({ name, bytes: base64OfBytes(bytes) });
}

/** A slab from its stored text, as { name, bytes }, or null when the text is not one. */
export function slabOfText(text) {
  try {
    const stored = JSON.parse(text);
    if (typeof stored?.name !== "string" || typeof stored?.bytes !== "string") return null;
    return { name: stored.name, bytes: bytesOfBase64(stored.bytes) };
  } catch {
    return null;
  }
}

/** The stored text of a profile's slab, or null when there is none or the browser refuses storage. */
export function storedSlabText(profileId) {
  try {
    return localStorage.getItem(slabKey(profileId));
  } catch {
    return null;
  }
}

/** A profile's slab as { name, bytes }, or null. */
export function storedSlab(profileId) {
  const text = storedSlabText(profileId);
  return text === null ? null : slabOfText(text);
}

/** Put a profile's slab text where it belongs, or remove it when `text` is null. Throws when the
 *  browser refuses, so the caller can say so. */
export function setSlabText(profileId, text) {
  if (text === null) localStorage.removeItem(slabKey(profileId));
  else localStorage.setItem(slabKey(profileId), text);
}

function profileIdsUnder(prefix) {
  const ids = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(prefix)) ids.push(key.slice(prefix.length));
    }
  } catch {
    // A browser refusing storage holds no slabs.
  }
  return ids.sort();
}

/** Every profile id a slab is stored under, saved profile or not. */
export function slabProfileIds() {
  return profileIdsUnder(SLAB_KEY_PREFIX);
}

export function savedSlabKey(profileId) {
  return `${SAVED_SLAB_KEY_PREFIX}${profileId}`;
}

/** The stored text of a profile's saved slab, or null when it has no saved changes or the browser
 *  refuses storage. */
export function storedSavedSlabText(profileId) {
  try {
    return localStorage.getItem(savedSlabKey(profileId));
  } catch {
    return null;
  }
}

/** Every profile id a saved slab is stored under, saved profile or not. */
export function savedSlabProfileIds() {
  return profileIdsUnder(SAVED_SLAB_KEY_PREFIX);
}

/** Forget a profile's saved slab, and with it every change saved on the site. Safe to call when
 *  there is none. */
export function forgetSavedSlab(profileId) {
  try {
    localStorage.removeItem(savedSlabKey(profileId));
  } catch {
    // A browser refusing storage has nothing to forget.
  }
}

/** Forget a profile's slab. Safe to call when there is none. */
export function forgetSlab(profileId) {
  try {
    localStorage.removeItem(slabKey(profileId));
  } catch {
    // A browser refusing storage has nothing to forget.
  }
}
