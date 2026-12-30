// The moss as the fortnight's pages draw it: the box of each task and event, the counts of what is
// left, the sentences above the lists, and the three resets with the pop-up that asks first. The
// temporary tasks and events are temporary-view.js's.
//
// A page makes one controller for each time it draws its lists and hands it to the drawing code
// (fortnight-view.js, stone-today.js). What it makes keeps itself true: a check, a reset and a change
// made in another tab each set the boxes, the done marks and the counts where they stand. No list is
// drawn again for one, so focus stays where it is and a tab showing all fourteen days stays there. Only
// a temporary one added, changed or gone has the page draw its lists again.
//
// Everything is built with createElement and textContent, like the rest of a keep's drawing.
import { button, copiedOrSelected } from "../keeps/changes-dialog.js";
import { dateInWords, dateWithItsYear, monthAndDay } from "../keeps/fortnight-view.js";
import { cellText, element, rowOnItsDay, singularOf } from "../keeps/keep-view.js";
import { cellOf } from "../keeps/read-keep.js";
import { downloadFile } from "../download.js";
import { formatIsoDate, parseIsoDate } from "../shared/fortknight-rules.js";
import { askThenWrite } from "./moss-dialog.js";
import { MOSS_CHANGED_EVENT, changeMoss, mossKey, storedMoss, storedMossText } from "./moss-store.js";
import { KIND_OF_TAB, checkedIndexes, emptyMoss, isStale, movedUpTo, notDone, notDoneAsText, resetEvents, resetFortnight, resetTasks, withCheck, withTemporaryDone } from "./moss.js";
import { nameOfTemporary, temporaryOnPage, wholeNameOfTemporary } from "./temporary-view.js";

const MILLISECONDS_PER_DAY = 86400000;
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

/** What every page that meets a stored moss it cannot read says of it. */
export const UNREADABLE = "The moss saved on this profile cannot be read, so nothing can be checked off. Download it to keep what it holds, then delete it to start a new one.";
const ASK_TO_DELETE_UNREADABLE = "Delete the moss saved on this profile? What it holds is gone unless you downloaded it first.";
/** The header of the column of boxes, and the one it takes on a tab whose fort has a column of that name. */
const DONE_HEADER = "Done";
const DONE_HEADER_BESIDE_A_FORTS_OWN = "Checked off";
const NOT_THE_ONE_LISTED = "What is checked off has changed since this list was made, so nothing was reset. Cancel, and press the button again to see what is left now.";

/** What a moss holds of temporary ones apart from which are done: a list is drawn again when it changes. */
function temporaryText(moss) {
  return JSON.stringify(moss.temporary.map((item) => ({ ...item, done: null })));
}

/** Whether a node is on the page and can take focus there. */
function isShown(node) {
  return node.isConnected && node.closest("[hidden]") === null;
}

/** The control on the page that says what `gone`, no longer on it, said: a list drawn again has the same
 *  controls anew. A link is known by where it goes, since a day's tile also says its counts. */
function sameControlAs(gone) {
  const saying = (node) => node.href ?? node.getAttribute("aria-label") ?? (node.type === "checkbox" ? node.parentElement : node).textContent;
  return [...document.querySelectorAll(gone.tagName)].find((node) => isShown(node) && saying(node) === saying(gone)) ?? null;
}

/** What a box is called: a task's line; an event's description, or the rest of what its row shows, or
 *  its place on its day. Never empty, and never a cell the fort keeps off the screen. */
