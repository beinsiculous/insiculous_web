// The Moss panel of the Profile page: what the profile's moss holds in one line, and the buttons that
// download it, load another in its place, reset the fortnight and delete it.
//
// Its nodes are made once and set true where they stand, so a change made in another tab takes the focus
// from nobody. Only Reset fortnight is made again: it is the fortnight pages' own button (moss-view.js),
// and belongs to one drawing of a keep.
import { downloadFile, mossFileName } from "../download.js";
import { planFortnight } from "../keeps/fortnight-plan.js";
import { rowButton } from "../keeps/keep-rows.js";
import { element } from "../keeps/keep-view.js";
import { loadSettings, profileIds } from "../shared/user-settings.js";
import { askThenWrite } from "./moss-dialog.js";
import { CHANGED_SINCE_ASKED, MOSS_CHANGED_EVENT, changeMoss, deleteMoss, mossKey, storedMoss, storedMossText } from "./moss-store.js";
import { UNREADABLE, mossOnPage } from "./moss-view.js";
import { KIND_OF_TAB, countsOf, readMossText } from "./moss.js";

/** How much of `moss` the fortnight's pages draw from `keep`: `checked`, the checks whose rows are still
 *  there and the temporary ones that are done, and `temporary`, done or not. */
export function countsDrawn(keep, moss, now = new Date()) {
  const plan = planFortnight(keep, now, moss);
  const checkedRows = Object.keys(KIND_OF_TAB).flatMap((tab) => plan.listOfAll(tab)).filter((entry) => entry.kind === "row" && entry.isChecked);
  return { checked: checkedRows.length + moss.temporary.filter((item) => item.done).length, temporary: moss.temporary.length };
}

const inWords = ({ checked, temporary }) => `${checked} checked · ${temporary} temporary`;

/** The panel's line about what storedMoss answered. `drawnKeep` is the keep the pages draw, or null. */
function lineOf(stored, profileId, drawnKeep) {
  if (stored.none) return `Profile ${profileId} has no moss: nothing is checked off, and there are no temporary tasks or events.`;
  if (stored.unreadable) return UNREADABLE;
  if (drawnKeep === null) return `${inWords(countsOf(stored.moss))}. This counts what is stored, because the profile has no keep this site can draw it on.`;
  return inWords(countsDrawn(drawnKeep, stored.moss));
}

/** Draw the panel in `container`, under `heading`, which takes the focus when the button pressed is gone.
 *  `status` is where whatever is done or refused is said, once.
 *
 *  Returns `{ show }`. `show({ profileId, keep, drawnKeep })` has it be about a profile: `keep` is the one
 *  the profile holds, which names the file, and `drawnKeep` the one the fortnight's pages draw, with the
 *  changes saved on the site in it. Both are null for a profile with none that reads. */
