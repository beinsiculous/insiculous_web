// The row editor: a tab's rows as labelled inputs, for an options page.
//
// Each row is a disclosure that opens onto one input for each of the tab's headers, the ones the
// fort keeps off the screen included. A row is one stop for the Tab key until it is opened, so a
// tab of sixty rows is not five hundred stops. A formula's cell is shown and is not an input, and
// neither is a dropdown whose choices wait on saved changes, a cell only a Champion changes, any
// cell of a row that is not its reader's to change, or a cell of the days' rhythm column, whose
// fourteen change together with one button.
//
// Nothing is changed here. The editor says what was typed as edits, and the page saves them or does
// not. A row with something typed in it shows a round button with a check mark, which submits the
// page's form as its Save button does: it saves the whole page and not the one row. The edits are the patcher's for a slab (patch-slab.js), and for a keep the same with a row's place in the
// keep beside them, and one more that puts a row back as it was handed out (knights-keep.js). A
// refusal is shown beside the cell it is about.
//
// Everything is built with createElement and textContent: a cell is a household's own text and is
// never treated as markup.
import { DESCRIPTION_HEADER } from "../slab/contract.js";
import { element } from "./keep-view.js";
import { hasSeveralLines, kindOfValue, typedText } from "./editable-tab.js";

const INPUT_TYPE_OF_KIND = { date: "date", time: "time", "date-and-time": "datetime-local" };
const MOST_VALUES_IN_A_SUMMARY = 2;

/** A cell's value as its input shows it. */
function shown(value) {
  return value === null || value === undefined ? "" : String(value);
}

/** What a row with nothing to call it by is called. No row is called by its row of the slab: that
 *  number means something in the spreadsheet and nothing on this page. */
const NAME_OF_A_ROW_WITH_NOTHING_SHOWN = "A row with nothing to show";

/** What a row is called: its description where the tab has one on the screen and the row has it
 *  filled, and otherwise its first filled cells that are not kept off the screen, or the name its
 *  model gives a row that has none. */
function nameOf(model, row) {
  const description = model.offScreenHeaders.includes(DESCRIPTION_HEADER) ? "" : shown(row.cells[DESCRIPTION_HEADER]).trim();
  if (description !== "") return description;
  // Only a row's own cells: a header may be any text, `constructor` included, and another person's
  // row in a keep has a few of its tab's columns.
  const values = model.headers
    .filter((header) => !model.offScreenHeaders.includes(header) && Object.hasOwn(row.cells, header))
    .map((header) => row.cells[header])
    .filter((value) => kindOfValue(value) !== null && typeof value !== "boolean")
    .map((value) => shown(value).trim())
    .filter((text) => text !== "")
    .slice(0, MOST_VALUES_IN_A_SUMMARY);
  return values.length === 0 ? row.name ?? NAME_OF_A_ROW_WITH_NOTHING_SHOWN : values.join(", ");
}

/** A row in a few words, for its disclosure: its name, and `note`, what is becoming of the row. */
function summaryOf(model, row, note = "") {
  return `${nameOf(model, row)}${note}`;
}

/** Draw `model` (editable-tab.js). `idPrefix` starts every id the editor gives out, so two tabs on
 *  one page never share one. Returns `{ node, edits, missing, clearRefusals }`: the editor, a function giving
 *  what is typed now as a list of `{ edit, refuse }`, `edit` one of the patcher's and
 *  `refuse(reason)` showing a sentence beside what the edit came from and moving the focus there,
 *  a function giving the cells that cannot be blank and are, each as `{ mark, focus }`, and a
 *  function that takes every sentence shown away again. */
