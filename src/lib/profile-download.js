// One file holding everything this device keeps for a profile, for the person to take away.
//
// Nothing is uploaded: the text is built from localStorage and handed to the browser as a download.
// The site keeps no slab, only the keep made from one, so the keep is what the file carries.
// Achievements and high scores are shared by every profile in this browser, and travel in each
// profile's file as they stand.

import { allGameStorageKeys } from "./games-saves.js";
import { keepKey } from "./keeps/keep-store.js";

export const PROFILE_DOWNLOAD_FORMAT = "beinsiculous-profile";
export const PROFILE_DOWNLOAD_VERSION = 1;
const SITE_ACHIEVEMENTS_KEY = "beinsiculous.achievements";

/** Stored text as the JSON it holds, or as it stands when it is not JSON; null when nothing is stored. */
function documentOf(text) {
  if (text === null || text === undefined) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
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
 *  `storage` is localStorage, passed in so a test can hand over its own; null when the browser refuses it. */
export function profileDownload(settings, profileId, storage, downloadedAt = new Date()) {
  const games = {};
  for (const key of allGameStorageKeys()) {
    const stored = documentOf(storedText(storage, key));
    if (stored !== null) games[key] = stored;
  }
  return {
    meta: { format: PROFILE_DOWNLOAD_FORMAT, version: PROFILE_DOWNLOAD_VERSION, downloadedAt: downloadedAt.toISOString() },
    profile: { name: profileId, saved: settings.weightsProfiles?.[profileId] ?? null },
    keep: documentOf(storedText(storage, keepKey(profileId))),
    achievements: documentOf(storedText(storage, SITE_ACHIEVEMENTS_KEY)),
    games,
  };
}
