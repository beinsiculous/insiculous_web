// Shared registry and storage-key rules for the games' browser save documents.
export const GAMES = [
  { slug: "tong", formerSlug: "pong", title: "Tong" },
  { slug: "food-pyramid", formerSlug: "breakout", title: "The Food Pyramid" },
  { slug: "toast-busters", formerSlug: "invaders", title: "Toast Busters" },
  { slug: "bratdog", formerSlug: "snake", title: "Bratdog" },
  { slug: "meatieroids", formerSlug: "asteroids", title: "Meatieroids" },
  { slug: "chicken-coop", formerSlug: "frogger", title: "Chicken Coop" },
];

export const GAME_SAVE_KINDS = Object.freeze(["achievements", "scores"]);
export const MAX_UNIX_SECONDS = 253_402_300_800;

export function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function gameStorageKey(slug, kind) {
  return `beinsiculous.games.${slug}.${kind}`;
}

export function gameStorageSlugs(slug) {
  const game = GAMES.find((candidate) => candidate.slug === slug);
  return game?.formerSlug ? [slug, game.formerSlug] : [slug];
}

export function gameStorageKeys(slug, kind) {
  return gameStorageSlugs(slug).map((candidate) => gameStorageKey(candidate, kind));
}

export function allGameStorageKeys() {
  return GAMES.flatMap(({ slug }) => GAME_SAVE_KINDS.flatMap((kind) => gameStorageKeys(slug, kind)));
}

export function isWellFormedUnicode(text) {
  if (typeof text.isWellFormed === "function") return text.isWellFormed();
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

export function displayableDate(seconds) {
  return Number.isInteger(seconds) && seconds > 0 && seconds <= MAX_UNIX_SECONDS
    ? new Date(seconds * 1000)
    : null;
}

export function prettifyIdentifier(identifier) {
  return identifier
    .split(/[_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
