// The site-wide achievements core: one localStorage key, `beinsiculous.achievements`, for the
// achievements the SITE awards (playing the games is one way to earn, not the only one). Its own
// key, deliberately separate from the games' per-slug saves (`beinsiculous.games.<slug>.achievements`)
// and from `fortknight.user-settings` — different documents from different writers, and sharing a
// key would let one migrate into the other the first time either changed shape (games-achievements.js
// and keeps/keep-store.js make the argument). The value keeps the games' save shape,
// {"unlocks": {"<achievement id>": {"unlocked_at": <unix seconds>}}}, so one tolerant reader rule
// serves both stores: this module reuses games-achievements.js's unlocksFromSaveFile rather than
// re-deciding what counts as a date.
//
// Unlike the games' saves, this store's ids mean nothing without their display text, so the
// registry below carries title and description — the store stays id-only and byte-compatible.
//
// The first-achievement profile prompt rides beside the store under
// `beinsiculous.achievements.profile-prompt`: not part of the unlocks record because it is not an
// achievement, and not in user-settings because it must be askable before any settings exist.
import {
  GAMES,
  achievementTitleFromId,
  loadGameAchievements,
  loadGameUnlocks,
  unlocksFromSaveFile,
} from "./games-achievements.js";
import { askProfileName } from "./profile-name-dialog.js";
import { unusedProfileName } from "./shared/profile-names.js";
import { announceProfiles, createProfile, loadSettings, loadSettingsToChange, profileIds, saveSettings, takenPlayerCodes, takenProfileIds } from "./shared/user-settings.js";

const SITE_ACHIEVEMENTS_KEY = "beinsiculous.achievements";
const PROFILE_PROMPT_KEY = "beinsiculous.achievements.profile-prompt";

/** The achievement types a board can group by. "game" is not a site-store type — game groups come
 *  from the games' own saves — but it shares the board, so it shares the vocabulary. */
export const ACHIEVEMENT_TYPES = Object.freeze(["insiculous", "game", "fortknight"]);

/** Every site achievement, {id, type, title, description}. Ids are immutable once published
 *  (stored unlock records name them); type is one of ACHIEVEMENT_TYPES minus "game". */
export const ACHIEVEMENTS = Object.freeze([
  { id: "player", type: "insiculous", title: "Player", description: "Opened the games page." },
  { id: "moved-in", type: "fortknight", title: "Moved In", description: "Saved a keep." },
  { id: "bump-in-the-road", type: "fortknight", title: "Bump in the Road", description: "Had your keep bumped by an updated chisel." },
]);

/** This browser's site unlock records, [{id, unlockedAt: Date|null}] — malformed storage reads as
 *  empty, never as an error (games-achievements.js's unlocksFromSaveFile sets the date rules). */
function readSiteUnlocks() {
  try {
    const raw = localStorage.getItem(SITE_ACHIEVEMENTS_KEY);
    if (!raw) return [];
    return unlocksFromSaveFile(JSON.parse(raw));
  } catch {
    return []; // blocked storage or malformed JSON — the board renders from whatever is readable
  }
}

/**
 * This browser's site achievements, enriched from the registry:
 * [{id, type, title, description, unlockedAt: Date|null}], dated oldest first, undated last.
 * An id the registry does not know still renders — prettified like the game reader does, with an
 * empty description and the "insiculous" type so the board has a group to put it in (the store is
 * the site's own; an unknown id there is a newer build's achievement, not a game's).
 */
export function loadSiteAchievements() {
  const registry = new Map(ACHIEVEMENTS.map((achievement) => [achievement.id, achievement]));
  return readSiteUnlocks().map(({ id, unlockedAt }) => {
    const known = registry.get(id);
    return known
      ? { id, type: known.type, title: known.title, description: known.description, unlockedAt }
      : { id, type: "insiculous", title: achievementTitleFromId(id), description: "", unlockedAt };
  });
}

/**
 * Record a site achievement. Registry ids only — a page cannot invent one by unlocking it.
 * Idempotent: returns true only when this call did the unlocking. Never throws; blocked storage
 * reads as "not newly unlocked", because an achievement is never worth an exception.
 */
