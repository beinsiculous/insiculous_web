// What a page that draws the saved slab, or a knight's saved keep, says above it, and the two
// buttons that settle the saved changes as the Slabs and Keeps panel of the profile page does: one accepts
// them, so the saved slab becomes the profile's slab or the saved keep its keep, and one deletes them.
import { deleteSavedKeepChanges, makeSavedKeepTheProfiles } from "./saved-keep.js";
import { deleteSavedChanges, makeSavedSlabTheProfiles } from "./saved-slab.js";
import { savedChangesSentence } from "./saved-view.js";

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, hiddenRest) {
  const node = element("button", "", label);
  node.type = "button";
  node.appendChild(element("span", "visually-hidden", hiddenRest));
  return node;
}

/** A sentence the page moves focus to, so that it is read out where a region filled before it
 *  was shown would not be. */
function saidAloud(className, text) {
  const node = element("p", className, text);
  node.setAttribute("role", "status");
  node.tabIndex = -1;
  return node;
}

const BECAME_OF_THE_FORT = {
  remade: " The profile’s keep was made again from it.",
  left: " The profile’s keep was left as it is, because the slab does not make it; the Profile page lists what the slab makes.",
  none: "",
};

/** The two actions by what the changes are saved over. */
const SETTLING = {
  slab: { make: makeSavedSlabTheProfiles, remove: deleteSavedChanges },
  keep: { make: makeSavedKeepTheProfiles, remove: deleteSavedKeepChanges },
};

/** `{ buttons, note, focus }` for a page drawing the saved changes of `profileId`. `saved` is
 *  what keepWithSavedChanges resolved, or null with nothing saved. `buttons` is a row of **Accept
 *  changes** and **Delete all changes**, or null with nothing saved; `note` what the page says of
 *  the saved changes, or null with nothing to say; `focus()` moves focus to what was just said,
 *  once the page has put `note` in the document.
 *
 *  A press that settles the changes calls `redraw(sentence)`: the page draws itself again from
 *  what is stored, in place and with no request, and passes the sentence back here as `settled`. */
export function savedChangesBar(profileId, saved, { settled = null, redraw }) {
  if (saved === null) {
    if (settled === null) return { buttons: null, note: null, focus: () => {} };
    const said = saidAloud("saved-change-note muted", settled);
    return { buttons: null, note: said, focus: () => said.focus() };
  }
  const { count, texts, of } = saved;
  const note = element("div", "saved-change-note");
  // In the document while empty, so that a refusal written into it is a change a screen reader hears.
  const status = saidAloud("muted", settled ?? "");
  note.append(element("p", "saved-change", savedChangesSentence(count, of)), status);

  const accept = button("Accept changes", `: make the saved ${of} the profile’s ${of}`);
  const remove = button("Delete all changes", ` saved on this site, and keep the profile’s ${of} as it is`);
  // One press at a time, and none after one that worked: the page is about to be drawn again.
  let isBusy = false;
  const refuse = (reason) => {
    isBusy = false;
    status.textContent = reason;
    status.focus();
  };
  accept.addEventListener("click", async () => {
    if (isBusy) return;
    isBusy = true;
    let result;
    try {
      result = await SETTLING[of].make(profileId, texts);
    } catch {
      result = { ok: false, reason: `The saved ${of} could not be read, so it was not made the profile’s.` };
    }
    if (result.ok) redraw(`The changes were accepted: the saved ${of} is now the profile’s ${of}.${BECAME_OF_THE_FORT[result.stored] ?? ""}`);
    else refuse(result.reason);
  });
  remove.addEventListener("click", () => {
    if (isBusy) return;
    if (!confirm(`Delete ${count === 1 ? "the change" : "every change"} saved on this site for profile ${profileId}? The profile’s ${of} stays as it is.`)) return;
    isBusy = true;
    const result = SETTLING[of].remove(profileId, texts);
    if (result.ok) redraw(`The saved changes were deleted. The profile’s ${of} is as it was.`);
    else refuse(result.reason);
  });
  const buttons = element("div", "button-row saved-changes-buttons");
  buttons.append(accept, remove);
  return { buttons, note, focus: () => { if (settled !== null) status.focus(); } };
}

/** A page restored from the browser's back-forward cache shows the changes as they were when it
 *  was left, so it is loaded again. */
export function reloadWhenRestored() {
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
}
