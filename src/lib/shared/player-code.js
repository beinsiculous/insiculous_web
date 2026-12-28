// What a player goes by in every game: a code of one to three characters, a color and a look.
//
// DRY twin of insiculous_2d/crates/engine_core/src/players/identity.rs (the code rule and the color
// ids) and of valid_key in players/model.rs (a look's ids). Change one, change the other. Both read
// fixtures/player-identity-v1/codes.json.

export const CODE_LIMIT = 3;

/** What the games' arcade fonts can draw, without the space a name may hold. */
const CODE_CHARACTERS = new Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-'ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÕÖØÙÚÛÜÝßàáâãäåæçèéêëìíîïñòóôõöøùúûüýÿ");

export const PLAYER_COLORS = Object.freeze([
  { id: "green", name: "Green", hex: "#3DFA7E" },
  { id: "gold", name: "Gold", hex: "#F5C451" },
  { id: "sky", name: "Sky", hex: "#64D2FF" },
  { id: "pink", name: "Pink", hex: "#FF7AA2" },
  { id: "violet", name: "Violet", hex: "#C49BFF" },
  { id: "orange", name: "Orange", hex: "#FF9E64" },
  { id: "mint", name: "Mint", hex: "#80ED99" },
  { id: "lemon", name: "Lemon", hex: "#FFE066" },
]);

const LOOK_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The code as it is stored and drawn, or null. Uppercase comes first: "ß" becomes two letters. */
export function parsePlayerCode(typed) {
  if (typeof typed !== "string") return null;
  const characters = [...typed.trim().toUpperCase()];
  const isShort = characters.length >= 1 && characters.length <= CODE_LIMIT;
  return isShort && characters.every((character) => CODE_CHARACTERS.has(character)) ? characters.join("") : null;
}

export function isPlayerColor(id) {
  return PLAYER_COLORS.some((color) => color.id === id);
}

/** Where on a character gear is worn, from the piece next to them outward. */
export const GEAR_SLOTS = ["body", "neck", "head"];

/** `{ base, accessory }` with a null accessory for bare, and `body`, `neck` and `head` where one is
 *  worn, or null when it is not a look. The engine's `Outfit` is the same record. */
export function parseLook(look) {
  const isId = (id) => typeof id === "string" && LOOK_ID.test(id);
  const parsed = { base: look?.base, accessory: look?.accessory ?? null };
  for (const slot of GEAR_SLOTS) if ((look?.[slot] ?? null) !== null) parsed[slot] = look[slot];
  const { base, accessory, ...pieces } = parsed;
  return isId(base) && (accessory === null || isId(accessory)) && Object.values(pieces).every(isId) ? parsed : null;
}

const GAME_SLUG = /^[a-z0-9-]{1,64}$/;

/** The game whose look a stored profile shows as its picture, or null. It is the profile's own and
 *  not its player's: no game reads it, so it stays out of playerOf and the copy the games read. */
export function profilePictureOf(profile) {
  return typeof profile?.picture === "string" && GAME_SLUG.test(profile.picture) ? profile.picture : null;
}

/** A code to start from: the name's initials, else its first letter and a number. `taken` are codes. */
export function suggestPlayerCode(name, taken = []) {
  const words = String(name).split(/[\s-]+/).filter(Boolean);
  const first = words[0]?.[0] ?? "P";
  const candidates = [words.slice(0, CODE_LIMIT).map((word) => word[0]).join("")];
  for (const letter of [first, "P"]) {
    for (let number = 2; number <= 99; number += 1) candidates.push(`${letter}${number}`);
  }
  return candidates.map(parsePlayerCode).find((code) => code !== null && !taken.includes(code)) ?? "P";
}

/** What a stored profile holds of its player. A value this site cannot read is left out alone. */
export function playerOf(profile) {
  const stored = profile?.player ?? {};
  const player = { looks: {} };
  const code = parsePlayerCode(stored.code);
  if (code !== null) player.code = code;
  if (isPlayerColor(stored.color)) player.color = stored.color;
  for (const [slug, look] of Object.entries(stored.looks ?? {})) {
    const parsed = parseLook(look);
    if (parsed !== null) player.looks[slug] = parsed;
  }
  return player;
}