export function nameOf(plan, entry) {
  if (entry.kind === "temporary") return nameOfTemporary(entry.item);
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

/** The moss of `profileId` on a page that draws `plan`. `status` is the page's status element, where
 *  whatever is done is said once.
 *
 *  `redraw()` has the page draw its lists again, at once, from what is stored, with a new controller.
 *  `previous` is the controller of the lists being replaced, or null: it is stopped, and which tabs were
 *  on all fourteen days is taken over from it. */
export function mossOnPage({ profileId, plan, status, redraw, previous = null }) {
  previous?.stop();
  /** Shared with the controllers before and after this one: the tabs on all fourteen days, and the
   *  heading of each tab's list as it now stands. */
  const view = previous?.view ?? { onAllDays: new Set(), headings: new Map() };
  view.headings.clear();
  let isStopped = false;
  let openPopUps = 0;
  let current = emptyMoss();
  let isUnreadable = false;
  let checkedOf = {};
  let keptTrue = [];

  const isCheckedNow = (entry) => (entry.kind === "temporary"
    ? current.temporary.some((item) => item.id === entry.item.id && item.done)
    : checkedOf[entry.tab].has(entry.index));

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

  /** Put focus back after `from`, which had it, was taken off the page or out of sight: on the control
   *  that says the same, or on the heading of the list it was in, `tab`'s, or of the first list. */
  function putFocusBack(from, tab) {
    if (isShown(from)) return from.focus();
    const node = sameControlAs(from) ?? view.headings.get(tab) ?? [...view.headings.values()][0];
    node?.focus();
  }

  function redrawKeepingFocus() {
    const focused = document.activeElement;
    const tab = [...view.headings].find(([, heading]) => heading.parentElement?.contains(focused))?.[0];
    redraw();
    if (focused !== null && !focused.isConnected) putFocusBack(focused, tab);
  }

  /** Set everything on the page from storage. Nodes no longer on it, such as a list put away by a
   *  button, are let go: a list shown again is drawn new. When a temporary one was added, changed or
   *  dropped the lists are drawn again, but never behind an open pop-up: that waits for it to close. */
  function refresh() {
    if (isStopped) return;
    readStorage();
    if (temporaryText(current) !== drawnTemporary && openPopUps === 0) return redrawKeepingFocus();
    keptTrue = keptTrue.filter(({ node }) => node.isConnected);
    for (const { update } of keptTrue) update();
  }

  const onChange = () => refresh();
  // A null key is the whole of storage cleared.
  const onStorage = (event) => { if (event.key === mossKey(profileId) || event.key === null) refresh(); };
  document.addEventListener(MOSS_CHANGED_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  readStorage();
  const drawnTemporary = temporaryText(current);

  /** Run `ask`, which opens a pop-up, then set the page true. Resolves to its answer. */
  async function whileOpen(ask) {
    openPopUps += 1;
    try {
      return await ask();
    } finally {
      openPopUps -= 1;
      refresh();
    }
  }

  function wasWritten(tab, sentence) {
    view.headings.get(tab)?.focus();
    status.textContent = sentence;
  }

  /** The box of one entry of a list. Its name is `name`, or that of the label it is put in. */
  function checkbox(entry, name = null) {
    const box = element("input", "moss-box");
    box.type = "checkbox";
    if (name !== null) box.setAttribute("aria-label", name);
    box.addEventListener("change", async () => {
      const isDone = box.checked;
      const outcome = await changeMoss(profileId, (stored) => {
        const moss = movedUpTo(stored, plan.currentStart);
        return entry.kind === "temporary" ? withTemporaryDone(moss, entry.item.id, isDone) : withCheck(moss, entry.tab, plan.markedRows(entry.tab), entry.index, isDone);
      });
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

  const temporary = temporaryOnPage({ profileId, plan, itemsNow: () => current.temporary, checkbox, doneWord, whileOpen, wasWritten });

  /** The day of one of the slab's rows in words, for a box among those of several days: its date, or
   *  `day 3`. */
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

  /** How many of a day's list are left, as the bare number a day's circle shows. */
  function leftFor(tab, dayKey) {
    const node = element("span", "moss-count");
    return keepTrue(node, () => {
      node.textContent = String(leftNow(tab, dayKey).left);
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

  /** While the moss still holds something of an earlier fortnight: which one that was, and the button
   *  that resets it. Out of sight otherwise. */
  function staleNote() {
    const note = element("div", "panel stone-note moss-stale");
    const sentence = element("p");
    const actions = element("div", "button-row");
    note.append(sentence, actions);
    return keepTrue(note, () => {
      const isFromAnEarlierOne = isStale(current, plan.currentStart);
      note.hidden = !isFromAnEarlierOne;
      if (!isFromAnEarlierOne) return;
      if (actions.children.length === 0) actions.appendChild(resetButton("fortnight"));
      const holdsChecks = LISTED_TABS.some((tab) => current.checked[tab].length > 0) || current.temporary.some((item) => item.done && item.date < plan.currentStart);
      const stillThere = holdsChecks ? "What was checked off then is still showing." : "Temporary tasks and events dated before this fortnight are still listed.";
      sentence.textContent = `This moss is from the fortnight of ${monthAndDay(parseIsoDate(current.fortnightStart))}. ${stillThere}`;
    });
  }

  /** What stands above the lists of a page, each out of sight while it does not hold. */
  const notesAboveLists = () => [unreadableNote(), staleNote()];

  /** The first day of the fortnight the checks are from, or null: the one showing, unless the moss
   *  still holds an earlier one's. */
  const startOfChecks = () => (isStale(current, plan.currentStart) ? current.fortnightStart : plan.currentStart);

  /** The temporary ones a reset is about: those Reset fortnight erases. One dated later was not left
   *  undone, whichever button is pressed. */
  function temporaryReached() {
    const kept = new Set(RESETS.fortnight.change(current, plan).temporary.map((item) => item.id));
    return current.temporary.filter((item) => !kept.has(item.id));
  }

  /** Everything of `tabs` under its day, by date, as notDone takes them. The slab's rows are on the days
   *  of the fortnight that starts on `start`, or on days with no dates when it is null; a temporary one
   *  is on its own date, which may be on none of them. */
  function daysOf(tabs, start) {
    const kinds = tabs.map((tab) => KIND_OF_TAB[tab]);
    const lists = tabs.flatMap((tab) => plan.listByDay(tab));
    const days = [...plan.days.map((day) => day["Day Key"]), null].map((dayKey) => {
      const date = start === null || dayKey === null ? null : new Date(parseIsoDate(start).getTime() + (dayKey - 1) * MILLISECONDS_PER_DAY);
      return {
        date: date === null ? null : formatIsoDate(date),
        label: dayKey === null ? "No day of the fortnight" : date === null ? `Day ${dayKey}` : dateInWords(date),
        items: lists.filter((list) => list.dayKey === dayKey).flatMap((list) => list.entries).filter((entry) => entry.kind === "row")
          .map((entry) => ({ name: nameOf(plan, entry), kind: KIND_OF_TAB[entry.tab], isChecked: isCheckedNow(entry) })),
      };
    });
    for (const item of temporaryReached().filter(({ kind }) => kinds.includes(kind))) {
      let day = days.find(({ date }) => date === item.date);
      if (day === undefined) {
        day = { date: item.date, label: dateWithItsYear(parseIsoDate(item.date)), items: [] };
        days.push(day);
      }
      day.items.push({ name: `${wholeNameOfTemporary(item)}, temporary`, kind: item.kind, isChecked: item.done });
    }
    // Days with no date stay ahead of the temporary ones' dates; a row on no day comes after every date.
    const sortText = ({ date }) => date ?? (start === null ? "" : "no date");
    return days.sort((left, right) => (sortText(left) < sortText(right) ? -1 : sortText(left) > sortText(right) ? 1 : 0));
  }

  function whatGoes(kind) {
    const { tabs } = RESETS[kind];
    const kinds = tabs.map((tab) => KIND_OF_TAB[tab]);
    const checks = tabs.flatMap((tab) => plan.listOfAll(tab)).filter((entry) => entry.kind === "row" && isCheckedNow(entry)).length
      + current.temporary.filter((item) => item.done && kinds.includes(item.kind)).length;
    const unchecks = `Reset takes off ${counted(checks, "check")}`;
    if (kind !== "fortnight") return `${unchecks}.`;
    const erased = temporaryReached().length;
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
    // The lists were just drawn again under a controller of their own, whose button this now is.
    if (isStopped) return;
    const listedText = storedMossText(profileId);
    const start = startOfChecks();
    const days = notDone(daysOf(tabs, start), tabs.map((tab) => KIND_OF_TAB[tab]));
    const goes = element("p", null, whatGoes(kind));
    goes.id = "mossResetGoes";
    const listed = days.length === 0 ? null : drawNotDone(days, start);
    const wasReset = await whileOpen(() => askThenWrite({
      title: "Are you sure?",
      content: [...(listed === null ? [element("p", null, "Everything was checked off.")] : [listed.title, listed.list]), goes],
      describedBy: goes,
      extraButtons: (says) => {
        if (listed === null) return [];
        const copy = button("Copy the list");
        copy.addEventListener("click", async () => { says.textContent = await copiedOrSelected(notDoneAsText(days), listed.list, "Copied."); });
        return [copy];
      },
      confirmLabel: "Reset",
      write: () => changeMoss(profileId, (moss) => (storedMossText(profileId) === listedText ? change(moss, plan) : { refusal: NOT_THE_ONE_LISTED })),
    }));
    if (!wasReset) return;
    putFocusBack(opener);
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
    isStopped = true;
  }

  const { addButton, outsideSection, temporaryItem, temporaryList } = temporary;
  return {
    checkbox, dayOf, doneWord, doneColumn, countFor, leftFor, countInWordsFor, resetButton, notesAboveLists, stop, view,
    addButton, outsideSection, temporaryItem, temporaryList,
    isTheHeadingOf: (tab, heading) => { view.headings.set(tab, heading); },
    isOnAllDays: (tab) => view.onAllDays.has(tab),
    setOnAllDays: (tab, isOn) => { view.onAllDays[isOn ? "add" : "delete"](tab); },
  };
}
