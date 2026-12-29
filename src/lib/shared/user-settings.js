// On-device user settings: localStorage persistence, import/export, migration from older shapes.
// The questionnaire IS the settings: named weights profiles (the answers ride inside each at
// weights.questionnaire.answers), one of them active, plus device-only extras. Nothing secret lives here.
import { DAY_KEY_ORDER } from "./fortknight-rules.js";
import { keepProfileIds, savedKeepProfileIds } from "../keeps/keep-store.js";
import { savedSlabProfileIds, slabProfileIds } from "../keeps/slab-store.js";
import { mossProfileIds } from "../moss/moss-store.js";
import { playerOf } from "./player-code.js";
import { writePlayerMirror } from "./player-mirror.js";
import { randomProfileName } from "./profile-names.js";

const STORAGE_KEY = "fortknight.user-settings";
/** The pre-migration record of each schema step, kept (minus the old AI-provider block and its key) so a bad
 *  migration can be recovered: fortknight.user-settings.v1-backup, .v2-backup, … — one key per version, never reused. */
const backupStorageKey = (schemaVersion) => `${STORAGE_KEY}.v${Number.isInteger(schemaVersion) ? schemaVersion : 1}-backup`;
/** Where this device's generated default profile name lives — its own key, so a first visit costs one
 *  small write instead of a whole settings record nobody asked to save yet. */
const DEVICE_NAME_KEY = "fortknight.default-profile-id";
export const SETTINGS_SCHEMA_VERSION = 3;
/** The default (and first) profile id of a device's settings. Moved here from weights-rules.js when the
 *  creation chain was removed (2026-08-30); it lived there so workspace-docs.js could read it without an
 *  import cycle, and both of those files are gone. */
export const DEFAULT_WEIGHTS_ID = "username";
/** The default profile id (kept under its old name for the pages that import it). */
export const USER_WEIGHTS_ID = DEFAULT_WEIGHTS_ID;

/** Lowercase kebab-case id from a free-text name (weights ids are immutable once published). */
export function slugifyId(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "username";
}

/** The active profile's weights of a device's settings (docs/app.md "User settings":
 *  `weightsProfiles` keyed by weights id + `activeWeightsId`), or null when that profile has not been
 *  saved yet. */
export function activeWeights(settings) {
  const profiles = settings?.weightsProfiles;
  if (!profiles || typeof profiles !== "object") return null;
  return profiles[settings.activeWeightsId] || null;
}

export function defaultSettings() {
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    theme: "fort-knight", // ignored: the page’s face picks its skin. Field kept so old exports still import cleanly
    epochOverride: null,
    timezone: null,
    activeSeasonId: null,
    weightsProfiles: {}, // weights id -> weights file (weights.schema.json); a profile appears once it is saved
    activeWeightsId: DEFAULT_WEIGHTS_ID,
    hidden: [],
    overrides: {},
    added: [],
    dayNotes: {},
  };
}

/** Bring any stored/exported settings object up to the current shape (pure).
 *  v1 → v3: `weightsProfiles` + `activeWeightsId` are kept as they are (the AI-provider block, including
 *  any API key, is dropped); v2 → v3: the single `weights` becomes the one profile under its id (the
 *  DEFAULT_WEIGHTS_ID fallback when unnamed; loadSettings swaps that for the device's generated name
 *  when no profile is saved) and is made active. Every profile's `id` is normalised to its key; unknown keys are dropped.
 *  `recoveredProfiles` (optional, id -> weights) are added when their id is free — how loadSettings() hands
 *  back the profiles the v1 → v2 step parked in the backup. */
