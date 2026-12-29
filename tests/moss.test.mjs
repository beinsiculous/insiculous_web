// The moss: how a check holds on to its row, the three resets, what was not done, what its reader
// refuses, and the one writer of its store. The household is invented.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { keepKey } from '../src/lib/keeps/keep-store.js';
import { deleteProfileWithKeep, mossesWithoutAProfile, renameProfileWithKeep } from '../src/lib/keeps/profile-keeps.js';
import {
  checkedIndexes, countsOf, emptyMoss, isChecked, isStale, listOf, movedUpTo, notDone, notDoneAsText, outsideTheseDays, readMossText, resetEvents, resetFortnight, resetTasks, rowMark, withCheck, withTemporary, withTemporaryDone, withoutTemporary,
} from '../src/lib/moss/moss.js';
import { MOSS_CHANGED_EVENT, changeMoss, deleteMoss, mossKey, mossProfileIds, storedMoss, storedMossText } from '../src/lib/moss/moss-store.js';
import { formatIsoDate } from '../src/lib/shared/fortknight-rules.js';
import { createProfile, loadSettings, newProfileId, profileIds, saveSettings, takenProfileIds } from '../src/lib/shared/user-settings.js';

const PROFILE = 'juniper';
let announced;

class FakeStorage {
  constructor() { this.items = new Map(); }
  get length() { return this.items.size; }
  key(index) { return [...this.items.keys()][index] ?? null; }
  getItem(key) { return this.items.has(key) ? this.items.get(key) : null; }
  setItem(key, value) { this.items.set(key, String(value)); }
  removeItem(key) { this.items.delete(key); }
}

function theBrowsersLocks(locks) {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks } });
}

beforeEach(() => {
  globalThis.localStorage = new FakeStorage();
  announced = [];
  globalThis.document = { dispatchEvent: (event) => { announced.push(event.type); } };
  theBrowsersLocks(undefined);
  const settings = loadSettings();
  createProfile(settings, 'Juniper');
  saveSettings(settings);
});

const taskRow = (description, rowNumber) => ({ mark: rowMark('Tasks', [['Day Key', 3], ['Description', description]]), rowNumber });
const checking = (moss, rows, ...indexes) => indexes.reduce((changed, index) => withCheck(changed, 'Tasks', rows, index, true), moss);

/** A moss with the temporary ones given, each filled out to a whole one. */
function aMossWith(...items) {
  return items.reduce((moss, item) => {
    const added = withTemporary(moss, { kind: 'task', description: 'Something', ...item });
    assert.equal(added.refusal, undefined);
    return added.moss;
  }, emptyMoss());
}
const datesOf = (moss) => moss.temporary.map((item) => item.date);

// ----- a check and its row -----

test('a mark is what the row says on the screen, whatever order its columns are in', () => {
  const mark = rowMark('Tasks', [['Day Key', 3], ['Description', ' Buy milk ']]);
  assert.equal(mark, '["Tasks",[["Day Key","3"],["Description","Buy milk"]]]');
  assert.equal(rowMark('Tasks', [['Description', 'Buy milk'], ['Day Key', '3']]), mark, 'a moved column');
  assert.notEqual(rowMark('Tasks', [['Day Key', 3], ['Description', 'Buymilk']]), mark);
  assert.notEqual(rowMark('Tasks', [['Day Key', 3], ['Description', 'buy milk']]), mark);
  assert.notEqual(rowMark('Events', [['Day Key', 3], ['Description', 'Buy milk']]), mark);
});

test('a cell that holds what joins the cells is still one cell', () => {
  assert.notEqual(rowMark('Tasks', [['A', 'x"],["B","y']]), rowMark('Tasks', [['A', 'x'], ['B', 'y']]));
  assert.notEqual(rowMark('Tasks', [['A', 'x,y']]), rowMark('Tasks', [['A', 'x'], ['y', '']]));
});

