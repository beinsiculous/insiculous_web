// One file holding everything this device keeps for a profile, for the person to take away and
// bring back (profile-import.js reads it).
//
// Nothing is uploaded: the document is built from localStorage and handed to the browser as a
// download. Achievements and high scores are shared by every profile in this browser, and travel in
// each profile's file as they stand.

import { keepKey } from "./keeps/keep-store.js";
import { slabKey } from "./keeps/slab-store.js";

export const PROFILE_DOWNLOAD_FORMAT = "beinsiculous-profile";
// 2 since the games' saves travel as the backup text games-backup.js writes; a version 1 file
// carried them key by key under `games`, which nothing restores.
export const PROFILE_DOWNLOAD_VERSION = 2;
const SITE_ACHIEVEMENTS_KEY = "beinsiculous.achievements";

/** Stored text as the JSON it holds, or null when nothing is stored or it is not JSON. */
function documentOf(text) {
  if (text === null || text === undefined) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function storedText(storage, key) {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** The download for the profile `profileId` of `settings`, as an object ready for JSON.stringify.
 *  `storage` is localStorage, passed in so a test can hand over its own; null when the browser
 *  refuses it. `gameProgressText` is the games' backup exactly as games-backup.js writes it, or
 *  null: it travels as text, because its numbers must come back digit for digit.
 *
 *  A profile travels with or without its slab and its keep: `withSlab` and `withKeep` false leave
 *  that part out of the file altogether. A part left out is not a part the profile lacks, which is
 *  null, and profile-import.js tells the two apart. */
export function profileDownload(settings, profileId, storage, gameProgressText = null, { withSlab = true, withKeep = true, downloadedAt = new Date() } = {}) {
  return {
    meta: { format: PROFILE_DOWNLOAD_FORMAT, version: PROFILE_DOWNLOAD_VERSION, downloadedAt: downloadedAt.toISOString() },
    profile: { name: profileId, saved: settings.weightsProfiles?.[profileId] ?? null },
    ...(withSlab ? { slab: documentOf(storedText(storage, slabKey(profileId))) } : {}),
    ...(withKeep ? { keep: documentOf(storedText(storage, keepKey(profileId))) } : {}),
    achievements: documentOf(storedText(storage, SITE_ACHIEVEMENTS_KEY)),
    gameProgress: gameProgressText,
  };
}
