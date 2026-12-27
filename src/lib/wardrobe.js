// What a game's players can wear, from the wardrobe.json its bundle carries. The engine writes that
// file from the list the game itself dresses players from (insiculous_2d/docs/WEB_SAVES.md, "The
// wardrobe"), so nothing about a game's looks is written down on this site.
import { parseLook } from "./shared/player-code.js";

/**
 * @typedef {{ id: string, label: string, picture: string }} Item
 * @typedef {Item & { gear: Item[] }} Look
 */

const WARDROBE_VERSION = 1;
const PICTURE_PATH = /^wardrobe\/[A-Za-z0-9_.-]+\.png$/;

function parseItem(item, slug, accessory) {
  const isRead = typeof item?.label === "string" && item.label.trim() !== ""
    && typeof item.picture === "string" && PICTURE_PATH.test(item.picture)
    && parseLook(accessory ? { base: item.id, accessory: item.id } : { base: item.id }) !== null;
  if (!isRead) throw new Error(`The wardrobe of ${slug} has an entry without a valid id, label and picture`);
  return { id: item.id, label: item.label, picture: item.picture };
}

function refuseRepeats(items, slug) {
  if (new Set(items.map((item) => item.id)).size !== items.length) throw new Error(`The wardrobe of ${slug} lists an id twice`);
}

/** The looks in menu order, each `{ id, label, picture, gear: [{ id, label, picture }] }`. Throws an
 *  error naming the game on anything else: the engine wrote the file, so a bad one fails the build. */
export function parseWardrobe(text, slug) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`The wardrobe of ${slug} is not valid JSON: ${error.message}`);
  }
  if (parsed?.version !== WARDROBE_VERSION) throw new Error(`The wardrobe of ${slug} is not version ${WARDROBE_VERSION}`);
  if (!Array.isArray(parsed.looks) || parsed.looks.length === 0) throw new Error(`The wardrobe of ${slug} lists no looks`);
  const looks = parsed.looks.map((look) => {
    if (!Array.isArray(look?.gear)) throw new Error(`The wardrobe of ${slug} has a look without a gear list`);
    const gear = look.gear.map((item) => parseItem(item, slug, true));
    refuseRepeats(gear, slug);
    return { ...parseItem(look, slug, false), gear };
  });
  refuseRepeats(looks, slug);
  return looks;
}

/** What a player saved as `saved` wears in a game with these looks. As in the engine, a pair the game
 *  no longer has is replaced whole by the first look without gear, and stays saved. */
export function wornLook(looks, saved) {
  const accessory = saved?.accessory ?? null;
  const look = looks.find((candidate) => candidate.id === saved?.base);
  const isOffered = look !== undefined && (accessory === null || look.gear.some((item) => item.id === accessory));
  return isOffered ? { base: look.id, accessory, isOffered } : { base: looks[0].id, accessory: null, isOffered };
}
