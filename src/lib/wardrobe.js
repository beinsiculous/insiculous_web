// What a game's players can wear, from the wardrobe.json its bundle carries. The engine writes that
// file from the list the game itself dresses players from (insiculous_2d/docs/WEB_SAVES.md, "The
// wardrobe"), so nothing about a game's looks is written down on this site.
import { GEAR_SLOTS, parseLook } from "./shared/player-code.js";

/**
 * A place is where gear is worn: a slot, or `accessory` in a game whose players wear one piece.
 * `layer` is the piece alone, to lay over `body`, the look with nothing on it. `usual` holds the layer
 * a place shows until a piece is worn there.
 * @typedef {{ id: string, label: string }} Place
 * @typedef {{ id: string, label: string, picture: string }} Item
 * @typedef {Item & { place: string, layer: string | null }} Gear
 * @typedef {Item & { body: string, usual: Record<string, string>, gear: Gear[] }} Look
 * @typedef {{ places: Place[], clashes: string[][], looks: Look[] }} Wardrobe
 */

const WARDROBE_VERSION = 1;
const PICTURE_PATH = /^wardrobe\/[A-Za-z0-9_.-]+\.png$/;
const ONLY_PLACE = [{ id: "accessory", label: "Gear" }];

const isPicture = (picture) => typeof picture === "string" && PICTURE_PATH.test(picture);
const isLabel = (label) => typeof label === "string" && label.trim() !== "";

function parseItem(item, slug) {
  const isRead = isLabel(item?.label) && isPicture(item.picture) && parseLook({ base: item.id }) !== null;
  if (!isRead) throw new Error(`The wardrobe of ${slug} has an entry without a valid id, label and picture`);
  return { id: item.id, label: item.label, picture: item.picture };
}

function parseGear(item, places, slug) {
  const place = item?.slot ?? "accessory";
  const layer = item?.layer ?? null;
  // Pieces worn together can only be drawn from layers.
  if (!places.some(({ id }) => id === place) || (place === "accessory" ? layer !== null : !isPicture(layer))) {
    throw new Error(`The wardrobe of ${slug} has gear without a place to wear it, or without its layer`);
  }
  return { ...parseItem(item, slug), place, layer };
}

function parseUsual(usual, places, slug) {
  const isRead = Array.isArray(usual)
    && usual.every((item) => GEAR_SLOTS.includes(item?.slot) && places.some(({ id }) => id === item.slot) && isPicture(item.layer))
    && new Set(usual.map((item) => item.slot)).size === usual.length;
  if (!isRead) throw new Error(`The wardrobe of ${slug} has a usual piece without a place of its own and a layer`);
  return Object.fromEntries(usual.map((item) => [item.slot, item.layer]));
}

function refuseRepeats(items, slug) {
  if (new Set(items.map((item) => item.id)).size !== items.length) throw new Error(`The wardrobe of ${slug} lists an id twice`);
}

/** The places in menu order, and the looks, each with its gear. Throws an error naming the game on
 *  anything else: the engine wrote the file, so a bad one fails the build.
 *  @returns {Wardrobe} */
export function parseWardrobe(text, slug) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`The wardrobe of ${slug} is not valid JSON: ${error.message}`);
  }
  if (parsed?.version !== WARDROBE_VERSION) throw new Error(`The wardrobe of ${slug} is not version ${WARDROBE_VERSION}`);
  if (!Array.isArray(parsed.looks) || parsed.looks.length === 0) throw new Error(`The wardrobe of ${slug} lists no looks`);
  const slots = parsed.slots ?? [];
  if (!Array.isArray(slots) || !slots.every((slot) => GEAR_SLOTS.includes(slot?.id) && isLabel(slot.label))) {
    throw new Error(`The wardrobe of ${slug} has a slot this site does not know`);
  }
  refuseRepeats(slots, slug);
  const places = slots.length === 0 ? ONLY_PLACE : slots.map(({ id, label }) => ({ id, label }));
  const clashes = parsed.clashes ?? [];
  if (!Array.isArray(clashes) || !clashes.every((pair) => Array.isArray(pair) && pair.length === 2)) {
    throw new Error(`The wardrobe of ${slug} has a clash that is not a pair`);
  }
  const looks = parsed.looks.map((look) => {
    if (!Array.isArray(look?.gear)) throw new Error(`The wardrobe of ${slug} has a look without a gear list`);
    const gear = look.gear.map((item) => parseGear(item, places, slug));
    refuseRepeats(gear, slug);
    const item = parseItem(look, slug);
    const body = look.body ?? item.picture;
    if (!isPicture(body)) throw new Error(`The wardrobe of ${slug} has a look without a valid body`);
    return { ...item, body, usual: parseUsual(look.usual ?? [], places, slug), gear };
  });
  refuseRepeats(looks, slug);
  return { places, clashes, looks };
}

/** Whether two pieces of gear can be worn together. */
export function goTogether(wardrobe, one, other) {
  return !wardrobe.clashes.some((pair) => pair.includes(one) && pair.includes(other));
}

/** The gear `look` has on, from the piece next to the character outward. */
function gearWorn(wardrobe, look) {
  const offered = wardrobe.looks.find(({ id }) => id === look.base)?.gear ?? [];
  return ["accessory", ...GEAR_SLOTS].flatMap((place) => offered.filter((item) => item.place === place && item.id === look[place]));
}

/** The pictures to lay over each other, first at the bottom, and what they show in words. */
export function pictureOf(wardrobe, look) {
  const base = wardrobe.looks.find(({ id }) => id === look.base);
  const gear = gearWorn(wardrobe, look);
  const shown = GEAR_SLOTS.map((place) => gear.find((item) => item.place === place)?.layer ?? base.usual[place]).filter(Boolean);
  const layers = gear.every((item) => item.layer !== null) ? [base.body, ...shown] : [gear[0].picture];
  return {
    pictures: gear.length === 0 ? [base.picture] : layers,
    label: gear.length === 0 ? base.label : `${base.label} with ${gear.map((item) => item.label).join(" and ")}`,
  };
}

/** What a player saved as `saved` wears in this game. As in the engine, a piece saved as the only
 *  accessory goes to the slot the game now has for it, and a look the game no longer has all of is
 *  replaced whole by the first look without gear, and stays saved. */
export function wornLook(wardrobe, saved) {
  const worn = { base: saved?.base, accessory: saved?.accessory ?? null };
  for (const slot of GEAR_SLOTS) if (saved?.[slot]) worn[slot] = saved[slot];
  const base = wardrobe.looks.find((candidate) => candidate.id === worn.base);
  const slot = base?.gear.find((item) => item.id === worn.accessory)?.place ?? "accessory";
  if (slot !== "accessory") {
    worn[slot] ??= worn.accessory;
    worn.accessory = null;
  }
  const pieces = ["accessory", ...GEAR_SLOTS].map((place) => worn[place]).filter(Boolean);
  const isOffered = base !== undefined && gearWorn(wardrobe, worn).length === pieces.length
    && pieces.every((one) => pieces.every((other) => one === other || goTogether(wardrobe, one, other)));
  return isOffered ? { ...worn, isOffered } : { base: wardrobe.looks[0].id, accessory: null, isOffered };
}
