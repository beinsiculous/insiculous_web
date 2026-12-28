// The pop-up that asks before a profile is deleted (delete-profile.js does the deleting).
//
// A native <dialog> opened with showModal(), like the site's others: it brings the focus trap,
// Escape and the return of focus. It wears the frame of the profile-name dialog and the tick box of
// the pop-ups about changes (.name-dialog and .changes-dialog in src/styles/global.css). Cancel has
// the focus when it opens and no button submits, so Enter in the tick box deletes nothing.

/** What the browser's shared data does, in the words of each answer to the tick box. */
function sharedDataSentence({ keepGameProgress, otherProfileCount, carriesPlayer, canSeeOpenPages }) {
  if (keepGameProgress) {
    const kept = "The achievements, the high scores, the games’ settings and the game-editor projects stay in this browser.";
    return carriesPlayer ? `${kept} The player’s code, color, looks and picture are kept on a new profile with a new name.` : kept;
  }
  const gone = "The achievements, the high scores, the games’ settings, the game-editor projects and the display preferences in this browser are deleted too.";
  const shared = otherProfileCount === 0 ? "" : ` They are shared, so the ${otherProfileCount === 1 ? "other profile" : `${otherProfileCount} other profiles`} saved here ${otherProfileCount === 1 ? "loses" : "lose"} them as well.`;
  // A page left open would save what it holds straight back, and this browser cannot stop on one.
  const closeFirst = canSeeOpenPages ? "" : " Close every game and game-editor page open in this browser first: this browser cannot tell whether one is open, and an open one saves its progress back.";
  return `${gone}${shared}${closeFirst}`;
}

/** Ask whether to delete the profile `profileId`. `otherProfileCount` is how many other profiles
 *  are saved on the device, `hasPlayer` whether this one has a code, a color, a look or a picture, and
 *  `canSeeOpenPages` whether the browser can tell that a game or an editor page is open.
 *  Resolves `{ keepGameProgress }` when Delete profile is pressed, or null when the dialog is
 *  cancelled, by its button or by Escape. */
export function askToDeleteProfile({ profileId, otherProfileCount, hasPlayer, canSeeOpenPages }) {
  const dialog = document.createElement("dialog");
  dialog.className = "name-dialog changes-dialog";
  dialog.setAttribute("aria-labelledby", "deleteProfileDialogTitle");
  dialog.setAttribute("aria-describedby", "deleteProfileDialogWarning");
  const form = document.createElement("form");
  form.className = "name-dialog-form";
  form.method = "dialog";
  form.addEventListener("submit", (event) => event.preventDefault());

  const paragraph = (text) => {
    const node = document.createElement("p");
    node.textContent = text;
    return node;
  };
  // An h2: the page owns the document's one h1.
  const heading = document.createElement("h2");
  heading.id = "deleteProfileDialogTitle";
  heading.textContent = `Delete profile ${profileId}?`;
  const whatGoes = paragraph(`This deletes the profile ${profileId} from this device: its name, its player, its slab, its keep or fort, and the changes saved to either on this site.`);
  const warning = paragraph("This cannot be undone. Unless you downloaded this profile before, it is gone forever: this site holds no copy of it.");
  warning.id = "deleteProfileDialogWarning";
  const emphasis = document.createElement("strong");
  emphasis.textContent = warning.textContent;
  warning.replaceChildren(emphasis);

  const choice = document.createElement("label");
  choice.className = "changes-dialog-choice";
  const tickBox = document.createElement("input");
  tickBox.type = "checkbox";
  tickBox.id = "deleteProfileKeepGameProgress";
  tickBox.setAttribute("aria-describedby", "deleteProfileDialogShared");
  const choiceWords = document.createElement("span");
  choiceWords.textContent = "Save game progress";
  choice.append(tickBox, choiceWords);
  const shared = paragraph("");
  shared.id = "deleteProfileDialogShared";
  // Said again when the tick box changes what it says.
  shared.setAttribute("role", "status");
  const sayShared = () => {
    shared.textContent = sharedDataSentence({
      keepGameProgress: tickBox.checked,
      otherProfileCount,
      carriesPlayer: hasPlayer && otherProfileCount === 0,
      canSeeOpenPages,
    });
  };
  tickBox.addEventListener("change", sayShared);
  sayShared();

  const buttons = document.createElement("div");
  buttons.className = "button-row";
  const button = (label) => {
    const node = document.createElement("button");
    node.type = "button";
    node.textContent = label;
    return node;
  };
  const cancel = button("Cancel");
  cancel.autofocus = true;
  const confirm = button("Delete profile");
  buttons.append(cancel, confirm);

  form.append(heading, whatGoes, choice, shared, warning, buttons);
  dialog.appendChild(form);
  document.body.appendChild(dialog);

  return new Promise((resolve) => {
    let answer = null;
    cancel.addEventListener("click", () => dialog.close());
    confirm.addEventListener("click", () => {
      answer = { keepGameProgress: tickBox.checked };
      dialog.close();
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(answer);
    }, { once: true });
    dialog.showModal();
  });
}
