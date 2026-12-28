import { gameAchievementProgress } from "./achievements.js";
import { GAMES, displayableDate, prettifyIdentifier } from "./games-saves.js";
import { hasUnreadableGameScores, loadGameScores } from "./games-scores.js";

function emptyScoreText(slug) {
  return hasUnreadableGameScores(slug)
    ? "Some saved scores use an unreadable or newer format and are not shown."
    : "No high scores recorded on this device.";
}

export function renderHighScores(container, slug) {
  container.textContent = "";
  const modes = loadGameScores(slug);
  if (!modes.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = emptyScoreText(slug);
    container.append(empty);
    return;
  }
  const list = document.createElement("ul");
  list.className = "high-scores";
  for (const { mode, entries } of modes) {
    const best = entries[0];
    const item = document.createElement("li");
    const recordedAt = displayableDate(best.at);
    const date = recordedAt ? recordedAt.toLocaleDateString() : null;
    item.textContent = `${prettifyIdentifier(mode)} — ${best.score.toLocaleString()}${date ? ` — ${date}` : ""}`;
    list.append(item);
  }
  container.append(list);
}

/** One row for each game. `addToRow(section, slug)` adds what a page has of its own to a game's
 *  row, after the words. */
export function renderGameProgress(container, catalogs, addToRow = () => {}) {
  container.textContent = "";
  const catalogsBySlug = new Map(catalogs.map((catalog) => [catalog.slug, catalog]));
  for (const { slug, title } of GAMES) {
    const section = document.createElement("section");
    section.className = "game-progress-row";
    const heading = document.createElement("h3");
    const playLink = document.createElement("a");
    playLink.className = "heading-link";
    playLink.href = `/games/${slug}/`;
    playLink.textContent = title;
    heading.append(playLink);
    const achievementLine = document.createElement("p");
    const catalog = catalogsBySlug.get(slug);
    if (catalog) {
      const { unlockedCount, totalCount } = gameAchievementProgress(catalog);
      achievementLine.textContent = `${unlockedCount} of ${totalCount} achievements unlocked`;
    } else {
      achievementLine.textContent = "No achievement manifest available.";
    }
    const scores = document.createElement("div");
    scores.className = "game-progress-scores";
    renderHighScores(scores, slug);
    const words = document.createElement("div");
    words.className = "game-progress-words";
    words.append(heading, achievementLine, scores);
    section.append(words);
    addToRow(section, slug);
    container.append(section);
  }
}
