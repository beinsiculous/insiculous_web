// Shared accessibility scenarios, seed fixtures and populated-state initialization
// used by the axe accessibility gate (a11y-check.mjs), the announce gate (announce-check.mjs),
// and the layout screenshot pass (screenshot-pages.mjs).
//
// Centralising these definitions ensures that all accessibility and layout gates audit the
// identical populated states and opened disclosure scenarios.

import { planFortnight } from "../../src/lib/keeps/fortnight-plan.js";
import { keepKey, savedKeepKey } from "../../src/lib/keeps/keep-store.js";
import { withKnightsEdits } from "../../src/lib/keeps/knights-keep.js";
import { readKeepText, rowsOfType } from "../../src/lib/keeps/read-keep.js";
import { savedSlabKey, slabKey, slabText } from "../../src/lib/keeps/slab-store.js";
import { keepHolders, makeKeep } from "../../src/lib/keeps/make-keep.js";
import { mossKey } from "../../src/lib/moss/moss-store.js";
import { emptyMoss, movedUpTo, withCheck, withTemporary } from "../../src/lib/moss/moss.js";
import { formatIsoDate } from "../../src/lib/shared/fortknight-rules.js";
import { chisel } from "../../src/lib/slab/chisel.js";
import { patchSlab } from "../../src/lib/slab/patch-slab.js";
import { readSlab } from "../../src/lib/slab/read-slab.js";
import { inventedTabsWithEmojis, buildSlabFile, inventedTabsAllMoved, inventedTabsWithStars, rowsOf } from "../../tests/slab_fixture.mjs";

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

// The keeps the gates audit are made here, from the invented household's slab, by the site's own
// reader, chisel and keep maker. Nothing keep-shaped is committed, and a gate can never drift from
// what the site really writes. The slab's bytes are kept too, for the scenario that uploads it.
// The household stars some of its columns, so the gates audit a page that leaves columns out.
const inventedSlabBytes = buildSlabFile(inventedTabsWithStars());
const inventedSlab = await readSlab(inventedSlabBytes);
if (!inventedSlab.ok) throw new Error(`the invented slab was refused: ${inventedSlab.reason}`);
const inventedStones = chisel(inventedSlab);
const [championHolder, knightHolder] = keepHolders(inventedStones);
export const championKeepSeed = JSON.stringify(makeKeep(inventedStones, championHolder));
export const knightKeepSeed = JSON.stringify(makeKeep(inventedStones, knightHolder));
// The same household with an emoji for each of its seasons, for the wheel that shows them.
const slabWithEmojis = await readSlab(buildSlabFile(inventedTabsWithEmojis()));
if (!slabWithEmojis.ok) throw new Error(`the invented slab with emojis was refused: ${slabWithEmojis.reason}`);
const stonesWithEmojis = chisel(slabWithEmojis);
const championKeepWithEmojisSeed = JSON.stringify(makeKeep(stonesWithEmojis, keepHolders(stonesWithEmojis)[0]));
/** Where the seeded profile's keep is stored. */
export const SEEDED_KEEP_KEY = keepKey(SEEDED_PROFILE.activeWeightsId);
/** A saved profile holding the Champion's keep: the state every keep-fed page is audited in. */
export const PROFILE_WITH_KEEP_SEED = {
  "fortknight.user-settings": JSON.stringify(SEEDED_PROFILE),
  [SEEDED_KEEP_KEY]: championKeepSeed,
};
// The same profile with a moss of the fortnight showing: every other task and the first event checked
// off, so a list holds done rows and rows that are not.
const planOfTheFort = planFortnight(JSON.parse(championKeepSeed));
const mossWithChecks = [["Tasks", 0], ["Tasks", 2], ["Tasks", 4], ["Tasks", 6], ["Events", 0]]
  .reduce((moss, [tab, index]) => withCheck(moss, tab, planOfTheFort.markedRows(tab), index, true), movedUpTo(emptyMoss(), planOfTheFort.currentStart));
const PROFILE_WITH_A_MOSS_SEED = { ...PROFILE_WITH_KEEP_SEED, [mossKey(SEEDED_PROFILE.activeWeightsId)]: JSON.stringify(mossWithChecks) };
// The same with temporary tasks and events on day 3, one of them done and one named by a word too long for
// a phone, and one of each dated outside the fourteen days.
const DAY_WITH_TEMPORARY_ONES = 3;
const thatDay = planOfTheFort.dateOf(DAY_WITH_TEMPORARY_ONES);
const anotherFortnight = formatIsoDate(new Date(thatDay.getTime() + 40 * 24 * 60 * 60 * 1000));
const mossWithTemporaryOnes = [
  { kind: "task", date: formatIsoDate(thatDay), description: "Post the parcel", subject: "Errands", done: true },
  { kind: "task", date: formatIsoDate(thatDay), description: "Return the ladder" },
  { kind: "event", date: formatIsoDate(thatDay), description: "Dentist", start: "14:30", end: "15:00" },
  { kind: "event", date: formatIsoDate(thatDay), description: "Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft" },
  { kind: "task", date: anotherFortnight, description: "Book the van", subject: "Errands" },
  { kind: "event", date: anotherFortnight, description: "Eye test", start: "09:15" },
].reduce((moss, item) => withTemporary(moss, item).moss, mossWithChecks);
const PROFILE_WITH_TEMPORARY_ONES_SEED = { ...PROFILE_WITH_KEEP_SEED, [mossKey(SEEDED_PROFILE.activeWeightsId)]: JSON.stringify(mossWithTemporaryOnes) };
// The checks of the fortnight before the one showing, still there.
const PROFILE_WITH_A_STALE_MOSS_SEED = {
  ...PROFILE_WITH_KEEP_SEED,
  [mossKey(SEEDED_PROFILE.activeWeightsId)]: JSON.stringify({ ...mossWithChecks, fortnightStart: formatIsoDate(new Date(planOfTheFort.dateOf(1).getTime() - 14 * 24 * 60 * 60 * 1000)) }),
};
// A moss under a name no profile has, beside the profile's own, and one the site cannot read.
const PROFILE_WITH_A_STRANDED_MOSS_SEED = { ...PROFILE_WITH_TEMPORARY_ONES_SEED, [mossKey("quiet-harbor-weaver")]: JSON.stringify(mossWithChecks) };
const PROFILE_WITH_AN_UNREADABLE_MOSS_SEED = { ...PROFILE_WITH_KEEP_SEED, [mossKey(SEEDED_PROFILE.activeWeightsId)]: "{ not a moss" };
const PROFILE_WITH_EMOJI_KEEP_SEED = { ...PROFILE_WITH_KEEP_SEED, [SEEDED_KEEP_KEY]: championKeepWithEmojisSeed };
// The scenario that uploads a slab runs inside the page, which cannot be handed bytes. They ride in on
// a storage record the scenario reads and removes before it builds the file.
const SLAB_HANDOVER_KEY = "gate.invented-slab";
const inventedSlabBase64 = Buffer.from(inventedSlabBytes).toString("base64");

