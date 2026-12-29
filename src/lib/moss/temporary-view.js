// Temporary tasks and events as the fortnight's pages draw them: each with its box and the buttons that
// change and erase it, the ones dated outside the days showing, and the form they are typed in.
//
// The page's controller (moss-view.js) makes one of these and hands it what it shares: the boxes, and what
// to do once something was written.
import { button } from "../keeps/changes-dialog.js";
import { dateInWords, dateWithItsYear } from "../keeps/fortnight-view.js";
import { element, singularOf } from "../keeps/keep-view.js";
import { parseIsoDate } from "../shared/fortknight-rules.js";
import { askThenWrite } from "./moss-dialog.js";
import { changeMoss } from "./moss-store.js";
import { KIND_OF_TAB, movedUpTo, withTemporary, withoutTemporary } from "./moss.js";

const HALF_TYPED = "That time is only half typed. Finish it, or clear it.";

/** The form's fields for each kind, in order. A field that is not `required` is saved as null when it
 *  is left empty. */
const DATE_AND_DESCRIPTION = Object.freeze([
  { name: "date", label: "Date", type: "date", required: true },
  { name: "description", label: "Description", type: "text", required: true },
]);
const FIELDS = Object.freeze({
  task: [...DATE_AND_DESCRIPTION, { name: "subject", label: "Subject", type: "text", required: false }],
  event: [...DATE_AND_DESCRIPTION, { name: "start", label: "Start", type: "time", required: false }, { name: "end", label: "End", type: "time", required: false }],
});

const onOneLine = (text) => text.replace(/\s+/g, " ").trim();

/** What a temporary one is called: `Post the parcel`, or `14:30 to 15:00 Dentist`. */
export function nameOfTemporary(item) {
  if (item.kind === "task" || item.start === null) return onOneLine(item.description);
  return onOneLine(`${item.start}${item.end === null ? "" : ` to ${item.end}`} ${item.description}`);
}

/** The same with a task's subject, for where it does not stand under it: `Post the parcel (Errands)`. */
export function wholeNameOfTemporary(item) {
  const name = nameOfTemporary(item);
  return item.kind === "task" && item.subject !== null ? `${name} (${onOneLine(item.subject)})` : name;
}

/** `itemsNow()` is every temporary one the profile holds. `checkbox(entry)` and `doneWord(entry, node)`
 *  are the controller's. `whileOpen(ask)` runs `ask`, which opens a pop-up, and has the page true again
 *  after it; `wasWritten(tab, sentence)` says what was done, from the heading of that tab's list. */
