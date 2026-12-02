import { mergeAchievementDocuments } from "./games-achievements.js";
import { allGameStorageKeys, displayableDate, isPlainObject, isWellFormedUnicode } from "./games-saves.js";
import { mergeScoreDocuments } from "./games-scores.js";
import { withExclusiveGameProgressMutation } from "./game-progress-lock.js";

export const GAME_PROGRESS_FORMAT = "beinsiculous.game-progress";
export const GAME_PROGRESS_VERSION = 1;
export const GAME_PROGRESS_BYTE_LIMIT = 1_048_576;

const V1_SLUGS = [
  "tong", "pong", "food-pyramid", "breakout", "toast-busters", "invaders",
  "bratdog", "snake", "meatieroids", "asteroids", "chicken-coop", "frogger",
];
const V1_RENAMES = [
  ["tong", "pong"], ["food-pyramid", "breakout"], ["toast-busters", "invaders"],
  ["bratdog", "snake"], ["meatieroids", "asteroids"], ["chicken-coop", "frogger"],
];
export const GAME_PROGRESS_V1_KEYS = Object.freeze(V1_SLUGS.flatMap((slug) => [
  `beinsiculous.games.${slug}.achievements`,
  `beinsiculous.games.${slug}.scores`,
]));
const V1_KEY_SET = new Set(GAME_PROGRESS_V1_KEYS);

function exactKeys(value, keys) {
  if (!isPlainObject(value)) return false;
  const actual = Object.keys(value).sort();
  return actual.length === keys.length && actual.every((key, index) => key === [...keys].sort()[index]);
}

function parseJsonWithNumberSources(text) {
  return JSON.parse(text, (_key, value, context) => {
    if (typeof value === "number") {
      const source = context?.source;
      if (typeof source !== "string") throw new Error("This browser cannot validate backup numbers exactly.");
      if (!/^(0|[1-9][0-9]*)$/.test(source) || !Number.isSafeInteger(value)) {
        throw new Error(`Backup number ${source} is not a nonnegative safe integer.`);
      }
    }
    return value;
  });
}

export function jsonNumberSourceAccessAvailable() {
  try {
    parseJsonWithNumberSources("0");
    return true;
  } catch {
    return false;
  }
}

function validAchievementDocument(document) {
  if (!exactKeys(document, ["unlocks"]) || !isPlainObject(document.unlocks)) return false;
  return Object.entries(document.unlocks).every(([id, record]) =>
    isWellFormedUnicode(id)
    && exactKeys(record, ["unlocked_at"])
    && Number.isSafeInteger(record.unlocked_at) && record.unlocked_at >= 0
  );
}

function validScoreDocument(document) {
  if (!exactKeys(document, ["modes"]) || !isPlainObject(document.modes)) return false;
  return Object.entries(document.modes).every(([mode, entries]) =>
    isWellFormedUnicode(mode) && Array.isArray(entries) && entries.every((entry) =>
      exactKeys(entry, ["score", "at"])
      && Number.isSafeInteger(entry.score) && entry.score >= 0
      && Number.isSafeInteger(entry.at) && entry.at >= 0
    )
  );
}

function validDocumentForKey(key, document) {
  if (key.endsWith(".achievements")) return validAchievementDocument(document);
  if (key.endsWith(".scores")) return validScoreDocument(document);
  return false;
}

function emptyDocumentForKey(key) {
  return key.endsWith(".achievements") ? { unlocks: {} } : { modes: {} };
}

function skippedLabel(key, detail) {
  return detail ? `${key}: ${detail}` : key;
}

function filterAchievementExport(key, document, saves, skipped) {
  if (!exactKeys(document, ["unlocks"]) || !isPlainObject(document.unlocks)) {
    skipped.push(key);
    return;
  }
  const unlocks = [];
  for (const [id, record] of Object.entries(document.unlocks)) {
    if (isWellFormedUnicode(id) && exactKeys(record, ["unlocked_at"])
        && Number.isSafeInteger(record.unlocked_at) && record.unlocked_at >= 0) {
      unlocks.push([id, { unlocked_at: record.unlocked_at }]);
    } else {
      skipped.push(skippedLabel(key, id));
    }
  }
  if (unlocks.length || Object.keys(document.unlocks).length === 0) {
    saves[key] = { unlocks: Object.fromEntries(unlocks) };
  }
}

function filterScoreExport(key, document, saves, skipped) {
  if (!exactKeys(document, ["modes"]) || !isPlainObject(document.modes)) {
    skipped.push(key);
    return;
  }
  const modes = [];
  for (const [mode, entries] of Object.entries(document.modes)) {
    if (!isWellFormedUnicode(mode) || !Array.isArray(entries)) {
      skipped.push(skippedLabel(key, mode));
      continue;
    }
    const readable = [];
    for (const [index, entry] of entries.entries()) {
      if (exactKeys(entry, ["score", "at"])
          && Number.isSafeInteger(entry.score) && entry.score >= 0
          && Number.isSafeInteger(entry.at) && entry.at >= 0) readable.push(entry);
      else skipped.push(skippedLabel(key, `${mode}[${index}]`));
    }
    const merged = mergeScoreDocuments({ modes: Object.fromEntries([[mode, readable]]) }).modes[mode];
    const kept = new Set(merged.map((entry) => `${entry.score}:${entry.at}`));
    for (const entry of readable) {
      const identity = `${entry.score}:${entry.at}`;
      if (!kept.has(identity)) skipped.push(skippedLabel(key, `${mode}: ${entry.score}`));
    }
    if (merged.length || entries.length === 0) modes.push([mode, merged]);
  }
  if (modes.length || Object.keys(document.modes).length === 0) {
    saves[key] = { modes: Object.fromEntries(modes) };
  }
}