// A Champion's profile with its slab saved beside the fort: what an options page edits.
const PROFILE_WITH_SLAB_SEED = { ...PROFILE_WITH_KEEP_SEED, [slabKey(SEEDED_PROFILE.activeWeightsId)]: slabText("FortKnight.xlsx", inventedSlabBytes) };
// The same with four changes saved on the site and not yet in the profile's slab: two rows changed,
// one added and one removed.
const slabWithSavedChanges = await patchSlab(inventedSlabBytes, [
  { kind: "set", tab: "Tasks", rowNumber: 2, header: "Description", value: "Beat the mats" },
  { kind: "set", tab: "Tasks", rowNumber: 5, header: "Description", value: "Water the beans" },
  { kind: "append", tab: "Shopping", cells: { Points: "2", Requirements: "A present for Grandma Fern" } },
  { kind: "remove", tab: "Events", rowNumber: 3 },
]);
if (!slabWithSavedChanges.ok) throw new Error(`the invented slab could not be changed: ${slabWithSavedChanges.reason}`);
const PROFILE_WITH_SAVED_CHANGES_SEED = {
  ...PROFILE_WITH_SLAB_SEED,
  [savedSlabKey(SEEDED_PROFILE.activeWeightsId)]: slabText("FortKnight.xlsx", slabWithSavedChanges.bytes),
};
// A knight's profile, whose keep has a task changed, one removed and one added since it was handed
// out: what an options page edits on any profile that is not a Champion's.
const knightsKeepRead = readKeepText(knightKeepSeed);
if (!knightsKeepRead.ok) throw new Error(`the invented knight's keep was refused: ${knightsKeepRead.reason}`);
const knightsKeepChanged = withKnightsEdits(knightsKeepRead.keep, [
  { kind: "set", tab: "Tasks", rowIndex: 1, rowNumber: 7, header: "Description", value: "Brush and feed Biscuit" },
  { kind: "remove", tab: "Tasks", rowIndex: 0, rowNumber: 4 },
  { kind: "append", tab: "Tasks", cells: { "Day Key": "11", Category: "JV", Subject: "School", Description: "Return the library books" } },
]);
if (!knightsKeepChanged.ok) throw new Error(`the invented knight's keep could not be changed: ${knightsKeepChanged.reason}`);
const PROFILE_WITH_CHANGED_KNIGHTS_KEEP_SEED = {
  "fortknight.user-settings": JSON.stringify(SEEDED_PROFILE),
  [SEEDED_KEEP_KEY]: JSON.stringify(knightsKeepChanged.keep),
};
// The same changes saved on the site and not yet in the profile's keep: the keep as it was handed
// out, with the saved keep beside it.
const PROFILE_WITH_A_KNIGHTS_SAVED_KEEP_SEED = {
  "fortknight.user-settings": JSON.stringify(SEEDED_PROFILE),
  [SEEDED_KEEP_KEY]: knightKeepSeed,
  [savedKeepKey(SEEDED_PROFILE.activeWeightsId)]: JSON.stringify(knightsKeepChanged.keep),
};
// A keep that comes back to its Champion, against a slab in which the knight shares a task: a task
// changed and one added, the shared task removed, which has three answers, and a `Keep` changed in
// the file, which the site rejects. It rides in as the invented slab does.
const RETURNED_KEEP_HANDOVER_KEY = "gate.returned-keep";
const tabsWithASharedTask = inventedTabsWithStars();
rowsOf(tabsWithASharedTask, "Tasks").push([3, "JV & AV", "Garden", "Turn the compost"]);
const slabWithASharedTaskBytes = buildSlabFile(tabsWithASharedTask);
const slabWithASharedTask = await readSlab(slabWithASharedTaskBytes);
if (!slabWithASharedTask.ok) throw new Error(`the invented slab with a shared task was refused: ${slabWithASharedTask.reason}`);
const stonesWithASharedTask = chisel(slabWithASharedTask);
const [championOfTheSharedTask, knightOfTheSharedTask] = keepHolders(stonesWithASharedTask);
const handedOutKeep = readKeepText(JSON.stringify(makeKeep(stonesWithASharedTask, knightOfTheSharedTask)));
if (!handedOutKeep.ok) throw new Error(`the invented knight's keep was refused: ${handedOutKeep.reason}`);
const returnedKeep = withKnightsEdits(handedOutKeep.keep, [
  { kind: "set", tab: "Tasks", rowIndex: 1, rowNumber: 7, header: "Description", value: "Brush and feed Biscuit" },
  { kind: "remove", tab: "Tasks", rowIndex: 2, rowNumber: 9 },
  { kind: "append", tab: "Tasks", cells: { "Day Key": "11", Category: "JV", Subject: "School", Description: "Return the library books" } },
]);
if (!returnedKeep.ok) throw new Error(`the invented knight's keep could not be changed: ${returnedKeep.reason}`);
rowsOfType(returnedKeep.keep, "people").find((row) => row.Code === "JV").Keep = "Champion";
const PROFILE_WITH_A_KEEP_TO_TAKE_SEED = {
  "fortknight.user-settings": JSON.stringify(SEEDED_PROFILE),
  [SEEDED_KEEP_KEY]: JSON.stringify(makeKeep(stonesWithASharedTask, championOfTheSharedTask)),
  [slabKey(SEEDED_PROFILE.activeWeightsId)]: slabText("FortKnight.xlsx", slabWithASharedTaskBytes),
  [RETURNED_KEEP_HANDOVER_KEY]: JSON.stringify(returnedKeep.keep),
};
const slabWithASharedTaskChanged = await patchSlab(slabWithASharedTaskBytes, [{ kind: "set", tab: "Tasks", rowNumber: 2, header: "Description", value: "Beat the mats" }]);
if (!slabWithASharedTaskChanged.ok) throw new Error(`the invented slab with a shared task could not be changed: ${slabWithASharedTaskChanged.reason}`);
const PROFILE_WITH_A_KEEP_TO_TAKE_AND_SAVED_CHANGES_SEED = {
  ...PROFILE_WITH_A_KEEP_TO_TAKE_SEED,
  [savedSlabKey(SEEDED_PROFILE.activeWeightsId)]: slabText("FortKnight.xlsx", slabWithASharedTaskChanged.bytes),
};
// A newer slab from the spreadsheet, in which one of the rows changed on the site has changed too:
// offered the saved changes, it takes two and one is rejected.
const newerTabs = inventedTabsWithStars();
rowsOf(newerTabs, "Tasks")[4][3] = "Water the peas";
const newerSlabBase64 = Buffer.from(buildSlabFile(newerTabs)).toString("base64");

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