export function unlockAchievement(achievementId) {
  if (!ACHIEVEMENTS.some((achievement) => achievement.id === achievementId)) return false;
  try {
    const raw = localStorage.getItem(SITE_ACHIEVEMENTS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    const stored = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed.unlocks : null;
    // A malformed store reads as empty above, so replacing it with a clean record loses nothing.
    const unlocks = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
    if (unlocks[achievementId]) return false;
    unlocks[achievementId] = { unlocked_at: Math.floor(Date.now() / 1000) };
    localStorage.setItem(SITE_ACHIEVEMENTS_KEY, JSON.stringify({ unlocks }));
    return true;
  } catch {
    return false; // storage refused
  }
}

/**
 * Add the unlocks of another site-achievement record to this browser's, as a profile file carries
 * them. Nothing here is removed: an id in both keeps its earlier date. Returns how many were new.
 * Never throws; a record that is not one, or storage the browser refuses, adds nothing.
 */
export function mergeSiteAchievements(record) {
  try {
    const incoming = unlocksFromSaveFile(record);
    if (!incoming.length) return 0;
    // A Map, so an id such as __proto__ is an entry like any other. A store that cannot be read is
    // read as empty, as readSiteUnlocks reads it.
    const dates = new Map(readSiteUnlocks().map(({ id, unlockedAt }) => [id, unlockedAt]));
    let added = 0;
    for (const { id, unlockedAt } of incoming) {
      if (!dates.has(id)) {
        dates.set(id, unlockedAt);
        added += 1;
      } else if (unlockedAt && (!dates.get(id) || unlockedAt < dates.get(id))) {
        // A date supersedes no date, and of two dates the earlier wins.
        dates.set(id, unlockedAt);
      }
    }
    const unlocks = Object.fromEntries([...dates].map(([id, unlockedAt]) => [id, { unlocked_at: unlockedAt ? Math.floor(unlockedAt.getTime() / 1000) : null }]));
    localStorage.setItem(SITE_ACHIEVEMENTS_KEY, JSON.stringify({ unlocks }));
    return added;
  } catch {
    return 0;
  }
}

/** Remove this browser's recorded site achievements. The delete-all on /profile/ calls this beside
 *  clearGameAchievements(): the board shows both stores, so the button must clear both. */
export function clearSiteAchievements() {
  try {
    localStorage.removeItem(SITE_ACHIEVEMENTS_KEY);
  } catch {
    // storage blocked — nothing readable to remove either
  }
}

/** Every achievement this browser holds: the site store plus each game's save. The game list is
 *  not duplicated here — loadGameAchievements() already enumerates it. */
export function totalAchievementCount() {
  const gameCount = loadGameAchievements().reduce((total, board) => total + board.unlocks.length, 0);
  return readSiteUnlocks().length + gameCount;
}

/** Record that the first-achievement profile prompt was settled ("created" or "dismissed"), so it
 *  fires once ever either way. Best-effort: with storage blocked the prompt may reappear, which is
 *  the honest failure mode — the flag exists to spare people repeats, not to gate anything. */
function setPromptFlag(outcome) {
  try {
    localStorage.setItem(PROFILE_PROMPT_KEY, outcome);
  } catch {
    // storage refused — see above
  }
}

/**
 * The gating predicate for the first-achievement prompt, exported on its own because the dialog
 * itself needs a real document and cannot run under the node-driven tests: this is the part that
 * must be provably right. Prompt when this browser holds at least one achievement (any store,
 * games included — an achievement is an achievement), has no saved profile yet, has never settled
 * the prompt, and is not actively stealing keyboard focus from a running game canvas or hidden tab.
 * Never throws; an unreadable store reads as "do not prompt".
 */
export function shouldPromptForProfile(options = {}) {
  try {
    const { gameCanvasFocused = false, pageHidden = false } = options ?? {};
    if (gameCanvasFocused || pageHidden) return false;
    if (localStorage.getItem(PROFILE_PROMPT_KEY)) return false;
    if (profileIds(loadSettings()).length > 0) return false;
    return totalAchievementCount() > 0;
  } catch {
    return false;
  }
}

/**
 * Offer to create a profile the first time this browser earns an achievement with none saved.
 * Fires once ever: committing sets the flag to "created", dismissing to "dismissed". Async and
 * never throws — a popup is a nicety, so any failure (storage blocked, dialog unavailable) just
 * means no prompt this time. Resolves true only when a profile was created.
 */
export async function maybePromptForProfile(options = {}) {
  try {
    if (!shouldPromptForProfile(options)) return false;
    const current = loadSettings();
    const takenIds = takenProfileIds(current);
    const chosen = await askProfileName({
      title: "You earned your first achievement. Choose a site name?",
      name: unusedProfileName(takenIds),
      takenIds,
      takenCodes: takenPlayerCodes(current),
      confirmLabel: "Create profile",
      canCancel: true,
      withPicture: true,
      commit(typedName, code, picture) {
        const settings = loadSettingsToChange(); // re-read here: the dialog may have been open a while
        createProfile(settings, typedName, { code }, picture);
        saveSettings(settings);
        announceProfiles(); // no reload follows, and the header's dropdown must list the new profile
        setPromptFlag("created");
        return settings.activeWeightsId;
      },
    });
    if (!chosen) setPromptFlag("dismissed");
    return Boolean(chosen);
  } catch {
    return false;
  }
}

/**
 * One game's progress on this device, `{ unlockedCount, totalCount }`, counted the way the board's
 * spine counts it so a tile and a board heading can never disagree: every recorded unlock, plus
 * every manifest entry not yet unlocked. An unlock the manifest does not know (an older bundle's
 * id) therefore counts on both sides.
 * @param {import("./games-catalog.js").GameCatalog} catalog
 */
export function gameAchievementProgress(catalog) {
  const unlockedIds = new Set(loadGameUnlocks(catalog.slug).map((unlock) => unlock.id));
  const lockedCount = catalog.achievements.filter((achievement) => !unlockedIds.has(achievement.id)).length;
  return { unlockedCount: unlockedIds.size, totalCount: unlockedIds.size + lockedCount };
}

/**
 * The shared achievements board: one h3 + ul per group with achievements, appended to `container`
 * (which is emptied first). `types` — a subset of ACHIEVEMENT_TYPES — says which groups render:
 * "game" draws one group per game (from the games' own saves and manifests), "insiculous" and
 * "fortknight" one group each from the site store. Group order is the ACHIEVEMENT_TYPES order
 * regardless of the order `types` lists them, so every page's board reads the same. All DOM is
 * createElement + textContent — nothing here is ever innerHTML. Returns
 * `{ rendered, unlockedCount, totalCount }` so the caller can show its own empty-state copy or
 * status line.
 *
 * `includeDescriptions` (default false) has an unlocked row say what it was earned for wherever
 * that is known: a site achievement's description from the registry, a game's from its catalog.
 * The profile's board asks for it, being the one place a site achievement is explained.
 *
 * `includeLocked` (default false — a board of what was earned) turns on the spine:
 * - For site types, every ACHIEVEMENTS entry renders, unlocked or not, with its description —
 *   unlocked first (dated oldest first, undated last, the store's order), then the locked entries,
 *   which carry the class `achievement-locked` and a plain-text "Locked" marker.
 * - For game types, if a catalog is passed in `gameCatalogs`, the group renders every entry from the
 *   manifest — unlocked rows first with real names and descriptions, then the catalog's locked
 *   entries in catalog order (hidden entries masked as "Hidden achievement — Unlock it to see what it
 *   is."). The group renders even with no unlocks, and without a note. If no catalog is provided for
 *   the slug, the group falls back to showing recorded unlocks only, followed by a note explaining
 *   where the full list lives.
 *
 * Headings read `<title> — N of M unlocked` whenever the full list is known (spine mode for site
 * types and for games with a catalog), else `<title> — N unlocked`.
 *
 * `gameSlugs` narrows the "game" type to the listed games — a game's own play page boards that
 * one game. Left out, every game in GAMES is considered.
 *
 * The heading level is the page's to choose: a board sitting directly under a page's `h1` must ask
 * for `h2` to avoid skipping a level; under an `h2` section header — `/profile/`, `/games/` and a
 * game's play page — the default `h3` is right.
 *
 * `linkHeadings` (default false) makes a game's title in its heading a link to the game's play
 * page and the word FortKnight a link to the planner's Overview. The profile's board asks for it;
 * a game's own play page must not, since its heading would link to the page it is on.
 *
 * @param {{ types?: string[], includeLocked?: boolean, includeDescriptions?: boolean, gameCatalogs?: import("./games-catalog.js").GameCatalog[], gameSlugs?: string[], headingLevel?: number, linkHeadings?: boolean }} [options]
 */
export function renderAchievementsBoard(
  container,
  {
    types = [...ACHIEVEMENT_TYPES],
    includeLocked = false,
    includeDescriptions = false,
    // The cast is for the type checker reading this untyped module from a page: a bare `[]`
    // default is inferred as never[], and every page would then be refused its catalogs.
    gameCatalogs = /** @type {import("./games-catalog.js").GameCatalog[]} */ ([]),
    gameSlugs = /** @type {string[] | undefined} */ (undefined),
    headingLevel = 3,
    linkHeadings = false,
  } = {}
) {
  const wanted = new Set(types);
  container.textContent = "";
  let rendered = false;
  let unlockedCount = 0;
  let totalCount = 0;

  const renderGroup = (heading, rows, note = null, fullListKnown = false, href = null) => {
    if (!rows.length) return;
    const headingElement = document.createElement(`h${headingLevel}`);
    const unlockedGroupCount = rows.filter((row) => !row.locked).length;
    const count = fullListKnown
      ? `${unlockedGroupCount} of ${rows.length} unlocked`
      : `${unlockedGroupCount} unlocked`;
    if (linkHeadings && href) {
      const link = document.createElement("a");
      link.className = "heading-link";
      link.href = href;
      link.textContent = heading;
      const countElement = document.createElement("span");
      countElement.textContent = ` — ${count}`;
      headingElement.append(link, countElement);
    } else {
      headingElement.textContent = `${heading} — ${count}`;
    }
    const list = document.createElement("ul");
    list.className = "achievement-list";
    for (const row of rows) {
      const item = document.createElement("li");
      const parts = [row.title];
      if (row.description) parts.push(row.description);
      if (row.unlockedAt) parts.push(row.unlockedAt.toLocaleDateString());
      if (row.locked) {
        parts.push("Locked");
        item.className = "achievement-locked";
      }
      item.textContent = parts.join(" — ");
      list.append(item);
    }
    container.append(headingElement, list);
    if (note) {
      const noteElement = document.createElement("p");
      noteElement.className = "achievement-note";
      noteElement.textContent = note;
      container.append(noteElement);
    }
    rendered = true;
    unlockedCount += unlockedGroupCount;
    totalCount += rows.length;
  };

  const wantsSite = wanted.has("insiculous") || wanted.has("fortknight");
  const siteUnlocks = wantsSite ? loadSiteAchievements() : [];
  for (const type of ACHIEVEMENT_TYPES) {
    if (!wanted.has(type)) continue;
    if (type === "game") {
      const catalogsBySlug = new Map(gameCatalogs.map((catalog) => [catalog.slug, catalog]));
      for (const { slug, title: defaultTitle } of GAMES) {
        if (gameSlugs && !gameSlugs.includes(slug)) continue;
        const catalog = catalogsBySlug.get(slug);
        const unlocks = loadGameUnlocks(slug);
        const title = catalog?.title || defaultTitle;
        const playPage = `/games/${slug}/`;

        if (!catalog) {
          if (!unlocks.length) continue;
          renderGroup(
            title,
            unlocks.map((unlock) => ({
              title: achievementTitleFromId(unlock.id),
              unlockedAt: unlock.unlockedAt,
            })),
            includeLocked
              ? "The full achievement list lives in the game — this board only sees what this browser has unlocked."
              : null,
            false,
            playPage
          );
        } else if (!includeLocked) {
          if (!unlocks.length) continue;
          const catalogEntriesById = new Map(
            catalog.achievements.map((achievement) => [achievement.id, achievement])
          );
          renderGroup(
            title,
            unlocks.map((unlock) => {
              const catalogEntry = catalogEntriesById.get(unlock.id);
              return {
                title: catalogEntry ? catalogEntry.name : achievementTitleFromId(unlock.id),
                description: includeDescriptions && catalogEntry ? catalogEntry.description : "",
                unlockedAt: unlock.unlockedAt,
              };
            }),
            null,
            false,
            playPage
          );
        } else {
          const catalogEntriesById = new Map(
            catalog.achievements.map((achievement) => [achievement.id, achievement])
          );
          const unlockedIds = new Set();
          const unlockedRows = unlocks.map((unlock) => {
            unlockedIds.add(unlock.id);
            const catalogEntry = catalogEntriesById.get(unlock.id);
            return {
              title: catalogEntry ? catalogEntry.name : achievementTitleFromId(unlock.id),
              description: catalogEntry ? catalogEntry.description : "",
              unlockedAt: unlock.unlockedAt,
            };
          });

          const lockedRows = catalog.achievements
            .filter((achievement) => !unlockedIds.has(achievement.id))
            .map((achievement) => ({
              title: achievement.hidden ? "Hidden achievement" : achievement.name,
              description: achievement.hidden ? "Unlock it to see what it is." : achievement.description,
              locked: true,
            }));

          const rows = [...unlockedRows, ...lockedRows];
          renderGroup(title, rows, null, true, playPage);
        }
      }
    } else {
      const heading = type === "fortknight" ? "FortKnight" : "Be Insiculous";
      const href = type === "fortknight" ? "/fortknight/" : null;
      const unlocked = siteUnlocks.filter((unlock) => unlock.type === type);
      if (includeLocked) {
        const unlockedIds = new Set(unlocked.map((unlock) => unlock.id));
        const rows = [
          ...unlocked.map((unlock) => ({
            title: unlock.title,
            description: unlock.description,
            unlockedAt: unlock.unlockedAt,
          })),
          ...ACHIEVEMENTS.filter(
            (achievement) => achievement.type === type && !unlockedIds.has(achievement.id)
          ).map((achievement) => ({
            title: achievement.title,
            description: achievement.description,
            locked: true,
          })),
        ];
        renderGroup(heading, rows, null, true, href);
      } else {
        renderGroup(
          heading,
          unlocked.map((unlock) => ({ title: unlock.title, description: includeDescriptions ? unlock.description : "", unlockedAt: unlock.unlockedAt })),
          null,
          false,
          href
        );
      }
    }
  }
  return { rendered, unlockedCount, totalCount };
}