export function mossPanel({ heading, container, status }) {
  let shown = null;
  let controller = null;

  const holds = element("p");
  holds.id = "mossHolds";
  const download = rowButton("Download", "the moss", downloadIt);
  const loadLabel = element("label", "button secondary", "Load a moss file");
  const loadInput = element("input");
  loadInput.type = "file";
  loadInput.id = "loadMossInput";
  loadInput.accept = "application/json,.json";
  loadLabel.htmlFor = loadInput.id;
  loadInput.addEventListener("change", loadOne);
  const resetPlace = element("span");
  const remove = rowButton("Delete", "the moss", askToDelete);
  const actions = element("div", "button-row");
  actions.id = "mossActions";
  actions.append(download, loadLabel, loadInput, resetPlace, remove);

  const isOutOfSight = (node) => node.closest("[hidden]") !== null;

  /** Set the line and which buttons there are from storage. */
  function refresh() {
    if (shown === null) return;
    const { profileId, drawnKeep } = shown;
    const focused = document.activeElement;
    const stored = storedMoss(profileId);
    holds.textContent = lineOf(stored, profileId, drawnKeep);
    download.hidden = stored.none === true;
    remove.hidden = stored.none === true;
    resetPlace.hidden = stored.unreadable === true;
    // A moss is written only onto a saved profile.
    const isSaved = profileIds(loadSettings()).includes(profileId);
    loadLabel.hidden = !isSaved;
    loadInput.hidden = !isSaved;
    if (container.contains(focused) && isOutOfSight(focused)) heading.focus();
  }

  function drawReset() {
    const { profileId, drawnKeep } = shown;
    const hadFocus = resetPlace.contains(document.activeElement);
    if (drawnKeep === null) {
      controller?.stop();
      controller = null;
      resetPlace.replaceChildren();
      if (hadFocus) heading.focus();
      return;
    }
    const plan = planFortnight(drawnKeep, new Date(), storedMoss(profileId).moss);
    controller = mossOnPage({ profileId, plan, status, redraw: drawReset, previous: controller });
    const reset = controller.resetButton("fortnight");
    resetPlace.replaceChildren(reset);
    if (hadFocus) reset.focus();
  }

  /** After a pop-up: the focus goes back to what opened it, or to the heading when that is gone. */
  function putFocusBack(opener) {
    (isOutOfSight(opener) ? heading : opener).focus();
  }

  function downloadIt() {
    const { profileId, keep } = shown;
    const text = storedMossText(profileId);
    if (text === null) return refresh();
    const name = mossFileName(keep, profileId);
    downloadFile(name, [text], "application/json");
    status.textContent = `The moss was downloaded as ${name}.`;
  }

  async function loadOne() {
    const chosen = loadInput.files?.[0];
    if (!chosen) return;
    const { profileId } = shown;
    let read;
    try {
      read = readMossText(await chosen.text());
    } catch {
      read = { ok: false, reason: "That file could not be read." };
    }
    // Cleared so that choosing the same file again is still a change.
    loadInput.value = "";
    if (!read.ok) {
      status.textContent = `${read.reason} The moss of profile ${profileId} was left as it was.`;
      return;
    }
    // Another tab may check something off while the pop-up waits: that is not what it asked about.
    const listedText = storedMossText(profileId);
    const isLost = listedText === null ? "" : " What that moss holds now is gone unless you downloaded it first.";
    const replaces = element("p", null, `${chosen.name} holds ${inWords(countsOf(read.moss))}. It replaces the moss of profile ${profileId}, and nothing is merged.${isLost}`);
    replaces.id = "mossReplaces";
    const wasLoaded = await askThenWrite({
      title: "Replace the moss?",
      content: [replaces],
      describedBy: replaces,
      confirmLabel: "Replace",
      write: () => changeMoss(profileId, () => (storedMossText(profileId) === listedText ? read.moss : { refusal: CHANGED_SINCE_ASKED }), { overUnreadable: true }),
    });
    putFocusBack(loadInput);
    if (wasLoaded) status.textContent = `The moss of profile ${profileId} is now the one from ${chosen.name}.`;
  }

  async function askToDelete() {
    const { profileId } = shown;
    const sentence = element("p", null, `The moss of profile ${profileId} is deleted from this device: what is checked off, and every temporary task and event. It is gone unless you downloaded it first.`);
    sentence.id = "mossDeletes";
    const listedText = storedMossText(profileId);
    const wasDeleted = await askThenWrite({
      title: "Delete the moss?",
      content: [sentence],
      describedBy: sentence,
      confirmLabel: "Delete",
      write: () => deleteMoss(profileId, { listedText }),
    });
    putFocusBack(remove);
    if (wasDeleted) status.textContent = `The moss of profile ${profileId} was deleted.`;
  }

  document.addEventListener(MOSS_CHANGED_EVENT, refresh);
  window.addEventListener("storage", (event) => {
    // A null key is the whole of storage cleared.
    if (event.key === null || (shown !== null && event.key === mossKey(shown.profileId))) refresh();
  });
  // A page the browser kept while another was open heard nothing of what that one changed.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted || shown === null) return;
    drawReset();
    refresh();
  });

  return {
    show(profile) {
      shown = profile;
      if (!actions.isConnected) container.replaceChildren(holds, actions);
      drawReset();
      refresh();
    },
  };
}
