// The pop-ups that ask about changes to a slab: which to take, which were not taken, and what to do
// with saved changes before leaving a page.
//
// Each is a native <dialog> opened with showModal(), which brings the focus trap, Escape and the
// return of focus with it. A dialog is built when it is asked for and removed when it closes.
// Escape always means the answer that changes nothing.
//
// Everything is built with createElement and textContent: a change is described in a household's
// own words, which are never treated as markup.
//
// The frame's styles are the profile-name dialog's (.name-dialog), which live in both
// src/styles/global.css, for the Profile page, and src/styles/faces.css, for the face's pages; what
// these dialogs add is under .changes-dialog in the same two files.
import { describeChange } from "./changes.js";
import { element } from "./keep-view.js";

let dialogCount = 0;

/** A dialog with a heading and nothing else yet, and the form its content goes in. */
export function buildDialog(title) {
  dialogCount += 1;
  const dialog = element("dialog", "name-dialog changes-dialog");
  const form = element("form", "name-dialog-form");
  form.method = "dialog";
  form.addEventListener("submit", (event) => event.preventDefault());
  // An h2: the page owns the document's one h1.
  const heading = element("h2", null, title);
  heading.id = `changesDialogTitle${dialogCount}`;
  dialog.setAttribute("aria-labelledby", heading.id);
  form.appendChild(heading);
  dialog.appendChild(form);
  document.body.appendChild(dialog);
  return { dialog, form };
}

// Never a submit button: Enter in a tick box would then press it, and take every ticked change.
export function button(label) {
  const node = element("button", null, label);
  node.type = "button";
  return node;
}

/** Open `dialog` and resolve what `answer()` gives when it closes. */
export function opened(dialog, answer) {
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(answer());
    }, { once: true });
    dialog.showModal();
  });
}

/** Copy `text`, and resolve the sentence that says so. When the browser will not copy, `node`, where
 *  the text stands, is selected and the sentence says that. */
export async function copiedOrSelected(text, node, copiedSentence) {
  try {
    await navigator.clipboard.writeText(text);
    return copiedSentence;
  } catch {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return "This browser would not copy them. They are selected above: copy them with your keyboard or your browser’s menu.";
  }
}

/** Ask which changes to take. `sorted` is take-changes.js's list: a ready change has a tick box,
 *  ticked when `tickedAtFirst`; an added row the slab already has has one too, never ticked at first;
 *  a rejected change is shown with its reason and no box. A removal of a row shared with other
 *  people (`shared`, returned-keep.js) has three answers in place of the box: keep the row for
 *  everyone, which is chosen at first, keep it for the others only, where that can be, or remove it.
 *  An entry with `code` (returned-keep.js) has a box for a code under its tick box, the one thing
 *  typed in the pop-up, and typing in it ticks the entry: ticked, the entry is taken as `code.withCode(typed)`, and while
 *  `code.whyNot(typed)` gives a sentence, `confirmLabel` says it under the box and closes nothing.
 *  Resolves the changes to make when `confirmLabel` is pressed, a row kept for the others as its
 *  `shared.withoutTheKnight`, or null when the dialog is cancelled, by its button or by Escape. */
