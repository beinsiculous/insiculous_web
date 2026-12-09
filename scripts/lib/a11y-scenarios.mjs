// Shared accessibility scenarios, seed fixtures and populated-state initialization
// used by the axe accessibility gate (a11y-check.mjs), the announce gate (announce-check.mjs),
// and the layout screenshot pass (screenshot-pages.mjs).
//
// Centralising these definitions ensures that all accessibility and layout gates audit the
// identical populated states and opened disclosure scenarios.

import { readFileSync } from "node:fs";

export const WIDE_FACE_VIEWPORT = { width: 1920, height: 900 };

export const SEEDED_PROFILE = {
  schemaVersion: 3,
  theme: "fort-knight",
  epochOverride: null,
  timezone: null,
  activeSeasonId: null,
  weightsProfiles: {
    "lucky-garden-poet": { id: "lucky-garden-poet", questionnaire: { answers: {} } },
  },
  activeWeightsId: "lucky-garden-poet",
  hidden: [],
  overrides: {},
  added: [],
  dayNotes: {},
};

// One invented site unlock is enough for the profile-name dialog prompt:
// shouldPromptForProfile (src/lib/achievements.js) gates on any achievement, no saved profile, flag unset.
export const SEEDED_SITE_ACHIEVEMENTS = JSON.stringify({
  unlocks: { player: { unlocked_at: 1756425600 } },
});

export const sampleKeepSeed = readFileSync(
  new URL("../../tests/fixtures/keep.sample.json", import.meta.url),
  "utf8"
);

export const otherHouseholdSeed = readFileSync(
  new URL("../../tests/fixtures/keep.other-household.json", import.meta.url),
  "utf8"
);

// A keep whose season focuses on every category, built from the sample so nothing else about it changes.
// The seven come from data/categories.json — the shipped default and the list's one authored home — so
// this module does not carry a separate copy of the closed set.
const categories = JSON.parse(
  readFileSync(new URL("../../data/categories.json", import.meta.url), "utf8")
);
const everyStoneFocus = categories.order.map((key) => ({
  key,
  label: categories.categories[key].label,
}));
export const sampleKeep = JSON.parse(sampleKeepSeed);
export const everyStoneKeepSeed = JSON.stringify({
  ...sampleKeep,
  season: { ...sampleKeep.season, focus: everyStoneFocus },
});

// The /profile/ achievements board renders its unlocked rows and delete button, and /games/ its
// board and a tile's progress line, only when a game has recorded unlocks — seed invented saves so
// audits test the populated state, not just the empty one (the value is the engine's save-file
// shape, games-achievements.js).
export const tongAchievements = JSON.stringify({
  unlocks: {
    win_normal: { unlocked_at: 1756252800 },
    beat_cpu_easy: { unlocked_at: 1756339200 },
    marathon_win: { unlocked_at: 1756512000 },
    chaos_survivor: { unlocked_at: 1756598400 },
    perfect_round: { unlocked_at: 1756684800 },
    comebacks: { unlocked_at: 1756771200 },
    untouchable: { unlocked_at: 1756857600 },
    hat_trick: { unlocked_at: 1756944000 },
  },
});

// One more unlock under the key Tong's old bundles wrote, `beinsiculous.games.pong.achievements`,
// so the browser gates render the union of the two keys the boards show (games-achievements.js):
// the Tong heading counts nine, and a page that read one key alone would count eight.
export const formerKeyAchievements = JSON.stringify({
  unlocks: {
    beat_cpu_medium: { unlocked_at: 1756166400 },
  },
});

export const foodPyramidScores = JSON.stringify({
  modes: {
    classic: [{ score: 1200, at: 1756252800 }],
    averylongunknownmodenamethatmustwrapwithoutanyseparatorsatall: [{ score: 900, at: 1756339200 }],
  },
});

export const formerKeyScores = JSON.stringify({
  modes: {
    classic: [{ score: 1400, at: 1756166400 }],
  },
});