test('a check stays with its row through a replaced slab, and falls off a row whose words change', () => {
  const rows = [taskRow('Sweep', 2), taskRow('Dust', 3)];
  const moss = checking(emptyMoss(), rows, 1);
  assert.deepEqual(checkedIndexes(moss, 'Tasks', rows), [1]);
  assert.deepEqual([isChecked(moss, 'Tasks', rows, 0), isChecked(moss, 'Tasks', rows, 1)], [false, true]);
  // Dust is on another row now, and Sweep is where Dust was.
  assert.deepEqual(checkedIndexes(moss, 'Tasks', [taskRow('Dust', 9), taskRow('Sweep', 3)]), [0]);
  const edited = [taskRow('Sweep', 2), taskRow('Dust the shelves', 3)];
  assert.deepEqual(checkedIndexes(moss, 'Tasks', edited), []);
  // The check waits in the file, so an edit that is undone gets it back.
  assert.deepEqual(checkedIndexes(checking(moss, edited, 0), 'Tasks', rows), [0, 1]);
});

test('a cell the fort keeps off the screen changes nothing', () => {
  const shownOf = (row) => Object.entries(row).filter(([header]) => header !== 'Phone');
  const before = { mark: rowMark('Tasks', shownOf({ Description: 'Call', Phone: '1' })), rowNumber: 4 };
  const after = { mark: rowMark('Tasks', shownOf({ Description: 'Call', Phone: '2' })), rowNumber: 4 };
  assert.deepEqual(checkedIndexes(checking(emptyMoss(), [before], 0), 'Tasks', [after]), [0]);
});

test('rows that read the same are told apart by their row number', () => {
  const rows = [taskRow('Sweep', 2), taskRow('Sweep', 5), taskRow('Sweep', 8)];
  const moss = checking(emptyMoss(), rows, 1);
  assert.deepEqual(moss.checked.Tasks, [{ mark: rows[1].mark, rowNumber: 5, place: 0 }]);
  assert.deepEqual(checkedIndexes(moss, 'Tasks', rows), [1]);
  assert.deepEqual(checkedIndexes(moss, 'Tasks', [rows[1], rows[2]]), [0], 'a sibling removed leaves the check on its own row');
  assert.deepEqual(checkedIndexes(moss, 'Tasks', [rows[0], rows[2]]), [], 'with two rows it could be, it is on neither');
  assert.deepEqual(checkedIndexes(moss, 'Tasks', [rows[2]]), [0], 'with one, it is on that');
});

test('rows that read the same and were all checked are all still checked when every row number changes', () => {
  const rows = [taskRow('Sweep', 2), taskRow('Sweep', 5), taskRow('Dust', 6)];
  const moss = checking(checking(emptyMoss(), rows, 0), rows, 1);
  const renumbered = [taskRow('Dust', 3), taskRow('Sweep', 7), taskRow('Sweep', 9)];
  assert.deepEqual(checkedIndexes(moss, 'Tasks', renumbered), [1, 2]);
  const oneUnchecked = withCheck(moss, 'Tasks', renumbered, 1, false);
  assert.deepEqual(checkedIndexes(oneUnchecked, 'Tasks', renumbered), [2], 'unchecking one leaves the other, and the box does not check itself again');
  assert.deepEqual(oneUnchecked.checked.Tasks, [{ mark: renumbered[2].mark, rowNumber: 9, place: 0 }]);
});

test('rows with no number are told apart by their place among each other', () => {
  const rows = [taskRow('Sweep', null), taskRow('Dust', null), taskRow('Sweep', 4), taskRow('Sweep', null)];
  const moss = checking(emptyMoss(), rows, 3);
  assert.deepEqual(moss.checked.Tasks, [{ mark: rows[3].mark, rowNumber: null, place: 1 }]);
  assert.deepEqual(checkedIndexes(moss, 'Tasks', rows), [3]);
  assert.deepEqual(checkedIndexes(moss, 'Tasks', [rows[1], rows[3]]), [1]);
});

