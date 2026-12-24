import {
  GAMES,
  displayableDate,
  gameStorageKeys,
  prettifyIdentifier,
} from "./games-saves.js";

export { GAMES };

// Achievements the games' browser builds record, one localStorage key per game:
// `beinsiculous.games.<slug>.achievements`. Its own key per game, deliberately separate from
// `fortknight.user-settings` and the keep — different documents from different apps, and
// sharing a key would let one migrate into the other the first time either changed shape
// (keeps/keep-store.js makes the argument). The value is the engine's native achievement save file,
// byte for byte: {"unlocks": {"<achievement id>": {"unlocked_at": <unix seconds>}}} — the
// `engine_core` achievements module's on-disk JSON — so a wasm build persists exactly what it
// already writes on desktop. The games write these keys; this module reads them for the
// /profile/ board and deletes them on request. Scores live beside them in games-scores.js.
// Restore writes through games-backup.js, whose output is pinned to the native parser fixtures.
//
// A renamed game leaves its unlocks under its former slug's key. The board shows the union of
// current and former keys so progress is visible before the renamed game is ever opened.
//
// The save file carries ids only; names and descriptions come from the manifest when a page
// passes one, and the board falls back to prettifying the id when no catalog is present.

/** Dated unlocks first, oldest first; undated ones last. */
function byUnlockDate(first, second) {
  if (!first.unlockedAt) return second.unlockedAt ? 1 : 0;
  if (!second.unlockedAt) return -1;
  return first.unlockedAt.getTime() - second.unlockedAt.getTime();
}

/** "beat_cpu_easy" → "Beat Cpu Easy" — the honest rendering of an id-only save file. */
export function achievementTitleFromId(achievementId) {
  return prettifyIdentifier(achievementId);
}

/**
 * One parsed save file → [{id, unlockedAt: Date|null}], dated unlocks first (oldest first),
 * undated ones last. Pure, and deliberately strict about shape: `unlocks` must be a plain object,
 * and an `unlocked_at` that is not a positive integer inside the Date-valid range counts as
 * undated rather than rendering as "Invalid Date" or a 1970 unlock. Anything else malformed
 * yields [] — the board renders from whatever is readable.
 */
export function unlocksFromSaveFile(saveFile) {
  const records = saveFile && typeof saveFile === "object" && !Array.isArray(saveFile) ? saveFile.unlocks : null;
  if (!records || typeof records !== "object" || Array.isArray(records)) return [];
  return Object.entries(records)
    .map(([id, record]) => {
      const seconds = record && typeof record === "object" && !Array.isArray(record) ? record.unlocked_at : null;
      const unlockedAt = displayableDate(seconds);
      return { id, unlockedAt };
    })
    .sort(byUnlockDate);
}

/** One key's readable unlocks, or [] for a missing key, blocked storage, or malformed JSON. */
function unlocksUnderKey(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    return unlocksFromSaveFile(JSON.parse(raw));
  } catch {
    return [];
  }
}

/**
 * One game's readable unlocks: [{id, unlockedAt: Date|null}], sorted as `unlocksFromSaveFile`
 * sorts. For a game with a `formerSlug`, the union of its key and the former slug's key, each read
 * on its own so an unreadable half never hides the other. For an id in both, a dated unlock
 * supersedes an undated one, and of two dated ones the earlier wins, as the engine keeps the
 * earliest when it folds the former key in. Keyed on a Map so an id such as `__proto__` is kept as
 * the save file spells it. Takes the current slug only: a former slug has no row, so it reads its own key alone.
 */
export function loadGameUnlocks(slug) {
  const unlocksById = new Map();
  for (const key of gameStorageKeys(slug, "achievements")) {
    for (const unlock of unlocksUnderKey(key)) {
      const kept = unlocksById.get(unlock.id);
      const datedEarlier = unlock.unlockedAt
        && (!kept?.unlockedAt || unlock.unlockedAt.getTime() < kept.unlockedAt.getTime());
      if (!kept || datedEarlier) unlocksById.set(unlock.id, unlock);
    }
  }
  return [...unlocksById.values()].sort(byUnlockDate);
}

/**
 * What this browser has recorded: [{slug, title, unlocks}] for every game with at least one
 * readable unlock. A missing key, blocked storage, or malformed JSON contributes nothing.
 */
export function loadGameAchievements() {
  return GAMES.map(({ slug, title }) => ({ slug, title, unlocks: loadGameUnlocks(slug) }))
    .filter((board) => board.unlocks.length > 0);
}

/**
 * Remove every game's recorded achievements from this device — under its former slug's key too,
 * since the board shows the union of both and the button must clear what it shows.
 */
export function clearGameAchievements(additionalKeys = []) {
  const keys = new Set([
    ...GAMES.flatMap(({ slug }) => gameStorageKeys(slug, "achievements")),
    ...additionalKeys,
  ]);
  for (const key of keys) {
    try {
      localStorage.removeItem(key);
    } catch {
      // storage blocked — nothing readable to remove either
    }
  }
}

/** Merge two validated native achievement documents without allowing an undated record to erase a date. */
export function mergeAchievementDocuments(current, imported) {
  const merged = new Map();
  for (const document of [current, imported]) {
    for (const [id, record] of Object.entries(document?.unlocks || {})) {
      const seconds = record.unlocked_at;
      const kept = merged.get(id);
      if (kept === undefined) {
        merged.set(id, seconds);
        continue;
      }
      const keptDate = displayableDate(kept);
      const candidateDate = displayableDate(seconds);
      if ((candidateDate && !keptDate) || (Boolean(candidateDate) === Boolean(keptDate) && seconds < kept)) {
        merged.set(id, seconds);
      }
    }
  }
  return {
    unlocks: Object.fromEntries([...merged].map(([id, seconds]) => [id, { unlocked_at: seconds }])),
  };
}