export function migrateSettings(parsed, recoveredProfiles = null) {
  const defaults = defaultSettings();
  const source = { ...parsed };
  const migrated = {};
  for (const key of Object.keys(defaults)) migrated[key] = key in source ? source[key] : defaults[key];
  migrated.schemaVersion = SETTINGS_SCHEMA_VERSION;
  migrated.epochOverride = validEpochOverride(migrated.epochOverride);
  const profiles = {};
  const storedProfiles = source.weightsProfiles && typeof source.weightsProfiles === "object" ? source.weightsProfiles : {};
  // Profile keys are weights ids: kebab-case (a file an assistant named "My Profile" lands as my-profile);
  // two stored keys that slugify alike keep both profiles (the second becomes my-profile-2, and so on).
  const renamed = {}; // stored key -> final id, so the active id follows its profile
  for (const [key, weights] of Object.entries(storedProfiles)) {
    if (!weights || typeof weights !== "object") continue;
    const id = freeProfileId(profiles, profileIdFrom(key));
    profiles[id] = { ...weights, id };
    renamed[key] = id;
  }
  if (source.weights && typeof source.weights === "object") { // v2’s single profile
    const id = profileIdFrom(source.weights.id);
    profiles[id] = { ...source.weights, id };
    migrated.activeWeightsId = id;
  }
  for (const [key, weights] of Object.entries(recoveredProfiles || {})) {
    const id = profileIdFrom(key);
    if (!(id in profiles) && weights && typeof weights === "object") profiles[id] = { ...weights, id };
  }
  if (typeof migrated.activeWeightsId === "string") migrated.activeWeightsId = renamed[migrated.activeWeightsId] || profileIdFrom(migrated.activeWeightsId);
  migrated.weightsProfiles = profiles;
  const ids = Object.keys(profiles);
  // An active id that names no saved profile is legitimate: a profile started (nav dropdown "New…") and not saved
  // yet must survive the page load that follows; only a missing/invalid id falls back to the first saved profile.
  if (typeof migrated.activeWeightsId !== "string" || !migrated.activeWeightsId) migrated.activeWeightsId = ids[0] || DEFAULT_WEIGHTS_ID;
  return migrated;
}

/** A profile id from any id-ish value: kebab-case via slugifyId, the default id when empty. */
export function profileIdFrom(value) {
  const id = typeof value === "string" ? slugifyId(value) : "";
  return id || DEFAULT_WEIGHTS_ID;
}

/** `wanted` when no profile has it yet, else wanted-2, wanted-3, … */
function freeProfileId(profiles, wanted) {
  if (!(wanted in profiles)) return wanted;
  let counter = 2;
  while (`${wanted}-${counter}` in profiles) counter += 1;
  return `${wanted}-${counter}`;
}

/** `incoming` with the player `current` has, wherever its own says nothing. A file from before players
 *  had codes, or from a device where a game was never played, must not take one away. */
export function withPlayerKept(incoming, current) {
  const [here, there] = [playerOf(current), playerOf(incoming)];
  const { player: replaced, ...profile } = incoming;
  const looks = { ...here.looks, ...there.looks };
  const player = { ...here, ...there, looks };
  if (Object.keys(looks).length === 0) delete player.looks;
  return Object.keys(player).length ? { ...profile, player } : profile;
}

/** Merge the profiles of an imported settings file into a device's: profiles in the file are added or updated,
 *  the device's others are kept, the file's device extras win; the active profile is the file's when it carries
 *  one, else the device's. Pure — returns a new settings object. */
export function mergeImportedSettings(current, imported) {
  const weightsProfiles = { ...(current.weightsProfiles || {}) };
  for (const [id, profile] of Object.entries(imported.weightsProfiles || {})) {
    weightsProfiles[id] = withPlayerKept(profile, weightsProfiles[id]);
  }
  const activeWeightsId = imported.weightsProfiles?.[imported.activeWeightsId] ? imported.activeWeightsId : current.activeWeightsId;
  return { ...imported, weightsProfiles, activeWeightsId };
}

/** {date, dayKey} with a real ISO date and a known day key, else null (a bad anchor must not break date resolution). */
function validEpochOverride(epochOverride) {
  if (!epochOverride || typeof epochOverride.date !== "string" || !DAY_KEY_ORDER.includes(epochOverride.dayKey)) return null;
  const [year, month, day] = epochOverride.date.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const isRealDate = /^\d{4}-\d{2}-\d{2}$/.test(epochOverride.date) && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return isRealDate ? { date: epochOverride.date, dayKey: epochOverride.dayKey } : null;
}