// The /fortknight/achievements/ page and the /profile/ panel group every achievement by type, and
// the site's own two types (insiculous and fortknight, registry in src/lib/achievements.js) render
// populated only when their one store has unlocks — seed the two initial achievements invented,
// in the same save-file shape the games write (games-achievements.js). The ids past those two are
// invented and deliberately not in the registry: unknown ids still render, prettified, in the
// insiculous group (loadSiteAchievements), so the gates see that fallback too.
export const siteAchievements = JSON.stringify({
  unlocks: {
    player: { unlocked_at: 1756425600 },
    "moved-in": { unlocked_at: 1757030400 },
    night_owl: { unlocked_at: 1757116800 },
    early_bird: { unlocked_at: 1757203200 },
    completionist: { unlocked_at: 1757289600 },
    explorer: { unlocked_at: 1757376000 },
    tinkerer: { unlocked_at: 1757462400 },
    regular: { unlocked_at: 1757548800 },
    champion_run: { unlocked_at: 1757635200 },
    pixel_pusher: { unlocked_at: 1757721600 },
    speedrun_spirit: { unlocked_at: 1757808000 },
    hidden_gem: { unlocked_at: 1757894400 },
  },
});

// Plant the five standard localStorage stores before navigation so pages see returning user state.
export async function addPopulatedStateInitScript(target) {
  await target.addInitScript(
    ([settings, seed, gameUnlocks, formerKeyUnlocks, siteUnlocks, gameScores, formerGameScores]) => {
      localStorage.setItem("fortknight.user-settings", settings);
      localStorage.setItem("beinsiculous.keep", seed);
      localStorage.setItem("beinsiculous.games.tong.achievements", gameUnlocks);
      localStorage.setItem("beinsiculous.games.pong.achievements", formerKeyUnlocks);
      localStorage.setItem("beinsiculous.games.food-pyramid.scores", gameScores);
      localStorage.setItem("beinsiculous.games.breakout.scores", formerGameScores);
      localStorage.setItem("beinsiculous.achievements", siteUnlocks);
    },
    [JSON.stringify({ schemaVersion: 2 }), sampleKeepSeed, tongAchievements, formerKeyAchievements, siteAchievements, foodPyramidScores, formerKeyScores]
  );
}

// Keep-fed routes re-audited under the second household's keep fixture.
export const SEED_FED_ROUTES = new Set([
  "/fortknight/",
  "/fortknight/keep/",
  "/fortknight/folkknowledge/",
  "/fortknight/forkknife/",
]);

/** What the page sweep cannot see, opened and then audited: one entry per element and state.
 *  { route, seed (localStorage records), label, viewport (optional; the default is desktop), open (runs
 *  in the page: returns true once the element is open, or a string saying what it found instead — the
 *  string fails the gate and skips the audit), waitFor (the selector that proves it opened) }.
 *
 *  The profile-name dialog (src/lib/profile-name-dialog.js) is built in JavaScript and exists only once
 *  something opens it, so neither the page sweep nor postbuild-check (static HTML) can see it. Its CSS
 *  is written twice — global.css for the studio pages, faces.css for the face — so it is opened on one
 *  page of each. The two entries want opposite states: /profile/'s
 *  Duplicate control is hidden until a profile is saved, while /fortknight/achievements/ opens the
 *  first-achievement prompt at boot only when achievements exist and no profile is saved.
 *
 *  The face nav's Peripheral strip (src/components/FaceNav.astro) is a closed <details>, and axe prunes
 *  a closed details' contents, so its links are audited only here, open — in every state the bar can
 *  take: the sample keep's four focus pills with three stones behind Peripheral, no keep with all
 *  seven behind it, the same four-and-three inside the ☰ on a phone (the nested column has its own
 *  rules in faces.css), and a keep focusing on every stone, where the pill is hidden and seven are
 *  promoted. Each entry first asserts the partition it expects, so promotion — which the script does
 *  at boot and no other gate can observe — fails the build with the counts it saw. */
/** Opens the editor pages' Help: static markup, but display: none until showModal(), so the page
 *  sweep sees none of its prose. Both editor surfaces render one, and their contents differ. */
