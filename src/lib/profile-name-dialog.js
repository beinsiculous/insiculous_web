// The one place a profile gets named: an in-page dialog with a Regenerate button, used by every save
// and every create. It replaces the native prompt(), which could carry neither a Regenerate button nor
// an honest set of buttons — after a save the profile is already written, so a "Cancel" there cancelled
// nothing. This is the repo's only <dialog>; showModal() brings the focus trap, Escape and focus restore,
// so there is no focus management to get wrong (the rule AccessibilityControls.astro:8-9 states).
//
// Styles live in BOTH src/styles/global.css (the studio pages — any of them can open this via the
// first-achievement prompt in src/lib/achievements.js) and src/styles/faces.css (the face pages),
// under the same class names — those two files are deliberately not shared.
import { parsePlayerCode, suggestPlayerCode } from "./shared/player-code.js";
import { unusedProfileName } from "./shared/profile-names.js";
import { withProfilesLock } from "./shared/profiles-lock.js";

let dialog = null; // built once, on first use
let pending = null; // the in-flight ask, so a double-click cannot call showModal() on an open dialog

/** Build the dialog once and hand back its parts. Ids are its own; nothing on any page uses them. */
function buildDialog() {
  const element = document.createElement("dialog");
  element.className = "name-dialog";
  element.setAttribute("aria-labelledby", "nameDialogTitle");
  // A heading, not an <h1>: postbuild-check allows exactly one <h1> per page and the page owns it.
  element.innerHTML = `
    <form class="name-dialog-form" method="post">
      <h2 id="nameDialogTitle"></h2>
      <label class="inline-field">Name <input type="text" id="nameDialogInput" autocomplete="off" required /></label>
      <label class="inline-field" id="nameDialogCodeField">Code <input type="text" id="nameDialogCode" autocomplete="off" autocapitalize="characters" aria-describedby="nameDialogCodeHint" /></label>
      <p class="muted" id="nameDialogCodeHint">1 to 3 letters or numbers. It names you in every game, and anyone playing with you sees it.</p>
      <fieldset class="name-dialog-pictures" id="nameDialogPictures">
        <legend>Profile picture</legend>
        <div class="name-dialog-picture-choices"></div>
        <button type="button" class="name-dialog-regenerate-picture">Regenerate picture</button>
        <span class="muted" id="nameDialogPictureStatus" role="status"></span>
      </fieldset>
      <p class="muted name-dialog-error" id="nameDialogError" role="status" aria-live="polite"></p>
      <div class="button-row">
        <button type="button" class="name-dialog-cancel">Cancel</button>
        <button type="button" class="name-dialog-regenerate">Regenerate</button>
        <button type="submit" class="name-dialog-confirm"></button>
      </div>
    </form>`;
  document.body.appendChild(element);
  return element;
}

/** The pictures a new profile can be given, which the page's layout wrote for this dialog
 *  (src/components/ProfilePictureChoices.astro), each with its image. A page without them offers none. */
function readPictureChoices() {
  try {
    const choices = JSON.parse(document.getElementById("profilePictureChoices")?.textContent ?? "[]");
    return choices.map((choice) => ({ ...choice, image: Object.assign(new Image(48, 48), { src: choice.picture, alt: "" }) }));
  } catch {
    return [];
  }
}

// Read as the page opens, and the same images shown every time. The dialog also opens while a
// household's file is being read on Slabs to keep, where the page asks the network for nothing
// (scripts/offline-check.mjs), so it cannot be the dialog's opening that fetches them.
const pictureChoices = typeof document === "undefined" ? [] : readPictureChoices();

/** One radio of the picture choices, checked when it is `chosen`. */
function pictureChoice({ slug, title, image }, chosen) {
  const label = document.createElement("label");
  const radio = Object.assign(document.createElement("input"), { type: "radio", name: "nameDialogPicture", value: slug, checked: slug === chosen });
  label.append(radio);
  if (image) label.append(image);
  label.append(title);
  return label;
}

/** Ask for a profile name, and commit it from inside the dialog. Resolves to the chosen name, or null
 *  when the person dismissed it with Escape (there is no backdrop dismissal: a native <dialog> does not
 *  close on backdrop click, and adding it would throw away a typed name on a stray drag-select).
 *
 *  `commit(name)` does the read-modify-write and may throw — its message is shown and the dialog stays
 *  open so the name can be fixed or rerolled. It runs inside the profiles lock, and it MUST call
 *  loadSettingsToChange() itself: the dialog can sit open for minutes, so anything read before it opened
 *  may be stale and must never be written back (another tab may have saved meanwhile).
 *
 *  `takenIds` is what Regenerate avoids — every id the commit would reject, the active one included.
 *  `takenCodes`, when given, asks for the player's code too: `commit` gets it as its second argument.
 *  They are the codes a suggestion avoids. Two profiles may share one; two people in a match may not.
 *  `withPicture` asks for a profile picture too, where the page has any to offer: `commit` gets the
 *  slug of the game whose look it is, or null for none, as its third argument.
 *  `canCancel` false = the thing being named already exists, so there is nothing to cancel.
 *
 *  The typed lines below are what the TypeScript-checked callers (the studio pages) compile
 *  against: without them `takenIds`' `= []` default infers never[] and `commit`'s argument is
 *  implicit any. (Do not write the tag name with its @ in prose here — a mid-comment tag token
 *  makes the parser drop the whole block.)
 *  @param {object} options
 *  @param {string} options.title
 *  @param {string} [options.name]
 *  @param {string[]} [options.takenIds]
 *  @param {string} [options.confirmLabel]
 *  @param {boolean} [options.canCancel]
 *  @param {string[]} [options.takenCodes]
 *  @param {boolean} [options.withPicture]
 *  @param {(typedName: string, code: string, picture: string | null) => (string | null | undefined)} options.commit
 */