/** The profiles a v1 → v2 migration parked in the v1 backup record (id -> weights), for the v2 → v3 step. */
function parkedProfiles() {
  try {
    const backup = JSON.parse(localStorage.getItem(backupStorageKey(1)) || "null");
    return backup?.weightsProfiles && typeof backup.weightsProfiles === "object" ? backup.weightsProfiles : null;
  } catch {
    return null;
  }
}

let deviceProfileId = null; // what this page view last used, for when storage cannot say

/** This device's generated default profile name (adjective-noun-title) — made once, then remembered.
 *  Storage is asked first, since another tab can have deleted the profile of that name. The memo is for
 *  a browser that stores nothing: loadSettings() runs several times per page view (the Profile page alone
 *  reads it three times) and every one of them must show the same name. Each localStorage call is guarded on
 *  its own: with storage blocked the name is stable for the page view but cannot outlive it, which is
 *  the best available behaviour rather than a placeholder everybody shares. */
export function deviceDefaultProfileId() {
  try {
    const stored = localStorage.getItem(DEVICE_NAME_KEY);
    if (stored) return (deviceProfileId = stored);
  } catch (error) {
    console.warn("device profile name unreadable, generating one", error);
  }
  const generated = randomProfileName();
  try {
    localStorage.setItem(DEVICE_NAME_KEY, generated);
    deviceProfileId = generated;
  } catch (error) {
    console.warn("device profile name not stored, it lasts this page view only", error);
    deviceProfileId = deviceProfileId ?? generated;
  }
  return deviceProfileId;
}

/** Have the next page view generate another name. A deleted profile's name must not come back as the
 *  default one, or a game still open on it would save the profile back into being. */
export function forgetDeviceDefaultProfileId() {
  localStorage.removeItem(DEVICE_NAME_KEY);
}

/** A device with nothing saved shows its generated name rather than the bare fallback id. Applied on the
 *  way out of loadSettings so the pure functions above stay pure: a fresh device, a v2 record whose
 *  `weights` was null, and the reload after the last profile is deleted all land here. */
function withDeviceDefaultName(settings) {
  const noneSaved = Object.keys(settings.weightsProfiles || {}).length === 0;
  if (noneSaved && settings.activeWeightsId === DEFAULT_WEIGHTS_ID) settings.activeWeightsId = deviceDefaultProfileId();
  return settings;
}

export function loadSettings() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return withDeviceDefaultName(defaultSettings());
    const parsed = JSON.parse(stored);
    const isOlder = !Number.isInteger(parsed.schemaVersion) || parsed.schemaVersion < SETTINGS_SCHEMA_VERSION;
    // v2 → v3 recovers the profiles the earlier collapse parked in the backup (lossless; the person can delete them).
    const settings = migrateSettings(parsed, isOlder && parsed.schemaVersion === 2 ? parkedProfiles() : null);
    // Older records are migrated in place (the pre-migration copy is kept, minus the AI key);
    // newer ones are only read through — never downgraded on disk.
    if (isOlder) {
      const { aiProvider, ...backup } = parsed; // never keep the old API key around
      localStorage.setItem(backupStorageKey(parsed.schemaVersion), JSON.stringify(backup)); // its own key: the v1 backup stays intact
      saveSettings(settings); // purge old fields (and the key) from the live record right away
    }
    return withDeviceDefaultName(settings);
  } catch (error) {
    console.warn("settings unreadable, using defaults", error);
    return withDeviceDefaultName(defaultSettings());
  }
}

/** Remove the copies kept of the record before each migration. They hold the profiles as they were,
 *  so a device that is to hold nothing of a person's must not keep them. */
export function forgetSettingsBackups() {
  const backups = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key !== null && key.startsWith(`${STORAGE_KEY}.`)) backups.push(key);
  }
  for (const key of backups) localStorage.removeItem(key);
}

export function saveSettings(settings) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  writePlayerMirror(withDeviceDefaultName({ ...settings }));
}

/** loadSettings for a caller that writes back what it read. Throws where loadSettings would answer
 *  with defaults or a cut-down copy, fit only to be shown: writing those would erase the record. */