test('unchecking takes the check off, and off its own row only', () => {
  const rows = [taskRow('Sweep', 2), taskRow('Sweep', 5), taskRow('Dust', 6)];
  const moss = checking(emptyMoss(), rows, 0, 1, 2);
  const unchecked = withCheck(moss, 'Tasks', rows, 0, false);
  assert.deepEqual(checkedIndexes(unchecked, 'Tasks', rows), [1, 2]);
  assert.deepEqual(checkedIndexes(moss, 'Tasks', rows), [0, 1, 2], 'the moss handed in is as it was');
  assert.equal(withCheck(moss, 'Tasks', rows, 0, true), moss);
});

test('a check whose row is gone never checks another box, nor stops one being unchecked', () => {
  const gone = checking(emptyMoss(), [taskRow('Sweep', 9)], 0);
  const two = [taskRow('Sweep', 2), taskRow('Sweep', 5)];
  assert.deepEqual(checkedIndexes(checking(gone, two, 0), 'Tasks', two), [0]);
  const both = checking(emptyMoss(), [...two], 0, 1);
  const one = [two[0]];
  assert.deepEqual(checkedIndexes(both, 'Tasks', one), [0]);
  assert.deepEqual(checkedIndexes(withCheck(both, 'Tasks', one, 0, false), 'Tasks', one), []);
});

// ----- temporary ones -----

test('a day holds a temporary task once, and an event as often as it is typed', () => {
  const task = { kind: 'task', date: '2026-12-30', description: 'Sweep the porch', subject: 'Yard' };
  const one = withTemporary(emptyMoss(), task).moss;
  const twice = withTemporary(one, { ...task, description: ' Sweep the porch ' });
  assert.match(twice.refusal, /already a temporary task that says that/);
  const inTheSlab = withTemporary(emptyMoss(), { kind: "task", date: "2026-12-24", description: " Water the tomatoes", subject: null }, [{ description: "Water the tomatoes ", subject: null }]);
  assert.deepEqual([inTheSlab.refusal, inTheSlab.field], ["The slab already has a task that says that on that day.", "description"]);
  assert.ok(withTemporary(emptyMoss(), { kind: "task", date: "2026-12-24", description: "Water the tomatoes", subject: "Garden" }, [{ description: "Water the tomatoes", subject: null }]).moss, "another subject is another task");
  assert.ok(withTemporary(emptyMoss(), { kind: "event", date: "2026-12-24", description: "Water the tomatoes" }, [{ description: "Water the tomatoes", subject: null }]).moss, "an event is not held to it");
  assert.equal(twice.field, 'description');
  assert.equal(withTemporary(one, { ...task, date: '2026-12-31' }).moss.temporary.length, 2);
  assert.equal(withTemporary(one, { ...task, subject: null }).moss.temporary.length, 2);
  assert.equal(withTemporary(one, { ...task, id: 1, subject: 'Porch' }).moss.temporary[0].subject, 'Porch', 'one being changed is not held against itself');
  const event = { kind: 'event', date: '2026-12-30', description: 'Dentist' };
  assert.equal(withTemporary(withTemporary(emptyMoss(), event).moss, event).moss.temporary.length, 2);
});

