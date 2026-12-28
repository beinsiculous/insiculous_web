// "Who are you?" on /join/: asks a guest for whatever their profile lacks before they take a seat,
// and for other letters when someone in the room has theirs. Everything is filled in already, so the
// big button alone is an answer.
import { savePlayer } from '../save-player.js';
import { parsePlayerCode, playerOf, suggestPlayerCode } from '../shared/player-code.js';
import { activeWeights, loadSettings, takenPlayerCodes } from '../shared/user-settings.js';

/** `gameSlugs` are the games with looks to choose, each built into the page as `[data-look-of]`.
 *  @param {any} root
 *  @param {{ gameSlugs?: string[], save?: typeof savePlayer, load?: typeof loadSettings }} [options] */
export function mountJoinPlayer(root, { gameSlugs = [], save = savePlayer, load = loadSettings } = {}) {
  const panel = root.querySelector('#player-panel');
  const form = root.querySelector('#player-form');
  const heading = root.querySelector('#player-heading');
  const message = root.querySelector('#player-message');
  const problem = root.querySelector('#player-problem');
  const codeField = root.querySelector('#player-code-field');
  const codeInput = root.querySelector('#player-code');
  const colors = root.querySelector('#player-colors');
  const looks = [...root.querySelectorAll('[data-look-of]')];
  const checked = (group) => group?.querySelector('input:checked')?.value;
  /** The question on screen: what it asks for, and where its answer goes. */
  let question = null;
  /** Letters this room has turned down since they came to join. */
  const refusedCodes = new Set();

  function close(answer) {
    const { resolve } = question;
    question = null;
    panel.hidden = true;
    resolve(answer);
  }

  /** Ask for the fields in `missing`. Resolves to the whole player, or null when they go back.
   *  `confirm` is waited for before the answer goes anywhere. */
  function ask({ player, missing, gameSlug, text, taken = [], confirm = async () => {} }) {
    if (question) close(null);
    const settings = load();
    const look = looks.find((group) => group.dataset.lookOf === gameSlug);
    codeField.hidden = !missing.includes('code');
    colors.hidden = !missing.includes('color');
    for (const group of looks) group.hidden = group !== look || !missing.includes('look');
    codeInput.value = suggestPlayerCode(player.profileId, [...takenPlayerCodes(settings), ...taken]);
    message.textContent = text;
    problem.textContent = '';
    panel.hidden = false;
    heading.focus();
    return new Promise((resolve) => {
      question = { resolve, player, missing, look, taken, confirm };
    });
  }

  /** Onto the profile they joined with, whichever is active by now. */
  async function keep(profileId, chosen) {
    try {
      await save({ profileId, ...chosen });
    } catch {
      // A browser that keeps nothing still lets them play. They are asked again next time.
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!question || question.isSaving) return;
    const asked = question;
    const { player, missing, taken } = asked;
    const chosen = {};
    if (missing.includes('code')) {
      chosen.code = parsePlayerCode(codeInput.value);
      const isTaken = taken.includes(chosen.code);
      if (chosen.code === null || isTaken) {
        problem.textContent = isTaken ? 'Someone here has those letters. Pick others.' : 'Pick 1 to 3 letters or numbers.';
        codeInput.focus();
        return;
      }
    }
    if (missing.includes('color')) chosen.color = checked(colors);
    if (missing.includes('look')) chosen.look = { base: checked(asked.look), accessory: null };
    asked.isSaving = true;
    await asked.confirm(chosen);
    if (question === asked) close({ ...player, ...chosen });
  });

  root.querySelector('#player-back').addEventListener('click', () => {
    if (question) close(null);
  });

  return {
    /** Who the active profile is in `gameSlug`, asking for what it lacks. Null when they go back. */
    async introduce(gameSlug) {
      const settings = load();
      const saved = playerOf(activeWeights(settings));
      const player = { profileId: settings.activeWeightsId, code: saved.code, color: saved.color, look: saved.looks[gameSlug] };
      refusedCodes.clear();
      const missing = ['code', 'color', 'look'].filter((field) => (
        player[field] === undefined && (field !== 'look' || gameSlugs.includes(gameSlug))
      ));
      if (missing.length === 0) return player;
      return ask({
        player, missing, gameSlug, text: 'This is how your friends will see you.',
        confirm: (chosen) => keep(player.profileId, { ...chosen, gameSlug }),
      });
    },
    /** Other letters for `player`, whose own are taken in this room. They are saved once they are let in. */
    askForOtherCode(player) {
      refusedCodes.add(player.code);
      return ask({
        player, missing: ['code'], taken: [...refusedCodes],
        text: `Someone here is already ${player.code}. Pick other letters within a minute to keep your seat.`,
      });
    },
    /** The room let `player` in, so letters picked for it are worth keeping. */
    letIn({ profileId, code }) {
      if (refusedCodes.size > 0) void keep(profileId, { code });
      refusedCodes.clear();
    },
    cancel() {
      if (question) close(null);
    },
  };
}