export function loadSettingsToChange() {
  const settings = loadSettings(); // brings an older record up to date on disk, when there is room to
  const stored = localStorage.getItem(STORAGE_KEY);
  let schemaVersion = SETTINGS_SCHEMA_VERSION;
  try {
    if (stored !== null) schemaVersion = JSON.parse(stored).schemaVersion;
  } catch {
    throw new Error("The profiles saved in this browser are damaged, so nothing was changed. To start again, clear this site’s data in your browser’s settings.");
  }
  if (schemaVersion > SETTINGS_SCHEMA_VERSION) throw new Error("The profiles in this browser were saved by a newer version of this site, so nothing was changed. Reload the page.");
  if (schemaVersion !== SETTINGS_SCHEMA_VERSION) throw new Error("This browser has no room to update its saved profiles, so nothing was changed. Free some space and try again.");
  return settings;
}

/** Dispatched on document by code that saves a profile without reloading the page, so the header's
 *  profile switcher can redraw. Pages that reload after saving have no need of it. */
export const PROFILES_CHANGED_EVENT = "beinsiculous:profiles-changed";

/** Dispatched on document, cancelable, by the header's profile switcher before it leaves the active
 *  profile for another. Its detail is `{ go, stay }`: a page with something to ask first cancels the
 *  event and calls one of the two itself. */
export const PROFILE_LEAVING_EVENT = "beinsiculous:profile-leaving";

/** Tell the page a profile was saved without a reload. */
export function announceProfiles() {
  if (typeof document !== "undefined") document.dispatchEvent(new Event(PROFILES_CHANGED_EVENT));
}

// ----- profiles (pure operations on a settings object; callers save) -----

/** Saved profile ids in stored order; the active one is `settings.activeWeightsId` (which may not be saved yet). */
export function profileIds(settings) {
  return Object.keys(settings.weightsProfiles || {});
}

/** Store `weights` under its id and make it the active profile. Returns `settings`. */
export function setActiveWeights(settings, weights) {
  const id = profileIdFrom(typeof weights?.id === "string" && weights.id ? weights.id : settings.activeWeightsId);
  settings.weightsProfiles = { ...(settings.weightsProfiles || {}), [id]: { ...weights, id } };
  settings.activeWeightsId = id;
  return settings;
}

/** A profile id from what the person typed: kebab-case, non-empty, unused. Throws with a readable message. */
export function newProfileId(settings, typedName) {
  const id = slugifyId(typedName || "");
  if (!id || !String(typedName || "").trim()) throw new Error("A profile needs a name.");
  // Profiles are the keys of a plain object, where "constructor" always looks taken.
  if (id in {}) throw new Error(`A profile cannot be called ${id}. Choose another name.`);
  if (profileIds(settings).includes(id) || id === settings.activeWeightsId) throw new Error(`There is already a profile called ${id}.`);
  // A keep can be left stored under a name no profile has. A profile created, copied or renamed into
  // that name would show that keep as its own, so the name is not free until the keep is deleted.
  if (keepProfileIds().includes(id)) throw new Error(`A keep is already saved on this device under the name ${id}. Choose another name, or delete that keep on the Profile page.`);
  if (savedKeepProfileIds().includes(id)) throw new Error(`Changes to a keep are already saved on this device under the name ${id}. Choose another name, or delete those changes on the Profile page.`);
  if (slabProfileIds().includes(id)) throw new Error(`A slab is already saved on this device under the name ${id}. Choose another name, or delete that slab on the Profile page.`);
  if (savedSlabProfileIds().includes(id)) throw new Error(`Changes to a slab are already saved on this device under the name ${id}. Choose another name, or delete those changes on the Profile page.`);
  if (mossProfileIds().includes(id)) throw new Error(`A moss is already saved on this device under the name ${id}. Choose another name, or delete that moss on the Profile page.`);
  return id;
}

/** Every id newProfileId would refuse: the saved profiles, the active one even when it is not saved
 *  yet, and any name a keep, a slab or a moss is stored under. What a generated name must avoid. */
export function takenProfileIds(settings) {
  return [...new Set([...profileIds(settings), settings.activeWeightsId, ...keepProfileIds(), ...savedKeepProfileIds(), ...slabProfileIds(), ...savedSlabProfileIds(), ...mossProfileIds()])];
}

/** The codes this device's profiles have, which a suggestion avoids. */
export function takenPlayerCodes(settings) {
  return Object.values(settings.weightsProfiles || {}).map((profile) => playerOf(profile).code).filter(Boolean);
}

