// The copy of the site's players that a game reads as it starts: insiculous_2d's
// crates/engine_core/src/players/site.rs, with fixtures/player-identity-v1/player.json as the shape.
// The site writes it and the engine only reads it. It is rebuilt from the settings, never edited, so a
// missing or stale one repairs itself.
import { playerOf } from "./player-code.js";

/** Outside the `beinsiculous.games.` prefix, where fenceGameSaves drops writes. */
export const PLAYER_MIRROR_KEY = "beinsiculous.player";

/** The document for these settings. The active profile is in it even before it is saved, so a game has
 *  a name to save its first choices to. */
export function playerMirror(settings) {
  const profiles = settings.weightsProfiles ?? {};
  const ids = Object.keys(profiles);
  if (!ids.includes(settings.activeWeightsId)) ids.push(settings.activeWeightsId);
  return {
    version: 1,
    active: settings.activeWeightsId,
    profiles: ids.map((id) => ({ id, ...playerOf(profiles[id]) })),
  };
}

/** Never throws: the settings are the record, and a profile that was saved stays saved. */
export function writePlayerMirror(settings) {
  try {
    localStorage.setItem(PLAYER_MIRROR_KEY, JSON.stringify(playerMirror(settings)));
  } catch (error) {
    console.warn("the games' copy of the players was not written", error);
  }
}