export function temporaryOnPage({ profileId, plan, itemsNow, checkbox, doneWord, whileOpen, wasWritten }) {
  /** Its date in words, with the year when it is not one of the days showing: it may be mistyped. */
  function dateOf(item) {
    const isShowing = plan.currentStart !== null && plan.currentStart <= item.date && item.date <= plan.lastDate;
    return (isShowing ? dateInWords : dateWithItsYear)(parseIsoDate(item.date));
  }

  /** What tells `item` apart from the others of its kind and date that `nameOf` gives the same name:
   *  `, 1 of 2`, or nothing when there are none. A day may hold one event twice. */
  function placeAmongSame(item, nameOf) {
    const same = itemsNow().filter((other) => other.kind === item.kind && other.date === item.date && nameOf(other) === nameOf(item));
    return same.length < 2 ? "" : `, ${same.findIndex((other) => other.id === item.id) + 1} of ${same.length}`;
  }

  /** A button about one temporary one. What it is about is in its name and out of sight, the list
   *  having just said it. */
  function buttonAbout(verb, item, onPress) {
    const node = button(verb);
    const about = `${wholeNameOfTemporary(item)}, ${dateOf(item)}${placeAmongSame(item, wholeNameOfTemporary)}`;
    node.appendChild(element("span", "visually-hidden", ` the temporary ${item.kind} ${about}`));
    node.addEventListener("click", onPress);
    return node;
  }

  /** One temporary one as a list item. `day` is "seen" where its date is written after it, "unseen" where
   *  only the box's name says it, and null where the page has said it. `saysSubject` writes a task's
   *  subject after it, for a list with no subject headings. */
  function temporaryItem(entry, { day = null, saysSubject = false } = {}) {
    const { tab, item } = entry;
    const nameOf = saysSubject ? wholeNameOfTemporary : nameOfTemporary;
    const node = element("li", "moss-temporary");
    const label = element("label", "moss-task");
    label.append(checkbox(entry), " ", element("span", "fortnight-task-line", nameOf(item)));
    if (day !== null) {
      const said = element("span", day === "seen" ? "moss-temporary-date" : "visually-hidden");
      said.append(", ", dateOf(item));
      label.appendChild(said);
    }
    const place = placeAmongSame(item, nameOf);
    if (place !== "") label.appendChild(element("span", "visually-hidden", place));
    label.append(" ", element("span", "moss-temporary-tag", "temporary"));
    const actions = element("span", "moss-temporary-actions");
    actions.append(buttonAbout("Change", item, () => askForOne(tab, item)), " ", buttonAbout("Erase", item, () => askToErase(tab, item)));
    node.append(label, " ", doneWord(entry, node), " ", actions);
    return node;
  }

  /** `entries` of a tab as a list of their own. */
  function temporaryList(tab, entries, options) {
    const list = element("ul", "moss-temporary-list");
    // A list drawn without its bullets is no list to some screen readers unless its role says so.
    list.setAttribute("role", "list");
    list.setAttribute("aria-label", `Temporary ${tab.toLowerCase()}`);
    list.append(...entries.map((entry) => temporaryItem(entry, options)));
    return list;
  }

  /** The section of a tab's temporary ones dated on none of the days showing, or nothing without any. */
  function outsideSection(tab, level) {
    const entries = plan.outsideTheseDays(tab);
    if (entries.length === 0) return [];
    const section = element("section", "moss-outside");
    section.append(element(`h${level}`, null, "Dated outside these fourteen days"), temporaryList(tab, entries, { day: "seen", saysSubject: true }));
    return [section];
  }

  /** A field of the form: `{ name, node, input, refuse(reason), clear(), value() }`. */
  function drawField({ name, label: labelText, type, required }, written) {
    const node = element("div", "row-editor-field");
    const label = element("label", "row-editor-label", labelText);
    const input = element("input");
    input.id = `mossTemporary-${name}`;
    input.type = type;
    input.required = required;
    input.value = written ?? "";
    input.autocomplete = "off";
    label.htmlFor = input.id;
    const refusal = element("p", "row-editor-refusal");
    refusal.id = `${input.id}-refusal`;
    refusal.hidden = true;
    node.append(label, input, refusal);
    return {
      name,
      node,
      input,
      refuse(reason) {
        refusal.textContent = reason;
        refusal.hidden = false;
        input.setAttribute("aria-invalid", "true");
        input.setAttribute("aria-describedby", refusal.id);
        input.focus();
      },
      clear() {
        refusal.hidden = true;
        refusal.textContent = "";
        input.removeAttribute("aria-invalid");
        input.removeAttribute("aria-describedby");
      },
      value: () => {
        const text = input.value.trim();
        return text === "" && !required ? null : text;
      },
    };
  }

  /** Ask for a temporary one in the form. `from` is the one being changed, or what a new one opens on. */
  async function askForOne(tab, from) {
    const kind = KIND_OF_TAB[tab];
    const isNew = from.id === undefined;
    const fields = FIELDS[kind].map((field) => drawField(field, from[field.name]));
    let written = null;
    async function write() {
      for (const field of fields) field.clear();
      // A browser gives a half-typed time as an empty one, which would be saved as no time at all.
      const halfTyped = fields.find(({ input }) => input.type === "time" && input.validity?.badInput);
      if (halfTyped) return { ok: false, reason: HALF_TYPED, field: halfTyped.name };
      const item = { ...Object.fromEntries(fields.map((field) => [field.name, field.value()])), kind, ...(isNew ? {} : { id: from.id }) };
      let refusedField = null;
      const outcome = await changeMoss(profileId, (moss) => {
        const changed = withTemporary(movedUpTo(moss, plan.currentStart), item, plan.slabTasksOn(item.date));
        refusedField = changed.field ?? null;
        return changed.moss ?? changed;
      });
      written = item;
      return { ...outcome, field: refusedField };
    }
    const wasSaved = await whileOpen(() => askThenWrite({
      title: isNew ? `Add a temporary ${kind}` : `Change this temporary ${kind}`,
      content: fields.map((field) => field.node),
      confirmLabel: "Save",
      isForm: true,
      firstFocus: fields[0].input,
      write,
      placeRefusal: ({ reason, field: refusedField }) => {
        const field = fields.find((candidate) => candidate.name === refusedField);
        field?.refuse(reason);
        return field !== undefined;
      },
    }));
    if (wasSaved) wasWritten(tab, `${isNew ? "Added" : "Changed"} the temporary ${kind} ${wholeNameOfTemporary(written)}, ${dateOf(written)}.`);
  }

  async function askToErase(tab, item) {
    const about = `${wholeNameOfTemporary(item)}, ${dateOf(item)}`;
    const sentence = element("p", null, `${about}. Once erased it cannot be brought back.`);
    sentence.id = "mossErases";
    const wasErased = await whileOpen(() => askThenWrite({
      title: `Erase this temporary ${item.kind}?`,
      content: [sentence],
      describedBy: sentence,
      confirmLabel: "Erase",
      write: () => changeMoss(profileId, (moss) => withoutTemporary(movedUpTo(moss, plan.currentStart), item.id)),
    }));
    if (wasErased) wasWritten(tab, `Erased the temporary ${item.kind} ${about}.`);
  }

  /** The button that adds one to a tab, its form opening on `date`. */
  function addButton(tab, date) {
    const node = button(`Add a temporary ${singularOf(tab).toLowerCase()}`);
    node.addEventListener("click", () => askForOne(tab, { date }));
    return node;
  }

  return { addButton, dateOf, outsideSection, temporaryItem, temporaryList };
}