/** Make `id` the active profile (it need not be saved yet — an unsaved profile shows typical defaults). */
export function switchProfile(settings, id) {
  settings.activeWeightsId = id;
  return settings;
}

/** What a profile holds before anyone has answered anything. */
export function emptyProfile(id) {
  return { id, questionnaire: { answers: {} } };
}

/** A new profile with nothing in it but its player and its picture, saved and active at once. Saved,
 *  because only a saved profile is listed in the dropdown: one left unsaved would be lost the moment
 *  the person switched away from it.
 *  @param {any} settings
 *  @param {string} typedName
 *  @param {object} [player]
 *  @param {string | null} [picture] - the slug of the game whose look is the profile's picture */
export function createProfile(settings, typedName, player = {}, picture = null) {
  const profile = emptyProfile(newProfileId(settings, typedName));
  if (picture !== null) profile.picture = picture;
  return setActiveWeights(settings, Object.keys(player).length ? { ...profile, player } : profile);
}

/** Copy the saved profile `fromId` under a new name and make the copy active. */
export function duplicateProfile(settings, fromId, typedName, code) {
  const source = settings.weightsProfiles?.[fromId];
  if (!source) throw new Error(`Profile ${fromId} has not been saved yet — save it before duplicating.`);
  const id = newProfileId(settings, typedName);
  const copy = { ...JSON.parse(JSON.stringify(source)), id };
  // Two players with one code cannot play together, so the copy never keeps the original's.
  if (copy.player || code) copy.player = { ...copy.player, code };
  return setActiveWeights(settings, copy);
}

/** Rename a profile: its id changes with the name (ids are the weights file names, weights.<id>.json), the
 *  answers and weights move under the new id, and the active id follows. An unsaved profile just changes id. */
export function renameProfile(settings, fromId, typedName) {
  const id = newProfileId(settings, typedName);
  const source = settings.weightsProfiles?.[fromId];
  if (source) {
    const { [fromId]: moved, ...others } = settings.weightsProfiles;
    settings.weightsProfiles = { ...others, [id]: { ...JSON.parse(JSON.stringify(moved)), id } };
  }
  if (settings.activeWeightsId === fromId) settings.activeWeightsId = id;
  return settings;
}

/** Forget a profile (any of them, the last one included). Deleting the active one activates the first other;
 *  with none left the device is back to a blank, unsaved default profile. */
export function deleteProfile(settings, id) {
  const remaining = profileIds(settings).filter((other) => other !== id);
  const { [id]: dropped, ...profiles } = settings.weightsProfiles || {};
  settings.weightsProfiles = profiles;
  if (settings.activeWeightsId === id) settings.activeWeightsId = remaining[0] || DEFAULT_WEIGHTS_ID;
  return settings;
}

export function exportSettings(settings) {
  return JSON.stringify(settings, null, 2) + "\n";
}

/** Is this parsed JSON a user-settings file?
 *
 *  This is the surviving half of `classifyAssistantDocument` (workspace-docs.js, removed 2026-08-30
 *  with the creation chain — see the tag `creation-chain-parked`), and it keeps that function's BRANCH
 *  ORDER, not just its last test. The order is load-bearing: a meal-plan document also carries an
 *  integer `schemaVersion` with no `source` and no `cycleLengthDays` (meal-plan.schema.json requires
 *  only schemaVersion/kind/items), so the settings test alone would accept one and migrateSettings
 *  would quietly merge it into the device's profiles. The classifier returned "meal-plan" first; so
 *  does this. A weights file needs no separate exclusion — it carries both `cycleLengthDays` and
 *  `source`, which the final test already rejects. */
function isUserSettingsDocument(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  if (value.kind === "meal-plan" && Array.isArray(value.items)) return false;
  return Number.isInteger(value.schemaVersion) && value.source === undefined && value.cycleLengthDays === undefined;
}

/** Parse a settings file (any schema version) into the current shape; throws when it is not one. */
export function importSettings(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!isUserSettingsDocument(parsed)) throw new Error("Not a FortKnight user-settings file.");
  return migrateSettings(parsed);
}
