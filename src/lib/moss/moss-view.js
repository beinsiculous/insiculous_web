// The moss as the fortnight's pages draw it: the box of each task and event, the counts of what is
// left, and the three resets with the pop-up that asks first.
//
// A page makes one controller for each time it draws itself and hands it to the drawing code
// (fortnight-view.js, stone-today.js). What it makes keeps itself true: a check, a reset and a change
// made in another tab each set the boxes, the done marks and the counts where they stand. No list is
// drawn again for one, so focus stays where it is and a tab showing all fourteen days stays there.
//
// Everything is built with createElement and textContent, like the rest of a keep's drawing.
import { button, buildDialog, copiedOrSelected, opened } from "../keeps/changes-dialog.js";
import { dateInWords, monthAndDay } from "../keeps/fortnight-view.js";
import { cellText, element, rowOnItsDay, singularOf } from "../keeps/keep-view.js";
import { cellOf } from "../keeps/read-keep.js";
import { downloadFile } from "../download.js";
import { parseIsoDate } from "../shared/fortknight-rules.js";
import { MOSS_CHANGED_EVENT, changeMoss, mossKey, storedMoss, storedMossText } from "./moss-store.js";
import { checkedIndexes, emptyMoss, isStale, movedUpTo, notDone, notDoneAsText, resetEvents, resetFortnight, resetTasks, withCheck } from "./moss.js";

const MILLISECONDS_PER_DAY = 86400000;
const KIND_OF_TAB = Object.freeze({ Tasks: "task", Events: "event" });
const LISTED_TABS = Object.freeze(Object.keys(KIND_OF_TAB));

/** The three resets: the button's words, the tabs its pop-up lists, the change it makes to a moss,
 *  and what the page says after. */
const RESETS = Object.freeze({
  tasks: { label: "Reset tasks", tabs: ["Tasks"], change: (moss) => resetTasks(moss), said: "The tasks were reset: none is checked off." },
  events: { label: "Reset events", tabs: ["Events"], change: (moss) => resetEvents(moss), said: "The events were reset: none is checked off." },
  fortnight: {
    label: "Reset fortnight",
    tabs: LISTED_TABS,
    change: (moss, plan) => resetFortnight(moss, { isStale: isStale(moss, plan.currentStart), lastDate: plan.lastDate, currentStart: plan.currentStart, today: plan.todayText }),
    said: "The fortnight was reset: no task or event is checked off.",
  },
});

const UNREADABLE = "The moss saved on this profile cannot be read, so nothing can be checked off. Download it to keep what it holds, then delete it to start a new one.";
const ASK_TO_DELETE_UNREADABLE = "Delete the moss saved on this profile? What it holds is gone unless you downloaded it first.";
/** The header of the column of boxes, and the one it takes on a tab whose fort has a column of that name. */
const DONE_HEADER = "Done";
const DONE_HEADER_BESIDE_A_FORTS_OWN = "Checked off";
const NOT_THE_ONE_LISTED = "What is checked off has changed since this list was made, so nothing was reset. Cancel, and press the button again to see what is left now.";

/** What a box is called: a task's line; an event's description, or the rest of what its row shows, or
 *  its place on its day. Never empty, and never a cell the fort keeps off the screen. */
export function nameOf(plan, entry) {
  const { tab, row, index } = entry;
  if (tab === "Tasks") {
    const [first, ...rest] = plan.taskLine(row);
    return [first, ...rest.map((more) => `(${more})`)].join(" ");
  }
  const cells = plan.shownCells(tab, row).filter(([header]) => header !== "Day Key");
  const description = cells.find(([header]) => header === "Description");
  if (description !== undefined) return cellText(description[1]);
  if (cells.length > 0) return cells.map(([, value]) => cellText(value)).join(", ");
  const place = plan.listOn(tab, cellOf(row, "Day Key")).findIndex((other) => other.index === index) + 1;
  return `${rowOnItsDay(tab, row)}, row ${place}`;
}

function counted(count, singular) {
  return `${count === 0 ? "no" : count} ${singular}${count === 1 ? "" : "s"}`;
}

/** The moss of `profileId` on a page that draws `plan`. `status` is the page's status element, where a
 *  check and a reset are each said once. Call `stop` before the page draws itself again. */