test('a temporary one is added, changed, and erased', () => {
  const moss = aMossWith({ date: '2026-12-30' }, { kind: 'event', date: '2026-12-29', start: '14:30', end: '15:00' });
  assert.deepEqual(moss.temporary, [
    { id: 1, kind: 'task', date: '2026-12-30', description: 'Something', subject: null, done: false },
    { id: 2, kind: 'event', date: '2026-12-29', description: 'Something', start: '14:30', end: '15:00', done: false },
  ]);
  const done = withTemporary(moss, { ...moss.temporary[0], done: true }).moss;
  const renamed = withTemporary(done, { id: 1, kind: 'task', date: '2026-12-31', description: 'Post the parcel', subject: 'Errands' }).moss;
  assert.deepEqual(renamed.temporary[0], { id: 1, kind: 'task', date: '2026-12-31', description: 'Post the parcel', subject: 'Errands', done: true }, 'a change of words leaves it done');
  assert.deepEqual(withoutTemporary(renamed, 1).temporary, [moss.temporary[1]]);
  const gone = withTemporary(withoutTemporary(moss, 1), moss.temporary[0]);
  assert.match(gone.refusal, /not here any more/);
  assert.equal(gone.field, null);
  assert.deepEqual(withTemporaryDone(moss, 1, true), done);
  assert.match(withTemporaryDone(withoutTemporary(moss, 1), 1, true).refusal, /not here any more/);
  assert.deepEqual(countsOf(checking(done, [taskRow('Sweep', 2)], 0)), { checked: 2, temporary: 2 });
});

const REFUSED_FIELDS = [
  [{ kind: 'meal' }, /either a task or an event/, null],
  [{ kind: ['task'] }, /either a task or an event/, null],
  [{ date: null }, /task needs a real date/, 'date'],
  [{ date: '2026-02-30' }, /task needs a real date/, 'date'],
  [{ date: '2026-1-5' }, /task needs a real date/, 'date'],
  [{ date: 20260105 }, /task needs a real date/, 'date'],
  [{ description: '  ' }, /task needs a description/, 'description'],
  [{ description: 7 }, /task needs a description/, 'description'],
  [{ done: 'yes' }, /done or not done/, null],
  [{ subject: ' ' }, /subject/, 'subject'],
  [{ kind: 'event', start: '24:00' }, /written like 14:30/, 'start'],
  [{ kind: 'event', start: '9:00' }, /written like 14:30/, 'start'],
  [{ kind: 'event', start: '09:00', end: '9:30' }, /written like 14:30/, 'end'],
  [{ kind: 'event', end: '09:00' }, /end time needs a start time/, 'start'],
  [{ kind: 'event', start: '10:00', end: '09:59' }, /cannot be before its start time/, 'end'],
];

test('a form and a file are held to the same rules', () => {
  const whole = { kind: 'task', date: '2026-12-30', description: 'Something', done: false };
  for (const [wrong, says, field] of REFUSED_FIELDS) {
    const item = { ...whole, ...wrong };
    const refused = withTemporary(emptyMoss(), item);
    assert.match(refused.refusal, says, JSON.stringify(wrong));
    assert.equal(refused.field, field, JSON.stringify(wrong));
    const read = readMossText(JSON.stringify({ ...emptyMoss(), temporary: [{ id: 1, ...item }] }));
    assert.equal(read.ok, false, JSON.stringify(wrong));
    assert.match(read.reason, says);
    assert.match(read.reason, /^That moss cannot be read: /);
  }
  assert.equal(withTemporary(emptyMoss(), { ...whole, kind: 'event', start: '10:00', end: '10:00' }).refusal, undefined);
});

// ----- the reader -----

test('a moss reads back as it was written, without what this site does not know', () => {
  const rows = [taskRow('Sweep', 2), taskRow('Sweep', null)];
  const moss = movedUpTo(checking(aMossWith({ date: '2026-12-30' }, { kind: 'event', date: '2026-12-30', start: '08:00' }), rows, 0, 1), '2026-12-27');
  assert.deepEqual(readMossText(JSON.stringify(moss)), { ok: true, moss });
  assert.deepEqual(readMossText(JSON.stringify({ ...moss, mood: 'damp' })), { ok: true, moss });
  assert.deepEqual(readMossText(JSON.stringify(emptyMoss())), { ok: true, moss: emptyMoss() });
});