// Plant the standard localStorage stores before navigation so pages see returning user state: a saved
// profile holding the Champion's keep, and the games' saves.
export async function addPopulatedStateInitScript(target) {
  await target.addInitScript(
    ([settings, keepStorageKey, seed, gameUnlocks, formerKeyUnlocks, siteUnlocks, gameScores, formerGameScores]) => {
      localStorage.setItem("fortknight.user-settings", settings);
      localStorage.setItem(keepStorageKey, seed);
      localStorage.setItem("beinsiculous.games.tong.achievements", gameUnlocks);
      localStorage.setItem("beinsiculous.games.pong.achievements", formerKeyUnlocks);
      localStorage.setItem("beinsiculous.games.food-pyramid.scores", gameScores);
      localStorage.setItem("beinsiculous.games.breakout.scores", formerGameScores);
      localStorage.setItem("beinsiculous.achievements", siteUnlocks);
    },
    [JSON.stringify(SEEDED_PROFILE), SEEDED_KEEP_KEY, championKeepSeed, tongAchievements, formerKeyAchievements, siteAchievements, foodPyramidScores, formerKeyScores]
  );
}

// The same household with its slab laid out another way, as a fort may: nothing a type holds is on
// the tab whose name suggests it. The people are on `Operations`, the days on `Health`, the blocks
// on `Cleaning`, the rooms on `Work`, the season starts on `Shopping`. A page that found a tab by
// its name would draw the wrong thing here, so the pages below are audited again with this
// Champion's keep and its slab saved.
const movedSlabBytes = buildSlabFile(inventedTabsAllMoved());
const movedSlab = await readSlab(movedSlabBytes);
if (!movedSlab.ok) throw new Error(`the invented slab laid out another way was refused: ${movedSlab.reason}`);
const movedStones = chisel(movedSlab);
export const PROFILE_WITH_MOVED_TABS_SEED = {
  "fortknight.user-settings": JSON.stringify(SEEDED_PROFILE),
  [SEEDED_KEEP_KEY]: JSON.stringify(makeKeep(movedStones, keepHolders(movedStones)[0])),
  [slabKey(SEEDED_PROFILE.activeWeightsId)]: slabText("FortKnight.xlsx", movedSlabBytes),
};
const DRAWN_FORTNIGHT = "#fortnight .fortnight-cell";
const DRAWN_STONE = '#stoneBody [id^="tab-"]';
// A page reads the slab before it shows the form, after the network has gone quiet.
const DRAWN_OPTIONS = "#optionsForm:not([hidden])";
// No sentinel may depend on the clock: the blocks tab draws a button for all its blocks only while
// the clock is in one of them, and the invented day's blocks end at ten at night.
/** The routes audited with the moved layout: `waitFor` is the selector that proves the page drew the
 *  keep, and `sentinels` are headings, and texts after `text:`, that only the right drawing has. */
export const MOVED_TABS_ROUTES = new Map([
  ["/fortknight/", { waitFor: DRAWN_FORTNIGHT, sentinels: ["Your fortnight", "Tasks", "Events", "Shopping", "The year in seasons"] }],
  ["/fortknight/days/3/", { waitFor: DRAWN_FORTNIGHT, sentinels: ["Events", "text:7:30 AM inspection: Study"] }],
  ["/fortknight/fixknit/", { waitFor: DRAWN_STONE, sentinels: ["Operations", "text:All fort knights"] }],
  ["/fortknight/funknee/", { waitFor: DRAWN_STONE, sentinels: ["Health", "text:All 14 days"] }],
  ["/fortknight/folkknowledge/", { waitFor: DRAWN_STONE, sentinels: ["Friends&Family", "text:Water bottles before leaving"] }],
  ["/fortknight/freshkeep/", { waitFor: DRAWN_STONE, sentinels: ["Cleaning", "text:Timeframe"] }],
  ["/fortknight/fretknot/", { waitFor: DRAWN_STONE, sentinels: ["Work", "text:Kitchen"] }],
  ["/fortknight/foekiss/", { waitFor: DRAWN_STONE, sentinels: ["Spirituality&Development", "text:Replaces something worn out"] }],
  ["/fortknight/forkknife/", { waitFor: DRAWN_STONE, sentinels: ["Meals", "text:All seasons of Meals"] }],
  ["/fortknight/options/", { waitFor: DRAWN_OPTIONS, sentinels: ["Shopping", "Events", "Tasks"] }],
  ["/fortknight/fixknit/options/", { waitFor: DRAWN_OPTIONS, sentinels: ["Operations"] }],
  ["/fortknight/funknee/options/", { waitFor: DRAWN_OPTIONS, sentinels: ["Health", "text:Health is always its fourteen days"] }],
]);