export function mossOnPage({ profileId, plan, status }) {
  let current = emptyMoss();
  let isUnreadable = false;
  let checkedOf = {};
  let keptTrue = [];

  const isCheckedNow = (entry) => checkedOf[entry.tab].has(entry.index);

  function readStorage() {
    const stored = storedMoss(profileId);
    isUnreadable = stored.unreadable === true;
    current = stored.moss ?? emptyMoss();
    checkedOf = Object.fromEntries(LISTED_TABS.map((tab) => [tab, new Set(checkedIndexes(current, tab, plan.markedRows(tab)))]));
  }

  /** Have `update` run now and after every change of the moss, for as long as `node` is on the page. */
  function keepTrue(node, update) {
    update();
    keptTrue.push({ node, update });
    return node;
  }

  /** Set everything on the page from storage. Nodes no longer on it, such as a list put away by a
   *  button, are let go: a list shown again is drawn new. */
  function refresh() {
    readStorage();
    keptTrue = keptTrue.filter(({ node }) => node.isConnected);
    for (const { update } of keptTrue) update();
  }

  const onChange = () => refresh();
  // A null key is the whole of storage cleared.
  const onStorage = (event) => { if (event.key === mossKey(profileId) || event.key === null) refresh(); };
  document.addEventListener(MOSS_CHANGED_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  readStorage();

  /** The box of one entry of a list. Its name is `name`, or that of the label it is put in. */
  function checkbox(entry, name = null) {
    const box = element("input", "moss-box");
    box.type = "checkbox";
    if (name !== null) box.setAttribute("aria-label", name);
    box.addEventListener("change", async () => {
      const isDone = box.checked;
      const outcome = await changeMoss(profileId, (moss) => withCheck(movedUpTo(moss, plan.currentStart), entry.tab, plan.markedRows(entry.tab), entry.index, isDone));
      refresh();
      status.textContent = outcome.ok ? `${isDone ? "Checked off" : "Not done"}: ${nameOf(plan, entry)}` : outcome.reason;
    });
    return keepTrue(box, () => { box.checked = isCheckedNow(entry); });
  }

  /** The word that says an entry is done, for after its line. `rowElement` is what the page strikes through. */
  function doneWord(entry, rowElement) {
    const word = element("span", "moss-done-word", "done");
    return keepTrue(word, () => {
      word.hidden = !isCheckedNow(entry);
      rowElement.classList.toggle("moss-done", isCheckedNow(entry));
    });
  }

  /** The day of an entry in words, for a box among those of several days: its date, or `day 3`. */
  function dayOf(entry) {
    const dayKey = cellOf(entry.row, "Day Key");
    const date = plan.dateOf(dayKey);
    return date === null ? `day ${dayKey}` : dateInWords(date);
  }

  /** The column of boxes for a table of `entries` of `tab`, as renderTabTable's `leading`. Where the
   *  table lists more than one day, a box's name says its day: the same event on two days would
   *  otherwise be two boxes of one name. */
  function doneColumn(tab, entries) {
    const hasItsOwn = (plan.headers[tab] ?? []).some((header) => header.trim().toLowerCase() === DONE_HEADER.toLowerCase());
    const listsSeveralDays = new Set(entries.map((entry) => cellOf(entry.row, "Day Key"))).size > 1;
    return {
      header: hasItsOwn ? DONE_HEADER_BESIDE_A_FORTS_OWN : DONE_HEADER,
      tab,
      cellOf: (row, rowIndex, line) => {
        const entry = entries[rowIndex];
        const cell = element("span", "moss-done-cell");
        const name = listsSeveralDays ? `${nameOf(plan, entry)}, ${dayOf(entry)}` : nameOf(plan, entry);
        cell.append(checkbox(entry, name), doneWord(entry, line));
        return cell;
      },
    };
  }

  function leftNow(tab, dayKey) {
    const entries = plan.listOn(tab, dayKey);
    return { left: entries.filter((entry) => !isCheckedNow(entry)).length, all: entries.length };
  }

  /** `2 of 5`: how many of a day's list are left, and how many there are. A day with none says 0. */
  function countFor(tab, dayKey) {
    const node = element("span", "moss-count");
    return keepTrue(node, () => {
      const { left, all } = leftNow(tab, dayKey);
      node.textContent = all === 0 ? "0" : `${left} of ${all}`;
    });
  }

  /** The same count as a phrase: `2 of 5 tasks left`. */
  function countInWordsFor(tab, dayKey) {
    const node = element("span");
    return keepTrue(node, () => {
      const { left, all } = leftNow(tab, dayKey);
      const noun = singularOf(tab).toLowerCase();
      node.textContent = all === 0 ? counted(0, noun) : `${left} of ${counted(all, noun)} left`;
    });
  }

  /** What to say above the lists while the stored moss cannot be read, with the two ways out of it:
   *  take the file away, and delete it. Out of sight otherwise. */
  function unreadableNote() {
    const note = element("div", "panel stone-note moss-unreadable");
    const download = button("Download the moss");
    download.addEventListener("click", () => {
      const text = storedMossText(profileId);
      if (text !== null) downloadFile(`${profileId}_moss.json`, [text], "application/json");
    });
    const remove = button("Delete the moss");
    remove.addEventListener("click", async () => {
      if (!confirm(ASK_TO_DELETE_UNREADABLE)) return;
      const outcome = await changeMoss(profileId, () => emptyMoss(), { overUnreadable: true });
      refresh();
      status.textContent = outcome.ok ? "The moss was deleted. Nothing is checked off." : outcome.reason;
    });
    const actions = element("div", "button-row");
    actions.append(download, remove);
    note.append(element("p", null, UNREADABLE), actions);
    return keepTrue(note, () => { note.hidden = !isUnreadable; });
  }

  /** The first day of the fortnight the checks are from, or null: the one showing, unless the moss
   *  still holds an earlier one's. */
  const startOfChecks = () => (isStale(current, plan.currentStart) ? current.fortnightStart : plan.currentStart);

  function dayLabel(start, dayKey) {
    if (dayKey === null) return "No day of the fortnight";
    if (start === null) return `Day ${dayKey}`;
    return dateInWords(new Date(parseIsoDate(start).getTime() + (dayKey - 1) * MILLISECONDS_PER_DAY));
  }

  /** Every entry of `tabs` under its day, in the days' order, as notDone takes them. */
  function daysOf(tabs, start) {
    const lists = tabs.flatMap((tab) => plan.listByDay(tab));
    return [...plan.days.map((day) => day["Day Key"]), null].map((dayKey) => ({
      label: dayLabel(start, dayKey),
      items: lists.filter((list) => list.dayKey === dayKey).flatMap((list) => list.entries)
        .map((entry) => ({ name: nameOf(plan, entry), kind: KIND_OF_TAB[entry.tab], isChecked: isCheckedNow(entry) })),
    }));
  }

  function whatGoes(kind) {
    const { tabs, change } = RESETS[kind];
    const checks = tabs.flatMap((tab) => plan.listOfAll(tab)).filter(isCheckedNow).length;
    const unchecks = `Reset takes off ${counted(checks, "check")}`;
    if (kind !== "fortnight") return `${unchecks}.`;
    const erased = current.temporary.length - change(current, plan).temporary.length;
    const erases = erased === 0 ? "no temporary tasks or events" : `${erased} temporary ${erased === 1 ? "task or event" : "tasks and events"}`;
    return `${unchecks} and erases ${erases}.`;
  }

  /** The list of what was not checked off, scrolling on its own when it is long. */
  function drawNotDone(days, start) {
    const title = element("h3", null, start === null ? "Not checked off" : `Not checked off, fortnight of ${monthAndDay(parseIsoDate(start))}`);
    title.id = "mossNotDone";
    const list = element("div", "moss-not-done");
    // A keyboard scrolls only what it can stand on.
    list.tabIndex = 0;
    list.setAttribute("role", "group");
    list.setAttribute("aria-labelledby", title.id);
    for (const day of days) {
      const items = element("ul");
      for (const item of day.items) items.appendChild(element("li", null, item.name));
      list.append(element("h4", null, day.label), items);
    }
    return { title, list };
  }

  /** Ask, and reset if that is the answer. */
  async function askToReset(kind, opener) {
    const { tabs, change, said } = RESETS[kind];
    refresh();
    const listedText = storedMossText(profileId);
    const start = startOfChecks();
    const days = notDone(daysOf(tabs, start), tabs.map((tab) => KIND_OF_TAB[tab]));

    const { dialog, form } = buildDialog("Are you sure?");
    const goes = element("p", null, whatGoes(kind));
    goes.id = "mossResetGoes";
    dialog.setAttribute("aria-describedby", goes.id);
    const says = element("p", "muted moss-reset-status");
    says.setAttribute("role", "status");
    const actions = element("div", "button-row");
    if (days.length === 0) form.appendChild(element("p", null, "Everything was checked off."));
    else {
      const { title, list } = drawNotDone(days, start);
      form.append(title, list);
      const copy = button("Copy the list");
      copy.addEventListener("click", async () => { says.textContent = await copiedOrSelected(notDoneAsText(days), list, "Copied."); });
      actions.appendChild(copy);
    }
    const cancel = button("Cancel");
    const confirm = button("Reset");
    cancel.addEventListener("click", () => dialog.close());
    let isBusy = false;
    let wasReset = false;
    // Once Reset is pressed the write cannot be called back, so the pop-up does not close as if it
    // had been: Cancel and Escape wait for the answer.
    const waitForTheWrite = (isWaiting) => {
      isBusy = isWaiting;
      cancel.disabled = isWaiting;
    };
    dialog.addEventListener("cancel", (event) => { if (isBusy) event.preventDefault(); });
    confirm.addEventListener("click", async () => {
      if (isBusy) return;
      waitForTheWrite(true);
      const outcome = await changeMoss(profileId, (moss) => (storedMossText(profileId) === listedText ? change(moss, plan) : { refusal: NOT_THE_ONE_LISTED }));
      waitForTheWrite(false);
      wasReset = outcome.ok;
      if (outcome.ok) dialog.close();
      else says.textContent = outcome.reason;
    });
    actions.append(cancel, confirm);
    form.append(goes, says, actions);

    const closed = opened(dialog, () => wasReset);
    cancel.focus();
    if (!(await closed)) return;
    refresh();
    opener.focus();
    status.textContent = said;
  }

  /** The button of one reset: `tasks`, `events` or `fortnight`. */
  function resetButton(kind) {
    const node = button(RESETS[kind].label);
    node.className = "moss-reset";
    node.addEventListener("click", () => askToReset(kind, node));
    return node;
  }

  /** Stop listening, for a page about to draw itself again with a controller of its own. */
  function stop() {
    document.removeEventListener(MOSS_CHANGED_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
    keptTrue = [];
  }

  return { checkbox, dayOf, doneWord, doneColumn, countFor, countInWordsFor, resetButton, unreadableNote, stop };
}