export function exportGameProgress() {
  const saves = {};
  const skipped = [];
  for (const key of GAME_PROGRESS_V1_KEYS) {
    let raw;
    try {
      raw = localStorage.getItem(key);
    } catch {
      skipped.push(key);
      continue;
    }
    if (!raw) continue;
    try {
      const document = parseJsonWithNumberSources(raw);
      if (key.endsWith(".achievements")) filterAchievementExport(key, document, saves, skipped);
      else filterScoreExport(key, document, saves, skipped);
    } catch {
      skipped.push(key);
    }
  }
  if (!Object.keys(saves).length) return { text: null, skipped, reason: "empty" };
  const text = `${JSON.stringify({
    format: GAME_PROGRESS_FORMAT,
    version: GAME_PROGRESS_VERSION,
    saves,
  }, null, 2)}\n`;
  if (new TextEncoder().encode(text).byteLength > GAME_PROGRESS_BYTE_LIMIT) {
    return { text: null, skipped, reason: "too-large" };
  }
  return { text, skipped, reason: null };
}

export function parseGameProgressBackup(text) {
  if (new TextEncoder().encode(text).byteLength > GAME_PROGRESS_BYTE_LIMIT) {
    throw new Error("Game-progress backups are limited to 1 MiB.");
  }
  const envelope = parseJsonWithNumberSources(text);
  if (!exactKeys(envelope, ["format", "version", "saves"])
      || envelope.format !== GAME_PROGRESS_FORMAT
      || envelope.version !== GAME_PROGRESS_VERSION
      || !isPlainObject(envelope.saves)) {
    throw new Error("Not a supported Be Insiculous game-progress backup.");
  }
  const saves = {};
  const skipped = [];
  for (const [key, document] of Object.entries(envelope.saves)) {
    if (!V1_KEY_SET.has(key)) {
      skipped.push(key);
      continue;
    }
    if (!validDocumentForKey(key, document)) throw new Error(`Invalid save document for ${key}.`);
    saves[key] = document;
  }
  return { saves, skipped };
}

function mergeDocument(key, current, imported) {
  return key.endsWith(".achievements")
    ? mergeAchievementDocuments(current, imported)
    : mergeScoreDocuments(current, imported);
}

function rollbackWrites(applied) {
  let complete = true;
  for (const { key, original } of [...applied].reverse()) {
    try {
      if (original === null) localStorage.removeItem(key);
      else localStorage.setItem(key, original);
    } catch {
      complete = false;
    }
  }
  return complete;
}

export async function restoreGameProgress(text) {
  let parsed;
  try {
    parsed = parseGameProgressBackup(text);
  } catch (error) {
    return { status: "invalid", message: error.message, written: [], skipped: [] };
  }
  const locked = await withExclusiveGameProgressMutation(() => {
    const staged = [];
    const resolvedDocuments = new Map();
    const skipped = [...parsed.skipped];
    for (const [key, imported] of Object.entries(parsed.saves)) {
      let original;
      try {
        original = localStorage.getItem(key);
      } catch {
        skipped.push(key);
        continue;
      }
      let current = emptyDocumentForKey(key);
      if (original !== null) {
        try {
          current = parseJsonWithNumberSources(original);
          if (!validDocumentForKey(key, current)) throw new Error("unsupported destination");
        } catch {
          skipped.push(key);
          continue;
        }
      }
      const merged = mergeDocument(key, current, imported);
      resolvedDocuments.set(key, merged);
      staged.push({ key, original, value: JSON.stringify(merged) });
    }
    for (const [slug, formerSlug] of V1_RENAMES) {
      const keys = [`beinsiculous.games.${slug}.achievements`, `beinsiculous.games.${formerSlug}.achievements`];
      if (!keys.some((key) => resolvedDocuments.has(key))) continue;
      for (const key of keys) {
        if (resolvedDocuments.has(key)) continue;
        try {
          const raw = localStorage.getItem(key);
          if (!raw) continue;
          const document = parseJsonWithNumberSources(raw);
          if (validAchievementDocument(document)) resolvedDocuments.set(key, document);
        } catch {
          // An unaffected unreadable key remains untouched and is already reported when affected.
        }
      }
      const [current, former] = keys.map((key) => resolvedDocuments.get(key));
      const conflict = current && former && Object.keys(current.unlocks).some((id) => {
        if (!former.unlocks[id]) return false;
        return Boolean(displayableDate(current.unlocks[id].unlocked_at))
          !== Boolean(displayableDate(former.unlocks[id].unlocked_at));
      });
      if (conflict) {
        for (let index = staged.length - 1; index >= 0; index -= 1) {
          if (keys.includes(staged[index].key)) staged.splice(index, 1);
        }
        skipped.push(`${slug}/${formerSlug}: dated/undated current-former conflict`);
      }
    }
    const applied = [];
    try {
      for (const write of staged) {
        localStorage.setItem(write.key, write.value);
        applied.push(write);
      }
    } catch (error) {
      const rolledBack = rollbackWrites(applied);
      return {
        status: rolledBack ? "failed" : "partial",
        message: error.message,
        written: rolledBack ? [] : applied.map(({ key }) => key),
        skipped,
      };
    }
    return { status: "restored", written: applied.map(({ key }) => key), skipped };
  });
  return locked.status === "ok" ? locked.value : { ...locked, written: [], skipped: parsed.skipped };
}

export function currentRegistryCoveredByExportVersion() {
  return allGameStorageKeys().every((key) => V1_KEY_SET.has(key));
}