test('what is not a moss is refused in a sentence, and never throws', () => {
  const NOT_ONE = 'That is not a Fort Knight moss this site can read.';
  const meta = emptyMoss().meta;
  for (const text of [undefined, null, '', 'not json', 'null', '[]', '7', '{}', '{"meta":null}', JSON.stringify({ ...emptyMoss(), meta: { ...meta, format: 'fort-knight-keep' } }), ...[0, 1.5, '1', null].map((version) => JSON.stringify({ ...emptyMoss(), meta: { ...meta, version } }))]) {
    assert.deepEqual(readMossText(text), { ok: false, reason: NOT_ONE }, String(text));
  }
  const refusalOf = (part) => {
    const read = readMossText(JSON.stringify({ ...emptyMoss(), ...part }));
    assert.equal(read.ok, false, JSON.stringify(part));
    return read.reason;
  };
  assert.match(refusalOf({ meta: { ...meta, version: 2 } }), /newer version of this site/);
  for (const fortnightStart of ['2026-02-30', 'soon', 5, undefined]) assert.match(refusalOf({ fortnightStart }), /does not start on a real date/);
  const check = { mark: 'm', rowNumber: 2, place: 0 };
  for (const checked of [null, [], {}, { Tasks: [] }, { Tasks: {}, Events: [] }, ...[null, 'm', { ...check, mark: '' }, { ...check, mark: 3 }, { ...check, rowNumber: 0 }, { ...check, rowNumber: '2' }, { ...check, rowNumber: undefined }, { ...check, place: -1 }, { ...check, place: null }].map((bad) => ({ Tasks: [bad], Events: [] }))]) {
    assert.match(refusalOf({ checked }), /what is checked off is damaged/);
  }
  for (const temporary of [null, {}, 'x']) assert.match(refusalOf({ temporary }), /temporary tasks and events is damaged/);
  assert.match(refusalOf({ temporary: [null] }), /either a task or an event/);
  const [item] = aMossWith({ date: '2026-12-30' }).temporary;
  for (const id of [0, 1.5, '1', null]) assert.match(refusalOf({ temporary: [{ ...item, id }] }), /number of its own/);
  assert.match(refusalOf({ temporary: [item, item] }), /the same number/);
});

// ----- which fortnight -----

test('a moss is stale while it holds a check or something dated before the fortnight showing', () => {
  const start = '2026-12-13';
  const next = '2027-01-03';
  const checked = { ...checking(emptyMoss(), [taskRow('Sweep', 2)], 0), fortnightStart: start };
  assert.deepEqual([isStale(checked, start), isStale(checked, next), isStale(checked, null)], [false, true, false]);
  assert.equal(isStale({ ...checked, fortnightStart: null }, next), false, 'one whose fortnight is not known never is');
  assert.equal(movedUpTo(checked, next), checked);
  const inTheTransitionWeek = { ...aMossWith({ date: '2026-12-29' }), fortnightStart: start };
  assert.equal(isStale(inTheTransitionWeek, next), true);
  const ahead = { ...aMossWith({ date: next }), fortnightStart: start };
  assert.equal(isStale(ahead, next), false);
  assert.equal(movedUpTo(ahead, next).fortnightStart, next);
  assert.equal(movedUpTo(emptyMoss(), start).fortnightStart, start, 'a new one is of the fortnight showing');
  assert.equal(movedUpTo(ahead, null), ahead);
  assert.equal(movedUpTo({ ...ahead, fortnightStart: next }, start).fortnightStart, next, 'it never moves back');
});

// ----- resets -----

test('Reset tasks and Reset events uncheck their own kind and erase nothing', () => {
  let moss = aMossWith({ date: '2026-12-14', done: true }, { kind: 'event', date: '2026-12-14', done: true });
  moss = checking(moss, [taskRow('Sweep', 2)], 0);
  moss = withCheck(moss, 'Events', [{ mark: rowMark('Events', [['Description', 'Choir']]), rowNumber: 2 }], 0, true);
  const summary = (reset) => [reset.checked.Tasks.length, reset.checked.Events.length, reset.temporary.map((item) => item.done)];
  assert.deepEqual(summary(resetTasks(moss)), [0, 1, [false, true]]);
  assert.deepEqual(summary(resetEvents(moss)), [1, 0, [true, false]]);
});