const openHelpDialog = () => {
  const button = document.getElementById("help-button");
  if (!button) return "no #help-button on the page — the a11y pass over Help did not run";
  button.click();
  return true;
};

const openA11yPanel = () => {
  const details = document.querySelector("details.a11y-controls");
  if (!(details instanceof HTMLDetailsElement)) return "details.a11y-controls not found";
  details.open = true;
  return true;
};

const openMainMenu = () => {
  const details = document.querySelector("details.menu");
  if (!(details instanceof HTMLDetailsElement)) return "details.menu not found";
  details.open = true;
  return true;
};

const openGameProgressRestore = async () => {
  const input = document.getElementById("importGameProgressInput");
  if (!(input instanceof HTMLInputElement) || input.disabled) return "game-progress import is unavailable";
  const backup = {
    format: "beinsiculous.game-progress",
    version: 1,
    saves: { "beinsiculous.games.bratdog.scores": { modes: { solo: [{ score: 42, at: 1756252800 }] } } },
  };
  const file = new File([JSON.stringify(backup)], "progress.json", { type: "application/json" });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
};

const expectStackedGameChrome = () => {
  const chrome = document.querySelector(".game-chrome");
  if (!chrome) return "no game chrome";
  return getComputedStyle(chrome).gridTemplateColumns.split(" ").length === 1
    ? true
    : "expected stacked game chrome";
};

const expectGridGameChrome = () => {
  const chrome = document.querySelector(".game-chrome");
  if (!chrome) return "no game chrome";
  return getComputedStyle(chrome).gridTemplateColumns.split(" ").length === 2
    ? true
    : "expected side-by-side game chrome";
};