// Keep-fed routes audited a second time with a Knight's keep saved. A Knight's keep carries seven of
// the eight stones, of Events, Tasks and Friends&Family only the knight's own rows, and of the fort's
// own tabs only the columns the site reads, so these pages
// take their other states: a stone the
// keep does not carry, and tabs with a single row. The Overview draws the Fort Knight stone's tabs.
export const KNIGHT_KEEP_ROUTES = new Set([
  "/fortknight/",
  "/fortknight/keep/",
  "/fortknight/fixknit/",
  "/fortknight/funknee/",
  "/fortknight/folkknowledge/",
  "/fortknight/foekiss/",
  "/fortknight/forkknife/",
  "/fortknight/freshkeep/",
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
 *  The face nav's Stones dropdown (src/components/FaceNav.astro) is a closed <details>, and axe prunes
 *  a closed details' contents, so its eight links are audited only here, open: across the bar at the
 *  wide fold, and inside the ☰ on a phone, where the nested column has rules of its own in faces.css.
 *
 *  The slabs-to-keep page lists keeps only after a file is chosen, so a slab is chosen here. */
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

// Game progress comes back with a profile's file, the one way it is imported.
const openProfileImport = async () => {
  // The file input waits behind Edit profile. This function runs in the page, so it cannot share a helper.
  document.getElementById("editProfileButton")?.click();
  if (document.getElementById("profileOptions")?.hidden !== false) return "Edit profile did not show the profile's options";
  const input = document.getElementById("importProfileInput");
  if (!(input instanceof HTMLInputElement) || input.disabled) return "profile import is unavailable";
  const backup = {
    format: "beinsiculous.game-progress",
    version: 1,
    saves: { "beinsiculous.games.bratdog.scores": { modes: { solo: [{ score: 42, at: 1756252800 }] } } },
  };
  const profile = {
    meta: { format: "beinsiculous-profile", version: 2 },
    profile: { name: "rowan", saved: null },
    achievements: null,
    gameProgress: JSON.stringify(backup),
  };
  const file = new File([JSON.stringify(profile)], "profile.json", { type: "application/json" });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
};

// A page with nothing of its own to open: only the menu, where the screen is narrow enough to fold
// it, so that the navigation inside it is audited with the page.
const openFoldedMenu = () => {
  const menu = document.querySelector("details.menu");
  if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
  return true;
};

// The same household keeping two tabs off the screen, `Shopping!` and `Health!`: what the Hidden
// options page draws, and what the two stones' own options pages send there.
const hiddenTabs = inventedTabsWithStars();
for (const entry of hiddenTabs) if (entry.tab === "Shopping" || entry.tab === "Health") entry.tab = `${entry.tab}!`;
const hiddenTabsSlabBytes = buildSlabFile(hiddenTabs);
const hiddenTabsSlab = await readSlab(hiddenTabsSlabBytes);
if (!hiddenTabsSlab.ok) throw new Error(`the invented slab with hidden tabs was refused: ${hiddenTabsSlab.reason}`);
const hiddenTabsStones = chisel(hiddenTabsSlab);
const PROFILE_WITH_HIDDEN_TABS_SEED = {
  "fortknight.user-settings": JSON.stringify(SEEDED_PROFILE),
  [SEEDED_KEEP_KEY]: JSON.stringify(makeKeep(hiddenTabsStones, keepHolders(hiddenTabsStones)[0])),
  [slabKey(SEEDED_PROFILE.activeWeightsId)]: slabText("FortKnight.xlsx", hiddenTabsSlabBytes),
};

// The same household keeping `Tasks!` off the screen, with two temporary tasks in the profile's moss:
// the Hidden options page lists them in its moss panel, the only place they are.
const hiddenTasksTabs = inventedTabsWithStars();
for (const entry of hiddenTasksTabs) if (entry.tab === "Tasks") entry.tab = "Tasks!";
const hiddenTasksSlabBytes = buildSlabFile(hiddenTasksTabs);
const hiddenTasksSlab = await readSlab(hiddenTasksSlabBytes);
if (!hiddenTasksSlab.ok) throw new Error(`the invented slab with a hidden Tasks tab was refused: ${hiddenTasksSlab.reason}`);
const hiddenTasksStones = chisel(hiddenTasksSlab);
const PROFILE_WITH_HIDDEN_TASKS_SEED = {
  "fortknight.user-settings": JSON.stringify(SEEDED_PROFILE),
  [SEEDED_KEEP_KEY]: JSON.stringify(makeKeep(hiddenTasksStones, keepHolders(hiddenTasksStones)[0])),
  [slabKey(SEEDED_PROFILE.activeWeightsId)]: slabText("FortKnight.xlsx", hiddenTasksSlabBytes),
  [mossKey(SEEDED_PROFILE.activeWeightsId)]: JSON.stringify(mossWithTemporaryOnes),
};

const showTheMossPanel = () => {
  const menu = document.querySelector("details.menu");
  if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
  const listed = document.querySelectorAll("#optionsMoss:not([hidden]) .moss-temporary").length;
  return listed === 3 || `the Hidden options page listed ${listed} temporary tasks of the hidden tab, not 3`;
};

// An options page with one tab's panel folded to its heading and a row of each other tab open.
const foldAnOptionsPanel = () => {
  const menu = document.querySelector("details.menu");
  if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
  const toggles = [...document.querySelectorAll("#optionsBody .options-tab-toggle")];
  if (toggles.length === 0) return "the options page drew no panel to fold";
  toggles[0].click();
  const folded = document.getElementById(toggles[0].getAttribute("aria-controls"));
  if (toggles[0].getAttribute("aria-expanded") !== "false" || folded.getBoundingClientRect().height !== 0) return "folding a panel left its rows on the page";
  for (const row of document.querySelectorAll("#optionsBody section li:first-child > details.row-editor-row")) row.open = true;
  // Health! is its stone's only tab, so that stone's options page has nothing to change and is not
  // listed. Shopping! leaves Events and Tasks on theirs, which stays listed.
  const shown = [...document.querySelectorAll("#optionsMenus li:not([hidden]) a")].map((link) => link.textContent);
  if (document.getElementById("optionsMenus").hidden || shown.length !== 7) return `the page listed ${shown.length} other options menus, not the seven that have a tab to change`;
  if (shown.includes("Health options")) return "the page listed the options of a stone whose only tab is hidden";
  if (location.pathname.includes("/hidden/") && !shown.includes("Shopping, Events and Tasks options")) return "the page did not list the options of a stone with one tab hidden and two not";
  return true;
};

// An options page with a slab to change: a row of each tab opened onto its inputs, and a new row.
const openOptionsRows = () => {
  const menu = document.querySelector("details.menu");
  if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
  const rows = document.querySelectorAll("#optionsBody section details.row-editor-row:first-of-type");
  if (rows.length === 0) return "the options page drew no row to open";
  for (const row of document.querySelectorAll("#optionsBody section li:first-child > details.row-editor-row")) row.open = true;
  const add = [...document.querySelectorAll("#optionsBody button")].find((button) => button.textContent.startsWith("Add a row to "));
  if (add) {
    add.click();
    // Adding a row moves the focus into it. The keyboard gate walks from the top of the page, and a
    // blur alone leaves the walk starting where the focus was.
    const top = document.createElement("span");
    top.tabIndex = -1;
    document.body.prepend(top);
    top.focus();
    top.remove();
  }
  // Something typed in an open row, so the check mark that saves the page is shown and audited.
  const typed = document.querySelector("#optionsBody details.row-editor-row[open] input[type=text]");
  if (typed instanceof HTMLInputElement) {
    typed.value = `${typed.value}x`;
    typed.dispatchEvent(new Event("input", { bubbles: true }));
    if (document.querySelector("#optionsBody .row-editor-save:not([hidden])") === null) return "typing in a row did not show its check mark";
  }
  return true;
};

// Leaving an options page with changes saved: the pop-up that asks what becomes of them.
const openLeavingDialog = () => {
  const menu = document.querySelector("details.menu");
  if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
  const back = [...document.querySelectorAll("#optionsPanel a")].find((link) => link.textContent.startsWith("Back to "));
  if (!back) return "the options page has no way back to its stone";
  back.click();
  return true;
};

// A newer slab chosen over saved changes: the pop-up that offers each change to it.
const chooseNewerSlab = () => {
  const menu = document.querySelector("details.menu");
  if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
  const input = document.getElementById("fileInput");
  const encoded = localStorage.getItem("gate.invented-slab");
  if (!(input instanceof HTMLInputElement) || !encoded) return "the file input or the invented slab is missing";
  localStorage.removeItem("gate.invented-slab");
  const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  const transfer = new DataTransfer();
  transfer.items.add(new File([bytes], "FortKnight.xlsx"));
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
};

// The same, with the ticked changes put in: the pop-up that lists what was not taken.
const takeNewerSlab = async () => {
  const menu = document.querySelector("details.menu");
  if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
  const input = document.getElementById("fileInput");
  const encoded = localStorage.getItem("gate.invented-slab");
  if (!(input instanceof HTMLInputElement) || !encoded) return "the file input or the invented slab is missing";
  localStorage.removeItem("gate.invented-slab");
  const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  const transfer = new DataTransfer();
  transfer.items.add(new File([bytes], "FortKnight.xlsx"));
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const confirm = [...document.querySelectorAll("dialog.changes-dialog[open] button")].find((button) => button.textContent === "Put the ticked changes in");
    if (confirm) {
      confirm.click();
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return "the pop-up offering the saved changes did not open";
};

// A knight's keep sent back: Upload on its row of the Slabs and Keeps panel, and the pop-up that comes first,
// which asks about each change, or about the changes saved on the site when there are any.
const replaceAKeep = async () => {
  const menu = document.querySelector("details.menu");
  if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
  const text = localStorage.getItem("gate.returned-keep");
  const input = document.getElementById("replaceKeepInput");
  if (!(input instanceof HTMLInputElement) || !text) return "the Upload input or the returned keep is missing";
  localStorage.removeItem("gate.returned-keep");
  // The Slabs and Keeps panel lists the slab's keeps once it has made them.
  let replace;
  for (let attempt = 0; attempt < 50 && !replace; attempt += 1) {
    replace = [...document.querySelectorAll("#profileKeeps button")].find((button) => button.getAttribute("aria-label") === "Upload: JV");
    if (!replace) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!replace) return "the Slabs and Keeps panel has no Upload button for JV’s keep";
  // The button opens the browser's file chooser, which a script cannot answer: the file is put
  // into the input behind it, as choosing it would.
  replace.click();
  const transfer = new DataTransfer();
  transfer.items.add(new File([text], "JV_FortKnight.json", { type: "application/json" }));
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
};

// The same, with nothing ticked put in: the pop-up that lists what was not taken.
const leaveAKeepsChanges = async () => {
  const menu = document.querySelector("details.menu");
  if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
  const text = localStorage.getItem("gate.returned-keep");
  const input = document.getElementById("replaceKeepInput");
  if (!(input instanceof HTMLInputElement) || !text) return "the Upload input or the returned keep is missing";
  localStorage.removeItem("gate.returned-keep");
  let replace;
  for (let attempt = 0; attempt < 50 && !replace; attempt += 1) {
    replace = [...document.querySelectorAll("#profileKeeps button")].find((button) => button.getAttribute("aria-label") === "Upload: JV");
    if (!replace) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!replace) return "the Slabs and Keeps panel has no Upload button for JV’s keep";
  replace.click();
  const transfer = new DataTransfer();
  transfer.items.add(new File([text], "JV_FortKnight.json", { type: "application/json" }));
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const confirm = [...document.querySelectorAll("dialog.changes-dialog[open] button")].find((button) => button.textContent.startsWith("Accept "));
    if (confirm) {
      confirm.click();
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return "the pop-up asking about the keep’s changes did not open";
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

/** Shows all fourteen days of the Overview's tasks and events, with the folded menu open on a phone. */
const showEveryBox = async () => {
  const menu = document.querySelector("details.menu");
  if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
  for (let attempt = 0; attempt < 50 && document.querySelector("#fortnight .moss-reset") === null; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  for (const button of document.querySelectorAll("#fortnight button")) if (/^All 14 days of (Tasks|Events)/.test(button.textContent)) button.click();
  const boxes = document.querySelectorAll("#fortnight .moss-box");
  const done = document.querySelectorAll("#fortnight .moss-box:checked");
  return (boxes.length === 10 && done.length === 5) || `expected ten boxes with five checked, found ${boxes.length} with ${done.length}`;
};

/** Opens the pop-up that asks before the fortnight is reset. */
const openResetFortnight = async () => {
  const resetButton = () => [...document.querySelectorAll("#fortnight .moss-reset")].find((button) => button.textContent === "Reset fortnight");
  for (let attempt = 0; attempt < 50 && resetButton() === undefined; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (resetButton() === undefined) return "the Reset fortnight button is not shown";
  resetButton().click();
  return true;
};

/** Opens the folded menu on a phone, and waits for the temporary ones of the day and those outside it. */
const showTemporaryOnes = async () => {
  const menu = document.querySelector("details.menu");
  if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
  for (let attempt = 0; attempt < 50 && document.querySelector("#fortnight .moss-outside") === null; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const onTheDay = document.querySelectorAll("#fortnight .moss-temporary").length;
  const outside = document.querySelectorAll("#fortnight .moss-outside .moss-temporary").length;
  return (onTheDay === 6 && outside === 2) || `expected six temporary ones with two outside the days, found ${onTheDay} with ${outside}`;
};

/** Opens the folded menu on a phone, and waits for the Profile page's Moss panel to be drawn. */
const showProfilesMoss = async () => {
  const menu = document.querySelector("details.menu");
  if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
  for (let attempt = 0; attempt < 50 && document.getElementById("mossHolds") === null; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return document.getElementById("mossHolds") !== null || "the Moss panel was not drawn";
};

/** Opens the pop-up that asks before the fortnight is reset from the Profile page. */
const openProfilesReset = async () => {
  for (let attempt = 0; attempt < 50 && document.querySelector("#mossActions .moss-reset") === null; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const reset = document.querySelector("#mossActions .moss-reset");
  if (reset === null) return "the Moss panel has no Reset fortnight button";
  reset.click();
  return true;
};

/** Opens the form of a temporary event and has it refuse an empty description. */
const refuseATemporaryEvent = async () => {
  const addButton = () => [...document.querySelectorAll("#fortnight button")].find((button) => button.textContent === "Add a temporary event");
  for (let attempt = 0; attempt < 50 && addButton() === undefined; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (addButton() === undefined) return "the Add a temporary event button is not shown";
  addButton().click();
  [...document.querySelectorAll("dialog.changes-dialog[open] button")].find((button) => button.textContent === "Save").click();
  return true;
};

export const OPENED_ELEMENT_ROUTES = [
  // Temporary tasks and events on a day and outside the days, their form refusing, and a stale moss.
  ...[["", undefined], [", phone", { width: 320, height: 640 }]].flatMap(([suffix, viewport]) => [
    {
      route: `/fortknight/days/${DAY_WITH_TEMPORARY_ONES}/`,
      seed: PROFILE_WITH_TEMPORARY_ONES_SEED,
      label: `temporary tasks and events${suffix}`,
      shots: true,
      viewport,
      waitFor: "#fortnight .moss-outside .moss-temporary",
      open: showTemporaryOnes,
    },
    {
      route: `/fortknight/days/${DAY_WITH_TEMPORARY_ONES}/`,
      seed: PROFILE_WITH_TEMPORARY_ONES_SEED,
      label: `a temporary event refused${suffix}`,
      shots: true,
      viewport,
      waitFor: "dialog.changes-dialog[open] input[aria-invalid=true]",
      open: refuseATemporaryEvent,
    },
    {
      route: "/fortknight/",
      seed: PROFILE_WITH_A_STALE_MOSS_SEED,
      label: `a stale moss${suffix}`,
      shots: true,
      viewport,
      waitFor: "#fortnight .moss-stale:not([hidden]) button",
      open: showEveryBox,
    },
  ]),
  // The Profile page's Moss panel: what it holds, a moss with no profile listed, one that cannot be
  // read, and its reset, whose pop-up wears the studio's styles here.
  ...[["", undefined], [", phone", { width: 320, height: 640 }]].flatMap(([suffix, viewport]) => [
    { seed: PROFILE_WITH_TEMPORARY_ONES_SEED, label: "a moss in its panel", waitFor: '#mossPanel:has-text("6 checked · 6 temporary")', open: showProfilesMoss },
    { seed: PROFILE_WITH_A_STRANDED_MOSS_SEED, label: "a moss without a profile", waitFor: '#strandedKeepsList button:has-text("Delete the moss saved as quiet-harbor-weaver")', open: showProfilesMoss },
    { seed: PROFILE_WITH_AN_UNREADABLE_MOSS_SEED, label: "a moss that cannot be read", waitFor: '#mossPanel:has-text("cannot be read")', open: showProfilesMoss },
    { seed: PROFILE_WITH_TEMPORARY_ONES_SEED, label: "reset fortnight from the profile", waitFor: "dialog.changes-dialog[open] .moss-not-done li", open: openProfilesReset },
  ].map((scenario) => ({ ...scenario, route: "/profile/", label: `${scenario.label}${suffix}`, shots: true, viewport }))),
  // Tasks and events checked off, and the pop-up that asks before a reset.
  ...[["tasks and events checked off", undefined], ["tasks and events checked off, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/fortknight/",
    seed: PROFILE_WITH_A_MOSS_SEED,
    label,
    shots: true,
    viewport,
    waitFor: "#fortnight .moss-done",
    open: showEveryBox,
  })),
  ...[["reset fortnight", undefined], ["reset fortnight, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/fortknight/",
    seed: PROFILE_WITH_A_MOSS_SEED,
    label,
    shots: true,
    viewport,
    waitFor: "dialog.changes-dialog[open] .moss-not-done li",
    open: openResetFortnight,
  })),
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
    route: "/",
    seed: {},
    label: "create a profile",
    shots: true,
    viewport: { width: 390, height: 844 },
    waitFor: "dialog.name-dialog[open] #nameDialogCode",
    open: () => {
      const button = document.getElementById("createProfileButton");
      if (!button || button.hidden) return "the Create a profile button is not shown";
      button.click();
      return true;
    },
  },
  {
    route: "/profile/",
    seed: { "fortknight.user-settings": JSON.stringify(SEEDED_PROFILE) },
    label: "dialog",
    waitFor: "dialog.name-dialog[open]",
    open: () => {
      // The Duplicate control waits behind Edit profile, and is hidden until a profile is saved; the seed above saves one.
      document.getElementById("editProfileButton")?.click();
      const button = document.getElementById("duplicateProfileButton");
      if (!button || button.hidden || button.closest("[hidden]")) {
        return "could not open the profile-name dialog — the a11y pass over it did not run";
      }
      button.click();
      return true;
    },
  },
  // A game's look form waits behind the Edit button of its row in Achievements, and the profile's
  // picture is drawn beside its name only once one is saved.
  ...[["a game’s look being edited", undefined], ["a game’s look being edited, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/profile/",
    seed: {
      "fortknight.user-settings": JSON.stringify({
        ...SEEDED_PROFILE,
        weightsProfiles: { "lucky-garden-poet": { ...SEEDED_PROFILE.weightsProfiles["lucky-garden-poet"], picture: "tong", player: { code: "LG", color: "sky", looks: { tong: { base: "ice", accessory: "mustard" } } } } },
      }),
    },
    label,
    shots: true,
    viewport,
    waitFor: "#lookEditor-tong:not([hidden]) input:checked",
    open: () => {
      document.getElementById("editProfileButton")?.click();
      const button = document.querySelector('[data-game-look="tong"] button');
      if (!button) return "Tong has no Edit button in its row of Achievements";
      button.click();
      // Another look chosen and not saved, so the form's check mark is shown and audited.
      document.querySelector('#lookEditor-tong input[name="tong-look"]:not(:checked)')?.click();
      if (document.querySelector("#lookEditor-tong .save-mark:not([hidden])") === null) return "choosing a look did not show the form's check mark";
      return document.getElementById("profilePicture")?.hidden === false || "the profile's picture is not shown";
    },
  })),
  // The pop-up that asks before a profile is deleted, where the page is widest and narrowest.
  ...[["delete profile dialog", undefined], ["delete profile dialog, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/profile/",
    seed: { "fortknight.user-settings": JSON.stringify(SEEDED_PROFILE) },
    label,
    shots: true,
    viewport,
    waitFor: "dialog.name-dialog[open] #deleteProfileKeepGameProgress",
    open: () => {
      document.getElementById("editProfileButton")?.click();
      const button = document.getElementById("deleteProfileButton");
      if (!button || button.hidden || button.closest("[hidden]")) return "could not open the delete-profile dialog: its a11y pass did not run";
      button.click();
      return true;
    },
  })),
  // The Slabs and Keeps panel's lists: the saved slab, then the fort it builds with the profile's file and each other keep.
  ...[["slab and keeps listed", undefined], ["slab and keeps listed, phone", { width: 390, height: 844 }]].map(([label, viewport]) => ({
    route: "/profile/",
    seed: { ...PROFILE_WITH_KEEP_SEED, [slabKey(SEEDED_PROFILE.activeWeightsId)]: slabText("FortKnight.xlsx", inventedSlabBytes) },
    label,
    shots: true,
    viewport,
    waitFor: "#profileKeeps .saved-fort button",
    open: () => {
      const menu = document.querySelector("details.menu");
      if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
      return true;
    },
  })),
  // The Slabs and Keeps panel with changes saved on the site: the saved slab's two buttons, no longer darkened.
  ...[["saved changes listed", undefined], ["saved changes listed, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/profile/",
    seed: PROFILE_WITH_SAVED_CHANGES_SEED,
    label,
    shots: true,
    viewport,
    waitFor: "#keepRows li:nth-child(2) button:not(:disabled)",
    open: () => {
      const menu = document.querySelector("details.menu");
      if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
      return true;
    },
  })),
  // The pages a Champion reads, drawn from the saved slab: each saved change highlighted, with what
  // the profile's slab says under it, and the removed row listed. Day 1 lists a changed task.
  ...["/fortknight/", "/fortknight/days/1/"].flatMap((route) => (
    [["saved changes shown", undefined], ["saved changes shown, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
      route,
      seed: PROFILE_WITH_SAVED_CHANGES_SEED,
      label,
      shots: true,
      viewport,
      waitFor: ".saved-change .saved-change-was",
      // The page makes the saved slab's file before it draws, which a quiet network does not wait for.
      open: async () => {
        const menu = document.querySelector("details.menu");
        if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
        for (let attempt = 0; attempt < 50 && document.querySelector("#fortnight .saved-change-note") === null; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (document.querySelector("#fortnight .saved-change-note") === null) return "the page did not say it is showing saved changes";
        for (const button of document.querySelectorAll("#fortnight button")) if (button.textContent.startsWith("All ")) button.click();
        return true;
      },
    }))
  )),
  // The options pages draw nothing but a sentence until a slab is saved beside a Champion's keep, so
  // the page sweep sees none of the editor. Three stones: the Overview's three tabs, the widest tab
  // the household has, with columns it keeps off the screen, and the one tab rows are not added to.
  ...["/fortknight/options/", "/fortknight/folkknowledge/options/", "/fortknight/fixknit/options/"].flatMap((route) => (
    [["rows open", undefined], ["rows open, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
      route,
      seed: PROFILE_WITH_SLAB_SEED,
      label,
      shots: true,
      viewport,
      waitFor: "#optionsBody details.row-editor-row[open] input",
      open: openOptionsRows,
    }))
  )),
  // Tabs kept off the screen: the Hidden options page with a panel folded, and the Overview's
  // options page, which says its Shopping tab is changed there.
  ...["/fortknight/hidden/options/", "/fortknight/options/"].flatMap((route) => (
    [["hidden tabs, a panel folded", undefined], ["hidden tabs, a panel folded, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
      route,
      seed: PROFILE_WITH_HIDDEN_TABS_SEED,
      label,
      shots: true,
      viewport,
      waitFor: "#optionsBody .options-tab-toggle",
      open: foldAnOptionsPanel,
    }))
  )),
  ...[["a hidden tab's temporary tasks", undefined], ["a hidden tab's temporary tasks, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/fortknight/hidden/options/",
    seed: PROFILE_WITH_HIDDEN_TASKS_SEED,
    label,
    shots: true,
    viewport,
    waitFor: "#optionsMoss:not([hidden]) .moss-temporary",
    open: showTheMossPanel,
  })),
  // A fort that lays its slab out its own way, at a desk and on the narrowest phone: the Overview,
  // where the season starts are on `Shopping`, the people's page and the days' page as drawn, and
  // the days' options page with its rows open.
  ...["/fortknight/", "/fortknight/fixknit/", "/fortknight/funknee/", "/fortknight/funknee/options/"].flatMap((route) => (
    [["tabs moved", undefined], ["tabs moved, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
      route,
      seed: PROFILE_WITH_MOVED_TABS_SEED,
      label,
      shots: true,
      viewport,
      waitFor: route.endsWith("/options/") ? "#optionsBody details.row-editor-row[open] input" : MOVED_TABS_ROUTES.get(route).waitFor,
      open: route.endsWith("/options/") ? openOptionsRows : openFoldedMenu,
    }))
  )),
  // The same pages on a knight's profile: their own rows with a row to put back, a removed row and
  // an added one, the fort's Shopping as a sentence, and the list of what they changed.
  ...["/fortknight/options/", "/fortknight/folkknowledge/options/"].flatMap((route) => (
    [["a knight’s rows open", undefined], ["a knight’s rows open, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
      route,
      seed: PROFILE_WITH_CHANGED_KNIGHTS_KEEP_SEED,
      label,
      shots: true,
      viewport,
      waitFor: "#optionsBody details.row-editor-row[open] input",
      open: openOptionsRows,
    }))
  )),
  ...[["leaving with saved changes", undefined], ["leaving with saved changes, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/fortknight/options/",
    seed: PROFILE_WITH_SAVED_CHANGES_SEED,
    label,
    shots: true,
    viewport,
    waitFor: "dialog.changes-dialog[open] button",
    open: openLeavingDialog,
  })),
  // A knight's saved keep: the pop-up on leaving an options page, the two buttons of the Slabs and Keeps panel,
  // and the Overview drawn from the saved keep with each change highlighted.
  ...[["a knight leaving with saved changes", undefined], ["a knight leaving with saved changes, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/fortknight/options/",
    seed: PROFILE_WITH_A_KNIGHTS_SAVED_KEEP_SEED,
    label,
    shots: true,
    viewport,
    waitFor: "dialog.changes-dialog[open] button",
    open: openLeavingDialog,
  })),
  ...[["a knight’s saved changes listed", undefined], ["a knight’s saved changes listed, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/profile/",
    seed: PROFILE_WITH_A_KNIGHTS_SAVED_KEEP_SEED,
    label,
    shots: true,
    viewport,
    // The knight's own keep is drawn under the list, so the saved keep's row is the list's only one.
    waitFor: "#keepRows li button:not(:disabled)",
    open: () => {
      const menu = document.querySelector("details.menu");
      if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
      return true;
    },
  })),
  ...[["a knight’s saved changes shown", undefined], ["a knight’s saved changes shown, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/fortknight/",
    seed: PROFILE_WITH_A_KNIGHTS_SAVED_KEEP_SEED,
    label,
    shots: true,
    viewport,
    waitFor: ".saved-change .saved-change-was",
    open: async () => {
      const menu = document.querySelector("details.menu");
      if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
      for (let attempt = 0; attempt < 50 && document.querySelector("#fortnight .saved-change-note") === null; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (document.querySelector("#fortnight .saved-change-note") === null) return "the page did not say it is showing a knight’s saved changes";
      for (const button of document.querySelectorAll("#fortnight button")) if (button.textContent.startsWith("All ")) button.click();
      return true;
    },
  })),
  ...[["saved changes offered to a newer slab", undefined], ["saved changes offered to a newer slab, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/fortknight/keep/",
    seed: { ...PROFILE_WITH_SAVED_CHANGES_SEED, [SLAB_HANDOVER_KEY]: newerSlabBase64 },
    label,
    shots: true,
    viewport,
    waitFor: "dialog.changes-dialog[open] input[type=checkbox]",
    open: chooseNewerSlab,
  })),
  ...[["changes not taken", undefined], ["changes not taken, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/fortknight/keep/",
    seed: { ...PROFILE_WITH_SAVED_CHANGES_SEED, [SLAB_HANDOVER_KEY]: newerSlabBase64 },
    label,
    shots: true,
    viewport,
    waitFor: "dialog.changes-dialog[open] .changes-dialog-lines li",
    open: takeNewerSlab,
  })),
  ...[["a returned keep’s changes", undefined], ["a returned keep’s changes, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/profile/",
    seed: PROFILE_WITH_A_KEEP_TO_TAKE_SEED,
    label,
    shots: true,
    viewport,
    waitFor: "dialog.changes-dialog[open] input[type=radio]",
    open: replaceAKeep,
  })),
  ...[["a returned keep’s changes not taken", undefined], ["a returned keep’s changes not taken, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/profile/",
    seed: PROFILE_WITH_A_KEEP_TO_TAKE_SEED,
    label,
    shots: true,
    viewport,
    waitFor: "dialog.changes-dialog[open] .changes-dialog-lines li",
    open: leaveAKeepsChanges,
  })),
  ...[["a returned keep meets saved changes", undefined], ["a returned keep meets saved changes, phone", { width: 320, height: 640 }]].map(([label, viewport]) => ({
    route: "/profile/",
    seed: PROFILE_WITH_A_KEEP_TO_TAKE_AND_SAVED_CHANGES_SEED,
    label,
    shots: true,
    viewport,
    waitFor: "dialog.changes-dialog[open] button",
    open: replaceAKeep,
  })),
  {
    route: "/profile/",
    seed: {},
    label: "profile imported with game progress",
    shots: true,
    waitFor: "#gameProgressRollup .high-scores",
    open: openProfileImport,
  },
  {
    route: "/profile/",
    seed: {},
    label: "profile imported with game progress, phone",
    shots: true,
    viewport: { width: 390, height: 844 },
    waitFor: "#gameProgressRollup .high-scores",
    open: openProfileImport,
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
    // The page opens on the keep's own person; everyone else is drawn only once this is pressed.
    route: "/fortknight/folkknowledge/",
    seed: PROFILE_WITH_KEEP_SEED,
    label: "all fort knights",
    shots: true,
    waitFor: ".fort-knight-groups",
    open: () => {
      const button = [...document.querySelectorAll(".period-actions button")].find((entry) => entry.textContent.startsWith("All fort knights"));
      if (!button) return "the All fort knights button was not found";
      button.click();
      return true;
    },
  },
  ...[["wheel with the slab's emojis", undefined], ["wheel with the slab's emojis, phone", { width: 320, height: 844 }]].map(([label, viewport]) => ({
    // Every other keep the gates save has no Emoji column, so its wheels carry numbers.
    route: "/fortknight/foekiss/",
    seed: PROFILE_WITH_EMOJI_KEEP_SEED,
    label,
    viewport,
    shots: true,
    waitFor: ".fortnight-season-list-emoji",
    open: () => {
      if (document.querySelectorAll(".fortnight-wheel-emoji").length !== 2) return "the wheel did not take the two seasons' emojis";
      // On a phone the ☰ is opened as well: the announce gate wants the navigation landmark in the tree.
      const menu = document.querySelector("details.menu");
      if (menu && window.innerWidth < 600) menu.open = true;
      return true;
    },
  })),
  {
    route: "/fortknight/fixknit/",
    seed: PROFILE_WITH_KEEP_SEED,
    label: "stones dropdown at the wide fold",
    viewport: WIDE_FACE_VIEWPORT,
    shots: true,
    waitFor: "details.nav-stones[open]",
    open: () => {
      const inside = document.querySelectorAll(".nav-stones-panel a");
      if (inside.length !== 8) return `expected eight stones in the dropdown, found ${inside.length}`;
      const details = document.querySelector("details.nav-stones");
      if (!details) return "details.nav-stones not found";
      details.open = true;
      return true;
    },
  },
  {
    // Inside the ☰ on a phone: the dropdown is a nested, indented column with rules of its own
    // (faces.css, `.menu-panel .nav-stones-panel`), and both disclosures must be open to see it.
    route: "/fortknight/fixknit/",
    seed: PROFILE_WITH_KEEP_SEED,
    label: "stones dropdown, phone",
    shots: true,
    viewport: { width: 390, height: 844 },
    waitFor: "details.nav-stones[open]",
    open: () => {
      const inside = document.querySelectorAll(".nav-stones-panel a");
      if (inside.length !== 8) return `expected eight stones in the dropdown, found ${inside.length}`;
      const menu = document.querySelector("details.menu");
      const details = document.querySelector("details.nav-stones");
      if (!menu || !details) return "details.menu or details.nav-stones not found";
      menu.open = true;
      details.open = true;
      return true;
    },
  },
  // On a phone the ☰ is opened as well: the announce gate wants the navigation landmark in the tree, and
  // a folded menu takes it out. The sideways-scroll reading still covers the list underneath.
  ...[["slab chosen", undefined], ["slab chosen, phone", { width: 390, height: 844 }]].map(([label, viewport]) => ({
    route: "/fortknight/keep/",
    seed: { ...PROFILE_WITH_KEEP_SEED, [SLAB_HANDOVER_KEY]: inventedSlabBase64 },
    label,
    shots: true,
    viewport,
    // The saved panel draws the fort a moment after the list: the slab is saved by then.
    waitFor: "#savedFiles .saved-fort button",
    open: () => {
      const input = document.getElementById("fileInput");
      const encoded = localStorage.getItem("gate.invented-slab");
      if (!(input instanceof HTMLInputElement) || !encoded) return "the file input or the invented slab is missing";
      localStorage.removeItem("gate.invented-slab");
      const menu = document.querySelector("details.menu");
      if (menu instanceof HTMLDetailsElement && getComputedStyle(menu.querySelector("summary")).display !== "none") menu.open = true;
      const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], "FortKnight.xlsx"));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    },
  })),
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
    route: "/",
    seed: {},
    label: "a11y panel",
    shots: true,
    waitFor: ".a11y-controls[open] .a11y-panel",
    open: openA11yPanel,
  },
  {
    route: "/fortknight/",
    seed: PROFILE_WITH_KEEP_SEED,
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