test('a time zone west of Greenwich changes no date', () => {
  const zoneBefore = process.env.TZ;
  try {
    for (const [zone, minutesBehind] of [['UTC', 0], ['America/Phoenix', 420]]) {
      process.env.TZ = zone;
      assert.equal(new Date(2026, 11, 13).getTimezoneOffset(), minutesBehind, 'the zone took');
      const day = (number) => formatIsoDate(new Date(Date.UTC(2026, 11, 12 + number)));
      const dates = Array.from({ length: 14 }, (unused, index) => day(index + 1));
      // Before the fortnight, its first and last days, the transition week after it, the next one's first day, and later.
      const nextStart = day(22);
      const moss = { ...aMossWith(...[day(0), day(1), day(14), day(15), day(21), nextStart, day(40)].map((date) => ({ date, done: true }))), fortnightStart: day(1) };
      assert.equal(readMossText(JSON.stringify(moss)).ok, true);
      assert.equal(listOf(moss, 'task', '2026-12-13').length, 1);
      assert.deepEqual(outsideTheseDays(moss, 'task', dates).map((item) => item.date), [day(0), day(15), day(21), nextStart, day(40)]);
      assert.equal(outsideTheseDays(moss, 'task', []).length, 7);
      assert.deepEqual(outsideTheseDays(moss, 'event', []), []);

      const checked = checking(moss, [taskRow('Sweep', 2)], 0);
      const current = resetFortnight(checked, { isStale: false, lastDate: day(14), currentStart: day(1), today: day(3) });
      assert.deepEqual(datesOf(current), [day(15), day(21), nextStart, day(40)]);
      assert.deepEqual([current.fortnightStart, countsOf(current).checked], ['2026-12-13', 0]);

      assert.equal(isStale(checked, nextStart), true);
      const stale = resetFortnight(checked, { isStale: true, lastDate: day(35), currentStart: nextStart, today: day(23) });
      assert.deepEqual(datesOf(stale), [nextStart, day(40)], 'the transition week goes with the fortnight before it');
      assert.equal(stale.fortnightStart, nextStart);

      const undated = resetFortnight(checked, { isStale: false, lastDate: null, currentStart: null, today: day(14) });
      assert.deepEqual(datesOf(undated), [day(15), day(21), nextStart, day(40)]);
      assert.equal(undated.fortnightStart, null);
    }
  } finally {
    if (zoneBefore === undefined) delete process.env.TZ;
    else process.env.TZ = zoneBefore;
  }
});

test('a day lists its timed events first, in order', () => {
  const moss = aMossWith(...[null, '14:30', '09:00', null].map((start, index) => ({ kind: 'event', date: '2026-12-14', start, description: String(index) })));
  assert.deepEqual(listOf(moss, 'event', '2026-12-14').map((item) => item.description), ['2', '1', '0', '3']);
});

// ----- what was not done -----

test('what was not done is listed by day, for the kinds asked, and copied as text', () => {
  const item = (name, kind, isItemChecked = false) => ({ name, kind, isChecked: isItemChecked });
  const days = [
    { label: 'Sunday, December 13', items: [item('Sweep', 'task'), item('Dust', 'task', true), item('Choir,\n7:00 PM', 'event')] },
    { label: 'Monday, December 14', items: [item('Dentist', 'event')] },
    { label: 'Day 3', items: [item('Wash', 'task', true)] },
  ];
  assert.deepEqual(notDone(days, ['task']), [{ label: 'Sunday, December 13', items: [item('Sweep', 'task')] }]);
  assert.equal(notDoneAsText(notDone(days, ['task', 'event'])), 'Sunday, December 13\n- Sweep\n- Choir, 7:00 PM\n\nMonday, December 14\n- Dentist');
  assert.deepEqual(notDone(days.slice(2), ['task', 'event']), []);
  assert.equal(notDoneAsText([]), '');
});

