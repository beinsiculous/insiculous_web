// The pop-up every change of a moss that asks first is made in: a reset, an erase, and the form of a
// temporary task or event. It holds what it is given over Cancel and one button that writes.
import { button, buildDialog, opened } from "../keeps/changes-dialog.js";
import { element } from "../keeps/keep-view.js";

/** Open a pop-up and write when its last button is pressed. Resolves to whether that was done.
 *
 *  `content` is what stands between the title and the buttons, and `describedBy` the one of those nodes
 *  read out with the title, or null. `extraButtons(says)` returns the buttons before Cancel, `says` being
 *  the pop-up's status line. `write()` resolves to `{ ok, reason }`; a write that is refused leaves the
 *  pop-up open, with the reason in the status line unless `placeRefusal(outcome)` answers that it has
 *  put it somewhere better. `isForm` has Enter in a field press the last button. `firstFocus` takes the
 *  focus, and Cancel does where there is none, so that a stray Enter changes nothing. */
export async function askThenWrite({ title, content, describedBy = null, extraButtons = () => [], confirmLabel, write, placeRefusal = () => false, isForm = false, firstFocus = null }) {
  const { dialog, form } = buildDialog(title);
  if (describedBy !== null) dialog.setAttribute("aria-describedby", describedBy.id);
  const says = element("p", "muted moss-dialog-status");
  says.setAttribute("role", "status");
  const cancel = button("Cancel");
  const confirm = button(confirmLabel);
  cancel.addEventListener("click", () => dialog.close());

  let isBusy = false;
  let isWritten = false;
  // Once the last button is pressed the write cannot be called back, so the pop-up does not close as if
  // it had been: Cancel and Escape wait for the answer.
  const waitForTheWrite = (isWaiting) => {
    isBusy = isWaiting;
    cancel.disabled = isWaiting;
  };
  dialog.addEventListener("cancel", (event) => { if (isBusy) event.preventDefault(); });
  const confirmed = async () => {
    if (isBusy) return;
    waitForTheWrite(true);
    const outcome = await write();
    waitForTheWrite(false);
    isWritten = outcome.ok;
    if (outcome.ok) dialog.close();
    else says.textContent = placeRefusal(outcome) ? "" : outcome.reason;
  };
  if (isForm) {
    // The rules are the moss's own, and each refusal is said beside its field.
    form.noValidate = true;
    confirm.type = "submit";
    form.addEventListener("submit", confirmed);
  } else confirm.addEventListener("click", confirmed);

  const actions = element("div", "button-row");
  actions.append(...extraButtons(says), cancel, confirm);
  form.append(...content, says, actions);
  const closed = opened(dialog, () => isWritten);
  (firstFocus ?? cancel).focus();
  return closed;
}