export const OPENED_ELEMENT_ROUTES = [
  {
    route: "/games/food-pyramid/",
    seed: { "beinsiculous.games.food-pyramid.scores": foodPyramidScores, "beinsiculous.games.breakout.scores": formerKeyScores },
    label: "game chrome below container transition",
    shots: true,
    viewport: { width: 1217, height: 900 },
    waitFor: ".game-chrome",
    open: expectStackedGameChrome,
  },
  {
    route: "/games/food-pyramid/",
    seed: { "beinsiculous.games.food-pyramid.scores": foodPyramidScores, "beinsiculous.games.breakout.scores": formerKeyScores },
    label: "game chrome at container transition",
    shots: true,
    viewport: { width: 1218, height: 900 },
    waitFor: ".game-chrome",
    open: expectGridGameChrome,
  },
  {
    route: "/games/food-pyramid/",
    seed: { "beinsiculous.games.food-pyramid.scores": foodPyramidScores, "beinsiculous.games.breakout.scores": formerKeyScores },
    label: "game chrome below enlarged-text transition",
    shots: true,
    viewport: { width: 1321, height: 900 },
    fontScale: 1.25,
    waitFor: ".game-chrome",
    open: expectStackedGameChrome,
  },
  {
    route: "/games/food-pyramid/",
    seed: { "beinsiculous.games.food-pyramid.scores": foodPyramidScores, "beinsiculous.games.breakout.scores": formerKeyScores },
    label: "game chrome at enlarged-text transition",
    shots: true,
    viewport: { width: 1322, height: 900 },
    fontScale: 1.25,
    waitFor: ".game-chrome",
    open: expectGridGameChrome,
  },
  {
    route: "/profile/",
    seed: { "fortknight.user-settings": JSON.stringify(SEEDED_PROFILE) },
    label: "dialog",
    waitFor: "dialog.name-dialog[open]",
    open: () => {
      // The Duplicate control is hidden until a profile is saved; the seed above saves one.
      const button = document.getElementById("duplicateProfileButton");
      if (!button || button.hidden) {
        return "could not open the profile-name dialog — the a11y pass over it did not run";
      }
      button.click();
      return true;
    },
  },
  {
    route: "/profile/",
    seed: {},
    label: "game progress restored",
    shots: true,
    waitFor: "#gameProgressStatus:not(:empty)",
    open: openGameProgressRestore,
  },
  {
    route: "/profile/",
    seed: {},
    label: "game progress restored, phone",
    shots: true,
    viewport: { width: 390, height: 844 },
    waitFor: "#gameProgressStatus:not(:empty)",
    open: openGameProgressRestore,
  },
  {
    route: "/fortknight/achievements/",
    seed: { "beinsiculous.achievements": SEEDED_SITE_ACHIEVEMENTS },
    label: "dialog",
    waitFor: "dialog.name-dialog[open]",
    // The page itself opens the prompt at boot; there is nothing to click, so wait for the dialog.
    open: async () => {
      for (let attempt = 0; attempt < 50; attempt += 1) {
        if (document.querySelector("dialog.name-dialog[open]")) return true;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return "could not open the profile-name dialog — the a11y pass over it did not run";
    },
  },
  {
    route: "/fortknight/fixknitt/",
    seed: {
      "beinsiculous.keep": sampleKeepSeed,
      "fortknight.user-settings": JSON.stringify(SEEDED_PROFILE),
    },
    label: "peripheral with a saved profile at the wide fold",
    viewport: WIDE_FACE_VIEWPORT,
    shots: true,
    waitFor: "details.nav-peripheral[open]",
    open: () => {
      const promoted = Array.from(document.querySelectorAll(".nav-links > a[data-category]"));
      const inside = Array.from(document.querySelectorAll(".nav-peripheral-panel a[data-category]"));
      const promotedKeys = promoted.map((link) => link.dataset.category);
      const expectedKeys = ["meals", "cleaning", "working", "health"];
      const orderMatches =
        promotedKeys.length === 4 &&
        promotedKeys.every((key, index) => key === expectedKeys[index]);
      if (!orderMatches || inside.length !== 3) {
        return `unexpected counts: promoted ${promoted.length} [${promotedKeys.join(", ")}], inside ${inside.length}`;
      }
      const details = document.querySelector("details.nav-peripheral");
      if (!details) return "details.nav-peripheral not found";
      details.open = true;
      return true;
    },
  },
  {
    route: "/fortknight/fixknitt/",
    seed: {},
    label: "peripheral",
    viewport: WIDE_FACE_VIEWPORT,
    waitFor: "details.nav-peripheral[open]",
    open: () => {
      const promoted = Array.from(document.querySelectorAll(".nav-links > a[data-category]"));
      const inside = Array.from(document.querySelectorAll(".nav-peripheral-panel a[data-category]"));
      if (promoted.length !== 0 || inside.length !== 7) {
        return `unexpected counts: promoted ${promoted.length}, inside ${inside.length}`;
      }
      const details = document.querySelector("details.nav-peripheral");
      if (!details) return "details.nav-peripheral not found";
      details.open = true;
      return true;
    },
  },
  {
    // Inside the ☰ on a phone: the strip is a nested, indented column with rules of its own
    // (faces.css, `.menu-panel .nav-peripheral-panel`), and both disclosures must be open to see it.
    route: "/fortknight/fixknitt/",
    seed: { "beinsiculous.keep": sampleKeepSeed },
    label: "peripheral, phone",
    shots: true,
    viewport: { width: 390, height: 844 },
    waitFor: "details.nav-peripheral[open]",
    open: () => {
      const promoted = Array.from(document.querySelectorAll(".nav-links > a[data-category]"));
      const inside = Array.from(document.querySelectorAll(".nav-peripheral-panel a[data-category]"));
      if (promoted.length !== 4 || inside.length !== 3) {
        return `unexpected counts: promoted ${promoted.length}, inside ${inside.length}`;
      }
      const menu = document.querySelector("details.menu");
      const details = document.querySelector("details.nav-peripheral");
      if (!menu || !details) return "details.menu or details.nav-peripheral not found";
      menu.open = true;
      details.open = true;
      return true;
    },
  },
  {
    route: "/playground/",
    seed: {},
    label: "help dialog",
    shots: true,
    waitFor: "dialog#playground-help[open]",
    open: openHelpDialog,
  },
  {
    // The prose-heavy dialog at the width the phone pass exists for.
    route: "/playground/",
    seed: {},
    label: "help dialog, phone",
    shots: true,
    viewport: { width: 390, height: 844 },
    waitFor: "dialog#playground-help[open]",
    open: openHelpDialog,
  },
  {
    route: "/playground/tong/",
    seed: {},
    label: "help dialog",
    waitFor: "dialog#playground-help[open]",
    open: openHelpDialog,
  },
  {
    // The owner card and the moving panel appear only when another page holds the project or a
    // move is under way, which no audit browser reaches; shown here so axe and the tree see them.
    route: "/playground/",
    seed: {},
    label: "owner card and moving panel",
    waitFor: "#owner-card:not([hidden])",
    open: () => {
      const owner = document.getElementById("owner-card");
      const moving = document.getElementById("moving-panel");
      const blocked = document.getElementById("window-blocked");
      if (!owner || !moving || !blocked) return "the window cards are not on the page";
      owner.hidden = false;
      moving.hidden = false;
      blocked.hidden = false;
      return true;
    },
  },
  {
    route: "/playground/parked/?project=pong",
    seed: {},
    label: "parked card",
    waitFor: "#parked-moved:not([hidden])",
    open: () => (document.getElementById("parked-moved")?.hidden === false ? true : "the parked card did not name the project"),
  },
  {
    // axe prunes a closed <details>, so the dock's two panels are audited only open — at both
    // widths, because the dock lays out in two columns from 66rem and one below it.
    route: "/playground/",
    seed: {},
    label: "dock",
    shots: true,
    waitFor: "details#dock[open]",
    open: () => {
      const dock = document.getElementById("dock");
      if (!(dock instanceof HTMLDetailsElement)) return "details#dock not found";
      dock.open = true;
      return true;
    },
  },
  {
    route: "/playground/",
    seed: {},
    label: "dock, phone",
    shots: true,
    viewport: { width: 390, height: 844 },
    waitFor: "details#dock[open]",
    open: () => {
      const dock = document.getElementById("dock");
      if (!(dock instanceof HTMLDetailsElement)) return "details#dock not found";
      dock.open = true;
      return true;
    },
  },
  {
    // Every stone a focus: seven promoted pills and the Peripheral pill hidden — the one branch no
    // fixture reaches. There is nothing to open; the bar itself is what axe audits.
    route: "/fortknight/fixknitt/",
    seed: { "beinsiculous.keep": everyStoneKeepSeed },
    label: "peripheral, every stone a focus",
    viewport: WIDE_FACE_VIEWPORT,
    waitFor: ".nav-links > a[data-category]",
    open: () => {
      const promoted = Array.from(document.querySelectorAll(".nav-links > a[data-category]"));
      const inside = Array.from(document.querySelectorAll(".nav-peripheral-panel a[data-category]"));
      const details = document.querySelector("details.nav-peripheral");
      if (!(details instanceof HTMLDetailsElement)) return "details.nav-peripheral not found";
      if (promoted.length !== 7 || inside.length !== 0 || !details.hidden) {
        return `unexpected state: promoted ${promoted.length}, inside ${inside.length}, peripheral hidden ${details.hidden}`;
      }
      return true;
    },
  },
  {
    route: "/",
    seed: {},
    label: "a11y panel",
    shots: true,
    waitFor: ".a11y-controls[open] .a11y-panel",
    open: openA11yPanel,
  },
  {
    route: "/fortknight/",
    seed: { "beinsiculous.keep": sampleKeepSeed },
    label: "a11y panel",
    shots: true,
    waitFor: ".a11y-controls[open] .a11y-panel",
    open: openA11yPanel,
  },
];

export const STUDIO_MAIN_MENU_SCENARIO = {
  route: "/",
  seed: {},
  label: "main menu panel",
  shots: true,
  waitFor: ".menu[open] .menu-panel",
  open: openMainMenu,
};