// ----- the store -----

const adding = (description) => (moss) => withTemporary(moss, { kind: 'task', date: '2026-12-30', description }).moss;

test('a change starts from what is stored, and is announced once storage holds it', async () => {
  assert.deepEqual(storedMoss(PROFILE), { none: true });
  let storedWhenAnnounced;
  document.dispatchEvent = (event) => { announced.push(event.type); storedWhenAnnounced = storedMoss(PROFILE).moss.temporary.length; };
  const outcomes = await Promise.all([changeMoss(PROFILE, adding('Sweep')), changeMoss(PROFILE, adding('Dust'))]);
  assert.deepEqual(outcomes.map((outcome) => outcome.ok), [true, true]);
  assert.deepEqual(storedMoss(PROFILE).moss.temporary.map((item) => [item.id, item.description]), [[1, 'Sweep'], [2, 'Dust']]);
  assert.deepEqual(outcomes[1].moss, storedMoss(PROFILE).moss);
  assert.deepEqual([announced, storedWhenAnnounced], [[MOSS_CHANGED_EVENT, MOSS_CHANGED_EVENT], 2]);
  assert.deepEqual(mossProfileIds(), [PROFILE]);
});

test('a change waits for the profiles\' lock, which a rename and a delete hold too, and one never granted is refused', async () => {
  const asked = [];
  theBrowsersLocks({ request: async (name, options, operation) => { asked.push(name); return operation({ name }); } });
  assert.equal((await changeMoss(PROFILE, adding('Sweep'))).ok, true);
  assert.deepEqual(asked, ['beinsiculous.profiles']);
  const before = storedMossText(PROFILE);
  theBrowsersLocks({ request: async () => { throw Object.assign(new Error('waited'), { name: 'TimeoutError' }); } });
  assert.deepEqual(await changeMoss(PROFILE, adding('Dust')), { ok: false, reason: 'Another tab is saving. Try again.' });
  assert.equal(storedMossText(PROFILE), before);
});

test('a change that is refused, breaks the format or throws stores nothing and says why', async (context) => {
  context.mock.method(console, 'warn', () => {});
  await changeMoss(PROFILE, adding('Sweep'));
  const before = storedMossText(PROFILE);
  announced = [];
  assert.deepEqual(await changeMoss(PROFILE, () => ({ refusal: 'No.' })), { ok: false, reason: 'No.' });
  assert.match((await changeMoss(PROFILE, (moss) => ({ ...moss, fortnightStart: '2026-02-30' }))).reason, /real date/);
  assert.match((await changeMoss(PROFILE, () => { throw new Error('a mistake'); })).reason, /nothing was changed/);
  assert.equal(storedMossText(PROFILE), before);
  assert.deepEqual(announced, []);
});

test('a write the browser refuses leaves the moss as it was', async () => {
  await changeMoss(PROFILE, adding('Sweep'));
  const before = storedMossText(PROFILE);
  announced = [];
  localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  const outcome = await changeMoss(PROFILE, adding('Dust'));
  assert.equal(outcome.ok, false);
  assert.match(outcome.reason, /would not store that/);
  assert.equal(storedMossText(PROFILE), before);
  assert.deepEqual(announced, []);
});

test('nothing is written for a profile that is gone', async () => {
  const outcome = await changeMoss('rowan', adding('Sweep'));
  assert.equal(outcome.ok, false);
  assert.match(outcome.reason, /no profile called rowan any more/);
  assert.deepEqual(mossProfileIds(), []);
});

