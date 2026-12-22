import {
  GAMES,
  gameStorageKeys,
  isPlainObject,
  isWellFormedUnicode,
} from "./games-saves.js";

export const MAX_SCORES_PER_MODE = 10;

function validScoreEntry(entry) {
  return isPlainObject(entry)
    && Number.isSafeInteger(entry.score) && entry.score >= 0
    && Number.isSafeInteger(entry.at) && entry.at >= 0;
}

/** Merge validated or readable score documents using the engine's dedupe, ordering and cap. */
export function mergeScoreDocuments(...documents) {
  const modes = new Map();
  for (const document of documents) {
    if (!isPlainObject(document) || !isPlainObject(document.modes)) continue;
    for (const [mode, entries] of Object.entries(document.modes)) {
      if (!Array.isArray(entries) || !isWellFormedUnicode(mode)) continue;
      const kept = modes.get(mode) || new Map();
      for (const entry of entries) {
        if (!validScoreEntry(entry)) continue;
        kept.set(`${entry.score}:${entry.at}`, { score: entry.score, at: entry.at });
      }
      modes.set(mode, kept);
    }
  }
  return {
    modes: Object.fromEntries([...modes].map(([mode, entries]) => [
      mode,
      [...entries.values()]
        .sort((first, second) => second.score - first.score || first.at - second.at)
        .slice(0, MAX_SCORES_PER_MODE),
    ])),
  };
}

function scoresUnderKey(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** One game's current/former union as [{mode, entries}], best first within each mode. */
export function loadGameScores(slug) {
  const documents = gameStorageKeys(slug, "scores").map(scoresUnderKey).filter(Boolean);
  const merged = mergeScoreDocuments(...documents);
  return Object.entries(merged.modes)
    .map(([mode, entries]) => ({ mode, entries }))
    .filter(({ entries }) => entries.length > 0)
    .sort((first, second) => first.mode.localeCompare(second.mode));
}

export function gameScoresSignature(slug) {
  return JSON.stringify(loadGameScores(slug));
}

export function hasUnreadableGameScores(slug) {
  for (const key of gameStorageKeys(slug, "scores")) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (!isPlainObject(parsed) || !isPlainObject(parsed.modes) || Number.isInteger(parsed.version)) return true;
    } catch {
      return true;
    }
  }
  return false;
}

export function clearGameScores(additionalKeys = []) {
  const keys = new Set([
    ...GAMES.flatMap(({ slug }) => gameStorageKeys(slug, "scores")),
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