export function askProfileName({ title, name, takenIds = [], confirmLabel = "Save name", canCancel = false, takenCodes, withPicture = false, commit }) {
  if (pending) return pending; // a second ask while one is open joins it rather than throwing InvalidStateError
  dialog = dialog || buildDialog();
  const form = dialog.querySelector("form");
  const input = dialog.querySelector("#nameDialogInput");
  const codeInput = dialog.querySelector("#nameDialogCode");
  const error = dialog.querySelector("#nameDialogError");
  const cancelButton = dialog.querySelector(".name-dialog-cancel");
  const regenerateButton = dialog.querySelector(".name-dialog-regenerate");
  const confirmButton = dialog.querySelector(".name-dialog-confirm");

  dialog.querySelector("#nameDialogTitle").textContent = title;
  confirmButton.textContent = confirmLabel;
  cancelButton.hidden = !canCancel;
  input.value = name || "";
  error.textContent = "";
  const asksForCode = takenCodes !== undefined;
  for (const id of ["nameDialogCodeField", "nameDialogCodeHint"]) dialog.querySelector(`#${id}`).hidden = !asksForCode;
  codeInput.required = asksForCode;
  let suggestedCode = ""; // follows the name until the person types a code of their own
  const suggestCode = () => {
    if (!asksForCode || codeInput.value !== suggestedCode) return;
    suggestedCode = suggestPlayerCode(input.value, takenCodes);
    codeInput.value = suggestedCode;
  };
  codeInput.value = "";
  suggestCode();

  const pictures = withPicture ? pictureChoices : [];
  const pictureField = dialog.querySelector("#nameDialogPictures");
  const pictureList = dialog.querySelector(".name-dialog-picture-choices");
  const pictureStatus = dialog.querySelector("#nameDialogPictureStatus");
  const regeneratePictureButton = dialog.querySelector(".name-dialog-regenerate-picture");
  const chosenPicture = () => pictureList.querySelector("input:checked")?.value || null;
  pictureField.hidden = pictures.length === 0;
  pictureStatus.textContent = "";
  pictureList.replaceChildren(...[{ slug: "", title: "None", image: null }, ...pictures].map((choice) => pictureChoice(choice, "")));

  pending = new Promise((resolve) => {
    let chosen = null; // set by a commit that went through; anything else is a dismissal

    let isSaving = false; // a dialog closed now would report a dismissal of a name about to be saved

    const onSubmit = async (event) => {
      event.preventDefault();
      if (isSaving) return;
      error.textContent = "";
      const code = asksForCode ? parsePlayerCode(codeInput.value) : "";
      if (code === null) {
        error.textContent = "A code is 1 to 3 letters or numbers.";
        codeInput.focus();
        return;
      }
      isSaving = true;
      try {
        chosen = await withProfilesLock(() => commit(input.value, code, chosenPicture()) ?? input.value.trim());
      } catch (problem) {
        error.textContent = problem.message; // stay open: without a Cancel button, closing here is a dead end
        input.focus();
        return;
      } finally {
        isSaving = false;
      }
      dialog.close();
    };
    const onCancel = () => {
      if (!isSaving) dialog.close();
    };
    const onEscape = (event) => {
      if (isSaving) event.preventDefault();
    };
    const onRegenerate = () => {
      input.value = unusedProfileName(takenIds);
      suggestCode();
      error.textContent = "";
      input.focus();
    };
    const onRegeneratePicture = () => {
      const others = pictures.filter(({ slug }) => slug !== chosenPicture());
      const rolled = others[Math.floor(Math.random() * others.length)];
      pictureList.querySelector(`input[value="${rolled.slug}"]`).checked = true;
      pictureStatus.textContent = `${rolled.title}.`;
    };
    const onClose = () => {
      regeneratePictureButton.removeEventListener("click", onRegeneratePicture);
      form.removeEventListener("submit", onSubmit);
      input.removeEventListener("input", suggestCode);
      cancelButton.removeEventListener("click", onCancel);
      regenerateButton.removeEventListener("click", onRegenerate);
      dialog.removeEventListener("cancel", onEscape);
      dialog.removeEventListener("close", onClose);
      pending = null;
      resolve(chosen);
    };

    regeneratePictureButton.addEventListener("click", onRegeneratePicture);
    form.addEventListener("submit", onSubmit);
    input.addEventListener("input", suggestCode);
    cancelButton.addEventListener("click", onCancel);
    regenerateButton.addEventListener("click", onRegenerate);
    dialog.addEventListener("cancel", onEscape);
    dialog.addEventListener("close", onClose);
    dialog.showModal();
    input.focus();
    input.select();
  });
  return pending;
}