test('a stored moss that cannot be read is written over only when that is asked for', async () => {
  localStorage.setItem(mossKey(PROFILE), 'damp');
  const stored = storedMoss(PROFILE);
  assert.equal(stored.unreadable, true);
  assert.match(stored.reason, /not a Fort Knight moss/);
  assert.equal((await changeMoss(PROFILE, adding('Sweep'))).ok, false);
  assert.equal(storedMossText(PROFILE), 'damp');
  assert.equal((await changeMoss(PROFILE, adding('Sweep'), { overUnreadable: true })).ok, true);
  assert.equal(storedMoss(PROFILE).moss.temporary.length, 1);
});

// ----- the moss and its profile -----

test('a moss moves with its profile on a rename, and is deleted with it', async () => {
  await changeMoss(PROFILE, adding('Sweep'));
  const text = storedMossText(PROFILE);
  announced = [];
  assert.equal(renameProfileWithKeep(PROFILE, 'Rowan'), 'rowan');
  assert.deepEqual([storedMossText('rowan'), storedMossText(PROFILE)], [text, null]);
  assert.equal(announced.includes(MOSS_CHANGED_EVENT), true);
  deleteProfileWithKeep('rowan');
  assert.deepEqual(mossProfileIds(), []);
});

test('a rename the browser refuses leaves the moss under the old name', async () => {
  await changeMoss(PROFILE, adding('Sweep'));
  localStorage.setItem(keepKey(PROFILE), 'a keep');
  const before = new Map(localStorage.items);
  const { setItem } = FakeStorage.prototype;
  localStorage.setItem = function refuseTheSettings(key, value) {
    if (key === 'fortknight.user-settings') throw new Error('QuotaExceededError');
    setItem.call(this, key, value);
  };
  assert.throws(() => renameProfileWithKeep(PROFILE, 'Rowan'), /QuotaExceededError/);
  assert.deepEqual(new Map(localStorage.items), before);
});

test('no new profile takes a name a moss is stored under', () => {
  localStorage.setItem(mossKey('rowan'), 'anything');
  const settings = loadSettings();
  assert.deepEqual(profileIds(settings), [PROFILE]);
  assert.throws(() => newProfileId(settings, 'Rowan'), /A moss is already saved on this device under the name rowan\. Choose another name, or delete that moss on the Profile page\.$/);
  assert.equal(takenProfileIds(settings).includes('rowan'), true);
  assert.throws(() => renameProfileWithKeep(PROFILE, 'Rowan'), /A moss is already saved/);
});

test('a moss under a name no profile has is listed, and deleting it frees the name', async () => {
  await changeMoss(PROFILE, adding('Sweep'));
  localStorage.setItem(mossKey('rowan'), 'anything');
  assert.deepEqual(mossesWithoutAProfile(), ['rowan']);
  const asked = [];
  theBrowsersLocks({ request: async (name, options, operation) => { asked.push(name); return operation({ name }); } });
  announced = [];
  assert.deepEqual(await deleteMoss('rowan'), { ok: true });
  assert.deepEqual([asked, announced], [['beinsiculous.profiles'], [MOSS_CHANGED_EVENT]]);
  assert.deepEqual([mossesWithoutAProfile(), mossProfileIds()], [[], [PROFILE]]);
  assert.equal(newProfileId(loadSettings(), 'Rowan'), 'rowan');
});

test('a moss that could not be deleted is said to be still here', async () => {
  await changeMoss(PROFILE, adding('Sweep'));
  announced = [];
  theBrowsersLocks({ request: async () => { throw Object.assign(new Error('waited'), { name: 'TimeoutError' }); } });
  assert.deepEqual(await deleteMoss(PROFILE), { ok: false, reason: 'Another tab is saving. Try again.' });
  theBrowsersLocks(undefined);
  localStorage.removeItem = () => { throw new Error('blocked'); };
  assert.match((await deleteMoss(PROFILE)).reason, /it is still here/);
  assert.equal(storedMoss(PROFILE).moss.temporary.length, 1);
  assert.deepEqual(announced, []);
});