export function askAboutChanges({ title, lead, sorted, confirmLabel, tickedAtFirst }) {
  const { dialog, form } = buildDialog(title);
  form.appendChild(element("p", null, lead));
  const list = element("ul", "changes-dialog-list");
  list.setAttribute("role", "list");
  // One for each entry a person answers: the change to make for the answer given, or null.
  const answers = [];
  // One for each code to type: the box to send the focus to while its code cannot be taken, or null.
  const codeChecks = [];
  const codeInputs = [];
  for (const [index, entry] of sorted.entries()) {
    const item = element("li");
    if (entry.shared) {
      const group = element("fieldset", "changes-dialog-shared");
      group.append(element("legend", null, describeChange(entry.change)), element("p", "muted", `This row is shared with ${entry.shared.others.join(", ")}.`));
      const choices = [
        { label: "Keep it for everyone", change: null },
        ...(entry.shared.withoutTheKnight === null ? [] : [{ label: `Keep it for ${entry.shared.others.join(" and ")} only`, change: entry.shared.withoutTheKnight }]),
        { label: "Remove it for everyone", change: entry.change },
      ];
      const radios = choices.map((choice, place) => {
        const label = element("label", "changes-dialog-choice");
        const radio = element("input");
        radio.type = "radio";
        radio.name = `changesDialog${dialogCount}Row${index}`;
        radio.checked = place === 0;
        label.append(radio, element("span", null, choice.label));
        group.appendChild(label);
        return { radio, change: choice.change };
      });
      item.appendChild(group);
      answers.push(() => radios.find(({ radio }) => radio.checked)?.change ?? null);
    } else if (entry.status === "rejected") {
      item.append(element("p", null, describeChange(entry.change)), element("p", "muted", `Not taken: ${entry.reason}`));
    } else {
      const label = element("label", "changes-dialog-choice");
      const box = element("input");
      box.type = "checkbox";
      box.checked = tickedAtFirst && entry.status === "ready";
      // The code is said by its own box below, so the row is described without the one it came with.
      label.append(box, element("span", null, describeChange(entry.code ? entry.code.withCode("") : entry.change)));
      item.appendChild(label);
      if (entry.status === "already-there") item.appendChild(element("p", "muted", "The slab already has a row like this one, so it is not ticked."));
      if (entry.code) {
        const why = element("p", "muted", entry.code.why);
        why.id = `changesDialog${dialogCount}Why${index}`;
        const field = element("label", "changes-dialog-code");
        const input = element("input");
        input.type = "text";
        input.value = entry.code.value;
        input.autocomplete = "off";
        input.spellcheck = false;
        const refusal = element("p", "changes-dialog-refusal");
        refusal.id = `changesDialog${dialogCount}Refusal${index}`;
        refusal.setAttribute("role", "alert");
        input.setAttribute("aria-describedby", `${why.id} ${refusal.id}`);
        field.append(element("span", null, entry.code.label), input);
        item.append(why, field, refusal);
        // A code typed is an answer: it ticks its row, and what was said of the code before no longer holds.
        input.addEventListener("input", () => {
          box.checked = true;
          refusal.textContent = "";
          input.removeAttribute("aria-invalid");
        });
        codeInputs.push({ input, box });
        codeChecks.push(() => {
          const reason = box.checked ? entry.code.whyNot(input.value) : null;
          refusal.textContent = reason ?? "";
          input.setAttribute("aria-invalid", String(reason !== null));
          return reason === null ? null : input;
        });
        answers.push(() => (box.checked ? entry.code.withCode(input.value) : null));
      } else answers.push(() => (box.checked ? entry.change : null));
    }
    list.appendChild(item);
  }
  let approved = null;
  const cancel = button("Cancel");
  const confirm = button(confirmLabel);
  cancel.addEventListener("click", () => dialog.close());
  confirm.addEventListener("click", () => {
    // Every check runs, so each box says its own sentence.
    const firstRefused = codeChecks.map((check) => check()).find((input) => input !== null);
    if (firstRefused !== undefined) {
      firstRefused.focus();
      return;
    }
    approved = answers.map((answer) => answer()).filter((change) => change !== null);
    dialog.close();
  });
  // Enter in a code's box answers the pop-up with that code, as it does in any box that is typed
  // in, so it ticks the row first: left unticked, the row would be dropped with the code in it.
  for (const { input, box } of codeInputs) {
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      box.checked = true;
      confirm.click();
    });
  }
  const actions = element("div", "button-row");
  actions.append(cancel, confirm);
  form.append(list, actions);
  return opened(dialog, () => approved);
}

/** List the changes that were not taken, one plain line each, with a button that copies them all
 *  beside Close. When the browser will not copy, the lines are selected where they stand and a
 *  sentence says so. With `confirmLabel`, a third button says what the person is agreeing to, and
 *  the dialog resolves true when it is pressed; otherwise, and for Close and Escape, false. */
export function showNotTaken({ title, lead, lines, confirmLabel = null }) {
  const { dialog, form } = buildDialog(title);
  form.appendChild(element("p", null, lead));
  const list = element("ul", "changes-dialog-list changes-dialog-lines");
  list.setAttribute("role", "list");
  for (const line of lines) list.appendChild(element("li", null, line));
  const status = element("p", "muted changes-dialog-status");
  status.setAttribute("role", "status");
  const copy = button("Copy rejected changes");
  const close = button(confirmLabel === null ? "Close" : "Cancel");
  copy.addEventListener("click", async () => {
    status.textContent = await copiedOrSelected(lines.join("\n"), list, lines.length === 1 ? "Copied the line." : `Copied ${lines.length} lines.`);
  });
  close.addEventListener("click", () => dialog.close());
  let confirmed = false;
  const actions = element("div", "button-row");
  actions.append(copy, close);
  if (confirmLabel !== null) {
    const confirm = button(confirmLabel);
    confirm.addEventListener("click", () => {
      confirmed = true;
      dialog.close();
    });
    actions.appendChild(confirm);
  }
  form.append(list, status, actions);
  return opened(dialog, () => confirmed);
}

/** Ask one question with a button for each answer. `choices` is a list of `{ value, label }`, and
 *  `cancelLabel` the button that changes nothing. Resolves the value chosen, or null for the cancel
 *  button and for Escape. */
export function askChoice({ title, sentences, choices, cancelLabel }) {
  const { dialog, form } = buildDialog(title);
  for (const sentence of sentences) form.appendChild(element("p", null, sentence));
  let chosen = null;
  const actions = element("div", "button-row");
  for (const choice of choices) {
    const node = button(choice.label);
    node.addEventListener("click", () => {
      chosen = choice.value;
      dialog.close();
    });
    actions.appendChild(node);
  }
  const cancel = button(cancelLabel);
  cancel.addEventListener("click", () => dialog.close());
  actions.appendChild(cancel);
  form.appendChild(actions);
  return opened(dialog, () => chosen);
}
