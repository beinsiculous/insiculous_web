// The row editor: a tab's rows as labelled inputs, for an options page.
//
// Each row is a disclosure that opens onto one input for each of the tab's headers, the ones the
// fort keeps off the screen included. A row is one stop for the Tab key until it is opened, so a
// tab of sixty rows is not five hundred stops. A formula's cell is shown and is not an input.
//
// Nothing is changed here. The editor says what was typed as the patcher's edits (patch-slab.js),
// and the page saves them or does not. A refusal is shown beside the cell it is about.
//
// Everything is built with createElement and textContent: a cell is a household's own text and is
// never treated as markup.
import { element } from "./keep-view.js";
import { hasSeveralLines, kindOfValue, typedText } from "./editable-tab.js";

const INPUT_TYPE_OF_KIND = { date: "date", time: "time", "date-and-time": "datetime-local" };
const MOST_VALUES_IN_A_SUMMARY = 2;

/** A cell's value as its input shows it. */
function shown(value) {
  return value === null || value === undefined ? "" : String(value);
}

/** A row in a few words, for its disclosure: its first filled cells that are not kept off the screen. */
function summaryOf(model, row) {
  const values = model.headers
    .filter((header) => !model.offScreenHeaders.includes(header))
    .map((header) => row.cells[header])
    .filter((value) => kindOfValue(value) !== null && typeof value !== "boolean")
    .slice(0, MOST_VALUES_IN_A_SUMMARY)
    .map(shown);
  return values.length === 0 ? `Row ${row.rowNumber}` : `Row ${row.rowNumber}: ${values.join(", ")}`;
}

/** Draw `model` (editable-tab.js). `idPrefix` starts every id the editor gives out, so two tabs on
 *  one page never share one. Returns `{ node, edits, clearRefusals }`: the editor, a function giving
 *  what is typed now as a list of `{ edit, refuse }`, `edit` one of the patcher's and
 *  `refuse(reason)` showing a sentence beside what the edit came from and moving the focus there,
 *  and a function that takes every such sentence away again. */
export function drawTabEditor(model, idPrefix) {
  const node = element("div", "row-editor");
  if (model.note !== null) node.appendChild(element("p", "stone-note", model.note));
  if (model.headers.length === 0) return { node, edits: () => [], clearRefusals: () => {} };

  const list = element("ul", "row-editor-rows");
  list.setAttribute("role", "list");
  node.appendChild(list);
  /** What each drawn row gives when asked what was typed in it. Asking changes nothing on the page. */
  const readers = [];
  const items = [];
  let fieldCount = 0;
  let addedCount = 0;

  /** One cell: its label and its input, or its value alone when it holds a formula. `value` is what
   *  the cell holds now and `kind` what a blank one takes. */
  function field(header, value, kind, isAFormula) {
    fieldCount += 1;
    const id = `${idPrefix}-field-${fieldCount}`;
    const wrapper = element("div", "row-editor-field");
    if (isAFormula) {
      wrapper.append(
        element("span", "row-editor-label", header),
        element("span", "row-editor-formula", `${shown(value)} (a formula’s last result; change it in the spreadsheet)`),
      );
      return { wrapper, typed: () => undefined };
    }
    const label = element("label", "row-editor-label", header);
    label.htmlFor = id;
    const ownKind = kindOfValue(value) ?? kind;
    // A one-line input drops a cell's line breaks, so a cell with several lines gets a text area.
    const input = element(hasSeveralLines(value) ? "textarea" : "input");
    input.id = id;
    const refusal = element("p", "row-editor-refusal");
    refusal.id = `${id}-refusal`;
    refusal.hidden = true;
    if (ownKind === "checkbox") {
      input.type = "checkbox";
      input.checked = value === true;
    } else {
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
      /** What was typed, or undefined when the cell is as it was. A checkbox left unticked over a
       *  blank cell is as it was: blank. */
      typed() {
        if (input.type === "checkbox") return input.checked === (value === true) ? undefined : input.checked;
        return typedText(asDrawn, input.value);
      },
    };
  }

  function refuseAt(details, target, refusal, reason) {
    details.open = true;
    refusal.textContent = reason;
    refusal.hidden = false;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      target.setAttribute("aria-invalid", "true");
      target.setAttribute("aria-describedby", refusal.id);
    }
    target.focus();
  }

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

  function drawRow(row) {
    const { item, details, fields, rowRefusal } = rowShell(summaryOf(model, row), `Row ${row.rowNumber} of ${model.tab}`);
    const cells = model.headers.map((header) => ({ header, ...field(header, row.cells[header], model.kinds[header], row.formulas.includes(header)) }));
    fields.append(...cells.map((cell) => cell.wrapper));
    let remove = null;
    if (model.canBeRemoved && row.fixed) {
      fields.appendChild(element("p", "row-editor-fixed muted", "This row holds a formula, so it is removed in the spreadsheet and not here."));
    } else if (model.canBeRemoved) {
      const label = element("label", "row-editor-remove");
      remove = element("input");
      remove.type = "checkbox";
      label.append(remove, ` Remove row ${row.rowNumber} when saving`);
      fields.appendChild(label);
    }
    list.appendChild(item);
    items.push(item);
    readers.push(() => {
      if (remove?.checked) {
        return [{ edit: { kind: "remove", tab: model.tab, rowNumber: row.rowNumber }, refuse: (reason) => refuseAt(details, remove, rowRefusal, reason) }];
      }
      return cells.filter((cell) => cell.typed() !== undefined).map((cell) => ({
        edit: { kind: "set", tab: model.tab, rowNumber: row.rowNumber, header: cell.header, value: cell.typed() },
        refuse: (reason) => refuseAt(details, cell.input, cell.refusal, reason),
      }));
    });
  }

  for (const row of model.rows) drawRow(row);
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
      const discard = element("button", null, `Discard ${name.toLowerCase()}`);
      discard.type = "button";
      fields.appendChild(discard);
      details.open = true;
      list.appendChild(item);
      items.push(item);
      const reader = () => {
        const typed = cells.filter((cell) => cell.typed() !== undefined && cell.typed() !== false);
        // A new row with nothing typed in it is no row.
        if (typed.length === 0) return [];
        return [{
          edit: { kind: "append", tab: model.tab, cells: Object.fromEntries(typed.map((cell) => [cell.header, cell.typed()])) },
          refuse: (reason) => refuseAt(details, cells[0].input, rowRefusal, reason),
        }];
      };
      readers.push(reader);
      discard.addEventListener("click", () => {
        readers.splice(readers.indexOf(reader), 1);
        items.splice(items.indexOf(item), 1);
        item.remove();
        addButton.focus();
      });
      cells[0].input.focus();
    });
    const actions = element("div", "button-row");
    actions.appendChild(addButton);
    node.appendChild(actions);
  }

  return {
    node,
    edits: () => readers.flatMap((reader) => reader()),
    clearRefusals: () => items.forEach(clearRefusals),
  };
}
