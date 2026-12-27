// Node-only: reads the games' wardrobes at build time. Apart from wardrobe.js, which a browser loads.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PUBLIC_DIRECTORY } from "./games-catalog-files.js";
import { parseWardrobe } from "./wardrobe.js";

/** Each playable game whose bundle has a wardrobe, in play order, with each picture as a site path. A
 *  bundle from before wardrobes has none, and its game is left out.
 *  @param {Array<any>} games - from getCollection("games")
 *  @param {string} [publicDirectory]
 *  @returns {Array<{ slug: string, title: string, looks: import("./wardrobe.js").Look[] }>} */
export function readGameWardrobes(games, publicDirectory = PUBLIC_DIRECTORY) {
  return games
    .filter((game) => Boolean(game.data.wasm))
    .sort((first, second) => first.data.order - second.data.order)
    .flatMap((game) => {
      const bundlePath = path.posix.dirname(game.data.wasm);
      const file = path.join(publicDirectory, bundlePath, "wardrobe.json");
      if (!existsSync(file)) return [];
      const onSite = (item) => {
        const picture = `${bundlePath}/${item.picture}`;
        if (!existsSync(path.join(publicDirectory, picture))) throw new Error(`The wardrobe of ${game.id} names a picture that is missing: ${picture}`);
        return { ...item, picture };
      };
      const looks = parseWardrobe(readFileSync(file, "utf8"), game.id)
        .map((look) => ({ ...onSite(look), gear: look.gear.map(onSite) }));
      return [{ slug: game.id, title: game.data.title, looks }];
    });
}
