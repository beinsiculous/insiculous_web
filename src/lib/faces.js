// The site's planner face (docs/app.md): FortKnight, under /fortknight/. A Champion uploads the fort's slab
// there, the browser chisels it into stones and makes keeps from them, and a keep saved to a profile is
// displayed as a fortnight. It shares the profile (/profile/) and the on-device settings with the studio site. The face carries its own `theme` (the skin in
// public/app/shared/themes.css). The studio pages of beinsiculous.com — including /profile/ — use their own
// layout entirely (src/layouts/BaseLayout.astro).
import { withBase } from "./paths.js";
import { SLAB_TABS, STONES } from "./slab/contract.js";

export const FACES = {
  fortknight: { id: "fortknight", label: "FortKnight", logo: "🏰🛡️", favicon: "🗡️", theme: "fort-knight", home: "fortknight/", blurb: "a fort’s fortnight: upload a slab, make keeps, and see the fourteen days" },
};
export const FACE_IDS = Object.keys(FACES);
/** The stone the Overview draws: Fort Knight, the agenda itself. Its tabs sit under the fortnight
 *  there, so it has no page of its own. */
export const OVERVIEW_STONE = "fort-knight";
/** The stones that have a page of their own: every one but the Overview's. */
export function stonesWithAPage() {
  return STONES.filter((stone) => stone.key !== OVERVIEW_STONE);
}
/** Where a stone is drawn inside the face: its key without the hyphen, so `fix-knit` is `fixknit/`.
 *  The Overview's stone is drawn on the Overview, the face's own address. */
export function stonePath(stoneKey) {
  return stoneKey === OVERVIEW_STONE ? "" : `${stoneKey.replace("-", "")}/`;
}
/** Where a stone's options page is inside the face: the stone's own address with `options/` after
 *  it, so the Overview's stone has `options/`. The one place that says it: the pages are built from
 *  it and every Options button links through it. */
export function stoneOptionsPath(stoneKey) {
  return `${stonePath(stoneKey)}options/`;
}
/** The options menu of the tabs a fort keeps off the screen with an exclamation point, whichever
 *  stones they are cut into: such a tab is on no stone's page, so it is changed here and not on its
 *  stone's options page. It is no stone, and has no page but this one. */
export const HIDDEN_OPTIONS = Object.freeze({ key: "hidden", name: "Hidden", path: "hidden/options/" });
/** The categories a stone's tabs are, as a person writes them and joined as a sentence would:
 *  `Cleaning`, or `Shopping, Events and Tasks`. */
function categoriesOf(stone) {
  const categories = stone.tabs.map((tab) => SLAB_TABS.find((entry) => entry.tab === tab).category);
  return categories.length === 1 ? categories[0] : `${categories.slice(0, -1).join(", ")} and ${categories.at(-1)}`;
}
/** Every options menu, as `{ key, name, label, tabs, path }`, in the order the stones are listed, with
 *  Hidden last, which is no stone and so has no tabs of its own. `label` is what a link to the menu says: the categories it changes, since that is what a
 *  person comes to change, and not the stone's name. */
export function optionsMenus() {
  const stones = [STONES.find((stone) => stone.key === OVERVIEW_STONE), ...stonesWithAPage()];
  return [
    ...stones.map((stone) => ({ key: stone.key, name: stone.name, label: categoriesOf(stone), tabs: stone.tabs, path: stoneOptionsPath(stone.key) })),
    { ...HIDDEN_OPTIONS, label: HIDDEN_OPTIONS.name, tabs: [] },
  ];
}
/** The face’s menu: the Keep page, the eight stones, Achievements. The bar shows the stones
 *  behind one Stones dropdown. Fort Knight leads them and opens the Overview, which draws that stone,
 *  so the Overview has two links: this one and the brand at the left of the bar. Every other stone's
 *  entry says its category, as `Operations`, and opens the stone's page, whose address and heading
 *  keep the stone's name.
 *
 *  Every entry has a page, and postbuild check 7 fails the build if one does not. */
export function faceNav() {
  return [
    { path: "keep/", label: "Keep" },
    // The Fort Knight stone leads the stones, and its entry opens the Overview, which draws it.
    ...[STONES.find((stone) => stone.key === OVERVIEW_STONE), ...stonesWithAPage()].map((stone) => ({ path: stonePath(stone.key), label: stone.key === OVERVIEW_STONE ? stone.name : categoriesOf(stone), stone: stone.key })),
    { path: "achievements/", label: "Achievements" },
  ];
}
/** URL of a page inside a face (path without a leading slash, with a trailing slash for pages). */
export function facePath(faceId, path = "") {
  return withBase(`${FACES[faceId].home}${path}`);
}
/** The shared Profile page. It belongs to the studio, not to the face, so it is a BaseLayout page like the rest
 *  of beinsiculous.com; the face only links to it. */
export const PROFILE_PATH = "profile/";
/** The studio site (beinsiculous.com itself) that the face sits inside: its label and its logo (an emoji, like
 *  the face's), worn by the face-switcher's way back out. */
export const STUDIO = { label: "Be Insiculous", logo: "💧" };
/** URL of the studio home. */
export function studioPath() {
  return withBase("");
}