export function drawTabEditor(model, idPrefix) {
  const node = element("div", "row-editor");
  /** The headers that are shown and never offered, each with the sentence that says why. */
  const locked = model.locked ?? {};
  if (model.note !== null) node.appendChild(element("p", "stone-note", model.note));
  if (model.headers.length === 0) return { node, edits: () => [], missing: () => [], clearRefusals: () => {} };

  const list = element("ul", "row-editor-rows");
  list.setAttribute("role", "list");
  node.appendChild(list);
  /** What each drawn row gives when asked what was typed in it. Asking changes nothing on the page. */
  const readers = [];
  /** Everything a refusal may be shown in. */
  const items = [];
  /** What each drawn row gives when asked which of its needed cells are empty. */
  const missers = [];
  let fieldCount = 0;
  let addedCount = 0;

  const swap = model.swap ?? null;
  /** Whether the rhythm column's two names have been swapped since the editor was drawn. */
  let isSwapped = false;
  /** Each drawn cell of the rhythm column: what shows its value, and the row it is in. */
  const swapCells = [];
  if (swap !== null) {
    const [first, second] = swap.names;
    const swapButton = element("button", null, `Swap ${first} and ${second}`);
    swapButton.type = "button";
    swapButton.setAttribute("aria-pressed", "false");
    const swapStatus = element("p", "row-editor-waiting muted");
    swapStatus.setAttribute("role", "status");
    const swapRefusal = element("p", "row-editor-refusal");
    swapRefusal.hidden = true;
    swapButton.addEventListener("click", () => {
      isSwapped = !isSwapped;
      swapButton.setAttribute("aria-pressed", String(isSwapped));
      for (const cell of swapCells) cell.value.textContent = shown(isSwapped ? swap.values[cell.row.rowNumber] : cell.row.cells[swap.header]);
      swapStatus.textContent = isSwapped ? `${first} and ${second} have changed places on all fourteen days. Save keeps it.` : `${first} and ${second} are back as they were.`;
    });
    const actions = element("div", "row-editor-swap");
    const buttons = element("div", "button-row");
    buttons.appendChild(swapButton);
    actions.append(buttons, swapStatus, swapRefusal);
    node.insertBefore(actions, list);
    const refuse = (reason) => {
      swapRefusal.textContent = reason;
      swapRefusal.hidden = false;
      swapButton.focus();
    };
    // One edit for each row and not one for the column: the patcher sets cells, and the changes a
    // Champion is shown are counted by row.
    readers.push(() => (isSwapped
      ? model.rows.map((row) => ({ edit: { kind: "set", tab: model.tab, rowNumber: row.rowNumber, header: swap.header, value: swap.values[row.rowNumber] }, refuse }))
      : []));
    items.push(actions);
  }

  /** A dropdown of what a cell may say. The cell's own value is always among them, so a cell nobody
   *  touches stays as it is written, in whatever letter case; and nothing is chosen for a blank one.
   *  `words` gives a choice what the dropdown says for it, where that is more than the value. */
  function dropdown(choices, value, isNeeded, words) {
    const select = element("select");
    const options = [...choices];
    if (shown(value) !== "" && !options.includes(shown(value))) options.push(shown(value));
    select.appendChild(element("option", null, isNeeded ? "Choose…" : "Nothing"));
    select.firstChild.value = "";
    for (const choice of options) {
      const option = element("option", null, Object.hasOwn(words, choice) ? words[choice] : choice);
      option.value = choice;
      select.appendChild(option);
    }
    select.value = shown(value);
    return select;
  }

  /** A cell that is shown and not offered: its header, what it holds, and why, when there is a why. */
  function shownOnly(wrapper, header, value, why) {
    wrapper.append(element("span", "row-editor-label", header), element("span", "row-editor-formula", shown(value) === "" ? "Nothing" : shown(value)));
    if (why !== null) wrapper.appendChild(element("span", "row-editor-waiting muted", why));
    return { wrapper, typed: () => undefined, isMissing: () => false };
  }

  /** One cell: its label and its input, or its value alone when it holds a formula or is not
   *  offered. `value` is what the cell holds now and `kind` what a blank one takes. */
  function field(header, value, kind, isAFormula, isReadOnly = false) {
    fieldCount += 1;
    const id = `${idPrefix}-field-${fieldCount}`;
    const wrapper = element("div", "row-editor-field");
    if (isAFormula) {
      wrapper.append(
        element("span", "row-editor-label", header),
        element("span", "row-editor-formula", `${shown(value)} (a formula’s last result; change it in the spreadsheet)`),
      );
      return { wrapper, typed: () => undefined, isMissing: () => false };
    }
    // Shown and not offered, as a formula is: what a waiting dropdown may say is not settled yet,
    // and a locked cell or another person's row is not this reader's to change.
    if (isReadOnly) return shownOnly(wrapper, header, value, null);
    if (Object.hasOwn(model.waiting, header)) return shownOnly(wrapper, header, value, model.waiting[header]);
    if (Object.hasOwn(locked, header)) return shownOnly(wrapper, header, value, locked[header]);
    const isNeeded = model.needed.includes(header);
    const label = element("label", "row-editor-label", header);
    label.htmlFor = id;
    if (isNeeded) {
      // The mark is for the eye; the control itself says it is required.
      const mark = element("span", "row-editor-needed", " *");
      mark.setAttribute("aria-hidden", "true");
      label.appendChild(mark);
    }
    const choices = Object.hasOwn(model.choices, header) ? model.choices[header] : null;
    const ownKind = choices !== null ? "choice" : kindOfValue(value) ?? kind;
    // A one-line input drops a cell's line breaks, so a cell with several lines gets a text area.
    const input = choices !== null ? dropdown(choices, value, isNeeded, model.choiceWords?.[header] ?? {}) : element(hasSeveralLines(value) ? "textarea" : "input");
    input.id = id;
    input.required = isNeeded;
    const refusal = element("p", "row-editor-refusal");
    refusal.id = `${id}-refusal`;
    refusal.hidden = true;
    if (ownKind === "checkbox") {
      input.type = "checkbox";
      input.checked = value === true;
    } else if (ownKind !== "choice") {
      if (input instanceof HTMLTextAreaElement) input.rows = shown(value).split(/\r\n|\r|\n/).length;
      else input.type = INPUT_TYPE_OF_KIND[ownKind] ?? "text";
      if (ownKind === "number") input.inputMode = "decimal";
      input.autocomplete = "off";
      input.value = shown(value);
    }
    // What the control holds once the browser has taken the cell's value, which is not always the
    // value: a browser tidies what it is given. What was typed is judged against this.
    const asDrawn = input.value;
    wrapper.append(label, input, refusal);
    return {
      wrapper,
      input,
      refusal,
      /** Whether this is a cell that cannot be blank and is. */
      isMissing: () => isNeeded && input.type !== "checkbox" && input.value.trim() === "",
      /** What was typed, or undefined when the cell is as it was. A checkbox left unticked over a
       *  blank cell is as it was: blank. */
      typed() {
        if (input.type === "checkbox") return input.checked === (value === true) ? undefined : input.checked;
        return typedText(asDrawn, input.value);
      },
    };
  }

  /** Say `reason` beside `target`, with its row opened. */
  function markAt(details, target, refusal, reason) {
    details.open = true;
    refusal.textContent = reason;
    refusal.hidden = false;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
      target.setAttribute("aria-invalid", "true");
      target.setAttribute("aria-describedby", refusal.id);
    }
  }

  function refuseAt(details, target, refusal, reason) {
    markAt(details, target, refusal, reason);
    target.focus();
  }

  /** The cells of a row that cannot be blank and are, each as `{ mark, focus }`. */
  const missingOf = (details, cells) => cells.filter((cell) => cell.isMissing()).map((cell) => ({
    mark: () => markAt(details, cell.input, cell.refusal, `${cell.header} cannot be left empty.`),
    focus: () => cell.input.focus(),
  }));

  function clearRefusals(item) {
    for (const refusal of item.querySelectorAll(".row-editor-refusal")) {
      refusal.hidden = true;
      refusal.textContent = "";
    }
    for (const input of item.querySelectorAll("[aria-invalid]")) {
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
    }
  }

  /** A row's disclosure, empty, with the paragraph a refusal about the whole row goes in. */
  function rowShell(summaryText, groupName) {
    const item = element("li");
    const details = element("details", "row-editor-row");
    const summary = element("summary", null, summaryText);
    const fields = element("div", "row-editor-fields");
    fields.setAttribute("role", "group");
    fields.setAttribute("aria-label", groupName);
    const rowRefusal = element("p", "row-editor-refusal");
    fieldCount += 1;
    rowRefusal.id = `${idPrefix}-row-${fieldCount}-refusal`;
    rowRefusal.hidden = true;
    details.append(summary, fields, rowRefusal);
    item.appendChild(details);
    return { item, details, fields, rowRefusal };
  }

  /** The foot of a row's fields: its tick boxes, with the check mark that saves the page beside
   *  them. The mark is shown only while `reader`, set by the row once it has one, gives an edit. */
  function rowFoot(item, fields) {
    const foot = element("div", "row-editor-foot");
    const choices = element("div", "row-editor-choices");
    const save = element("button", "row-editor-save");
    save.type = "submit";
    save.hidden = true;
    const mark = element("span", null, "✓");
    mark.setAttribute("aria-hidden", "true");
    save.append(mark, element("span", "visually-hidden", "Save every change on this page"));
    foot.append(choices, save);
    fields.appendChild(foot);
    const watched = { choices, reader: () => [] };
    const show = () => { save.hidden = watched.reader().length === 0; };
    item.addEventListener("input", show);
    item.addEventListener("change", show);
    return watched;
  }

  /** A tick box at the foot of a row's fields, with its words. */
  function rowChoice(choices, words) {
    const label = element("label", "row-editor-remove");
    const box = element("input");
    box.type = "checkbox";
    label.append(box, ` ${words}`);
    choices.appendChild(label);
    return box;
  }

  /** A row that is shown and not changed: only the cells it has, since another person's row in a
   *  keep carries a few columns of its tab. */
  function drawReadOnlyRow(row) {
    const { item, fields } = rowShell(summaryOf(model, row), `${nameOf(model, row)} of ${model.tab}`);
    const headers = model.headers.filter((header) => Object.hasOwn(row.cells, header));
    fields.append(...headers.map((header) => field(header, row.cells[header], model.kinds[header], false, true).wrapper));
    fields.appendChild(element("p", "row-editor-fixed muted", model.readOnlyNote));
    list.appendChild(item);
    items.push(item);
  }

  /** A row that was handed out and is in the keep no longer, with the choice to put it back. */
  function drawRemovedRow(row) {
    const { item, details, fields, rowRefusal } = rowShell(summaryOf(model, row, ", removed"), `${nameOf(model, row)} of ${model.tab}, removed`);
    const headers = model.headers.filter((header) => kindOfValue(row.cells[header]) !== null);
    fields.append(...headers.map((header) => field(header, row.cells[header], model.kinds[header], false, true).wrapper));
    const foot = rowFoot(item, fields);
    const putBack = rowChoice(foot.choices, "Put this row back when saving");
    list.appendChild(item);
    items.push(item);
    foot.reader = () => (putBack.checked
      ? [{ edit: { kind: "restore", tab: model.tab, rowNumber: row.rowNumber }, refuse: (reason) => refuseAt(details, putBack, rowRefusal, reason) }]
      : []);
    readers.push(foot.reader);
  }

  function drawRow(row) {
    if (row.readOnly) {
      drawReadOnlyRow(row);
      return;
    }
    const name = nameOf(model, row);
    // A row of a keep is found by its place in the keep: one a knight added has no row of the slab.
    const place = row.index === undefined ? {} : { rowIndex: row.index };
    const { item, details, fields, rowRefusal } = rowShell(summaryOf(model, row), `${name} of ${model.tab}`);
    const cells = model.headers.map((header) => ({ header, ...field(header, row.cells[header], model.kinds[header], row.formulas.includes(header)) }));
    fields.append(...cells.map((cell) => cell.wrapper));
    const swapCell = swap === null ? undefined : cells.find((cell) => cell.header === swap.header);
    if (swapCell !== undefined) swapCells.push({ row, value: swapCell.wrapper.querySelector(".row-editor-formula") });
    if (model.canBeRemoved && row.fixed) {
      fields.appendChild(element("p", "row-editor-fixed muted", "This row holds a formula, so it is removed in the spreadsheet and not here."));
    }
    const foot = rowFoot(item, fields);
    const putBack = row.canBePutBack ? rowChoice(foot.choices, "Put this row back as it was handed out when saving") : null;
    const remove = model.canBeRemoved && !row.fixed ? rowChoice(foot.choices, "Remove this row when saving") : null;
    list.appendChild(item);
    items.push(item);
    // Removing a row and putting it back are one choice of two: ticking either unticks the other.
    if (remove !== null && putBack !== null) {
      remove.addEventListener("change", () => { if (remove.checked) putBack.checked = false; });
      putBack.addEventListener("change", () => { if (putBack.checked) remove.checked = false; });
    }
    // A row that is being removed or put back needs nothing.
    missers.push(() => (remove?.checked || putBack?.checked ? [] : missingOf(details, cells)));
    foot.reader = () => {
      if (remove?.checked) {
        return [{ edit: { kind: "remove", tab: model.tab, rowNumber: row.rowNumber, ...place }, refuse: (reason) => refuseAt(details, remove, rowRefusal, reason) }];
      }
      // Putting a row back takes what was typed in it away with the rest.
      if (putBack?.checked) {
        return [{ edit: { kind: "restore", tab: model.tab, rowNumber: row.rowNumber }, refuse: (reason) => refuseAt(details, putBack, rowRefusal, reason) }];
      }
      return cells.filter((cell) => cell.typed() !== undefined).map((cell) => ({
        edit: { kind: "set", tab: model.tab, rowNumber: row.rowNumber, header: cell.header, value: cell.typed(), ...place },
        refuse: (reason) => refuseAt(details, cell.input, cell.refusal, reason),
      }));
    };
    readers.push(foot.reader);
  }

  for (const row of model.rows) drawRow(row);
  for (const row of model.removed ?? []) drawRemovedRow(row);
  if (model.rows.length === 0 && model.canBeAdded) node.insertBefore(element("p", "stone-note", `The ${model.tab} tab has no rows yet.`), list);

  if (model.canBeAdded) {
    const addButton = element("button", null, `Add a row to ${model.tab}`);
    addButton.type = "button";
    addButton.addEventListener("click", () => {
      addedCount += 1;
      const name = `New row ${addedCount}`;
      const { item, details, fields, rowRefusal } = rowShell(`${name}, added when saving`, `${name} of ${model.tab}`);
      const cells = model.headers.map((header) => ({ header, ...field(header, null, model.kinds[header], false) }));
      fields.append(...cells.map((cell) => cell.wrapper));
      // The first cell may be a dropdown that waits, which has no control to send the focus to.
      const firstControl = () => cells.find((cell) => cell.input !== undefined)?.input ?? discard;
      const discard = element("button", null, `Discard ${name.toLowerCase()}`);
      discard.type = "button";
      fields.appendChild(discard);
      const foot = rowFoot(item, fields);
      details.open = true;
      list.appendChild(item);
      items.push(item);
      const reader = () => {
        const typed = cells.filter((cell) => cell.typed() !== undefined && cell.typed() !== false);
        // A new row with nothing typed in it is no row.
        if (typed.length === 0) return [];
        return [{
          edit: { kind: "append", tab: model.tab, cells: Object.fromEntries(typed.map((cell) => [cell.header, cell.typed()])) },
          refuse: (reason) => refuseAt(details, firstControl(), rowRefusal, reason),
        }];
      };
      foot.reader = reader;
      readers.push(reader);
      // A new row with nothing typed in it is no row, and needs nothing.
      const misser = () => (reader().length === 0 ? [] : missingOf(details, cells));
      missers.push(misser);
      discard.addEventListener("click", () => {
        readers.splice(readers.indexOf(reader), 1);
        missers.splice(missers.indexOf(misser), 1);
        items.splice(items.indexOf(item), 1);
        item.remove();
        addButton.focus();
      });
      firstControl().focus();
    });
    const actions = element("div", "button-row");
    actions.appendChild(addButton);
    node.appendChild(actions);
  }

  return {
    node,
    edits: () => readers.flatMap((reader) => reader()),
    missing: () => missers.flatMap((misser) => misser()),
    clearRefusals: () => items.forEach(clearRefusals),
  };
}
