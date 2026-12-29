// A keep comes back to its Champion: the file is checked, each change its holder asks for is sorted
// against the Champion's own slab, and the approved ones go into the slab. The household is invented.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { describeChange } from '../src/lib/keeps/changes.js';
import { keepKey } from '../src/lib/keeps/keep-store.js';
import { keepsOfSlab } from '../src/lib/keeps/keeps-of-slab.js';
import { withKnightsEdits } from '../src/lib/keeps/knights-keep.js';
import { readKeepText } from '../src/lib/keeps/read-keep.js';
import { readReturnedKeep, sortKnightsChanges, takeReturnedGuestsKeep, takeReturnedKeep } from '../src/lib/keeps/returned-keep.js';
import { saveEdits, slabTextsOf } from '../src/lib/keeps/saved-slab.js';
import { slabKey, slabOfText, slabText, storedSavedSlabText, storedSlabText } from '../src/lib/keeps/slab-store.js';
import { takeChanges } from '../src/lib/keeps/take-changes.js';
import { createProfile, loadSettings, saveSettings } from '../src/lib/shared/user-settings.js';
import { readSlab } from '../src/lib/slab/read-slab.js';
import { buildSlabFile, inventedTabs, inventedTabsMoved, inventedTabsWithStars, rowsOf, withAGuestsKeep } from './slab_fixture.mjs';

const PROFILE = 'vale-fort';
const JUNIPER = Object.freeze({ type: 'Knight', person: 'JV' });

class FakeStorage {
  constructor() { this.items = new Map(); }
  get length() { return this.items.size; }
  key(index) { return [...this.items.keys()][index] ?? null; }
  getItem(key) { return this.items.has(key) ? this.items.get(key) : null; }
  setItem(key, value) { this.items.set(key, String(value)); }
  removeItem(key) { this.items.delete(key); }
}

beforeEach(() => {
  globalThis.localStorage = new FakeStorage();
  globalThis.Event = class { constructor(type) { this.type = type; } };
  globalThis.document = { dispatchEvent() {} };
});

/** A Champion's profile holding the household's slab and the fort it makes. Returns every keep the
 *  slab makes, by its person's code, each read as a stored one is. */
async function championsProfile(tabs = inventedTabs(), slabName = 'FortKnight.xlsx') {
  const settings = loadSettings();
  createProfile(settings, 'Vale Fort');
  saveSettings(settings);
  const bytes = buildSlabFile(tabs);
  const made = await keepsOfSlab(bytes, slabName.replace('.xlsx', ''));
  assert.equal(made.ok, true, made.reason);
  localStorage.setItem(slabKey(PROFILE), slabText(slabName, bytes));
  localStorage.setItem(keepKey(PROFILE), JSON.stringify(made.holders.find((holder) => holder.type === 'Champion').keep));
  return Object.fromEntries(made.holders.filter((holder) => holder.made).map((holder) => [holder.person, readKeepText(JSON.stringify(holder.keep)).keep]));
}

function edited(keep, edits) {
  const result = withKnightsEdits(keep, edits);
  assert.equal(result.ok, true, result.reason);
  return result.keep;
}

/** A copy of a keep to change the way a text editor would, with no site involved. */
const inItsFile = (keep) => JSON.parse(JSON.stringify(keep));
const stoneOf = (keep, tab) => keep.stones.find((stone) => Object.hasOwn(stone.tabs, tab));
const placeOf = (keep, tab, rowNumber) => stoneOf(keep, tab).rowNumbers[tab].indexOf(rowNumber);
const rowOf = (keep, tab, rowNumber) => stoneOf(keep, tab).tabs[tab][placeOf(keep, tab, rowNumber)];

/** Add a row to a tab of a keep in its file, with the lists beside the rows kept in step. */
function addInItsFile(keep, tab, cells, rowNumber = null) {
  const stone = stoneOf(keep, tab);
  stone.tabs[tab].push(cells);
  stone.rowNumbers[tab].push(rowNumber);
  stone.formulas[tab].push([]);
  stone.fixed[tab].push(false);
}

function removeInItsFile(keep, tab, rowNumber) {
  const stone = stoneOf(keep, tab);
  const place = placeOf(keep, tab, rowNumber);
  for (const list of [stone.tabs[tab], stone.rowNumbers[tab], stone.formulas[tab], stone.fixed[tab]]) list.splice(place, 1);
}

/** Answers for takeReturnedKeep: `approve` picks among the sorted entries the changes to take, and
 *  what was asked is kept to look at. */
function answering({ approve = (sorted) => sorted.filter((entry) => entry.status === 'ready').map((entry) => entry.change), savedChanges = null } = {}) {
  const asked = { savedChanges: [], sorted: null };
  return {
    asked,
    askAboutSavedChanges: async (count) => { asked.savedChanges.push(count); return savedChanges; },
    askAboutChanges: async (sorted) => { asked.sorted = sorted; return approve(sorted); },
  };
}

const take = (keep, questions, holder = JUNIPER) => takeReturnedKeep({ profileId: PROFILE, holder, text: JSON.stringify(keep) }, questions);
const profilesSlab = async () => readSlab(slabOfText(storedSlabText(PROFILE)).bytes);
const tasksOfSlab = async () => (await profilesSlab()).tabs.Tasks.map((row) => row.Description);
const storedFort = () => readKeepText(localStorage.getItem(keepKey(PROFILE))).keep;
const reasonOf = (sorted, pattern) => sorted.find((entry) => pattern.test(describeChange(entry.change)))?.reason;
const everything = () => JSON.stringify([...localStorage.items].sort());

/** JV's keep with a task changed, one removed and one added, as the options page writes them. */
function withThreeChanges(keep) {
  return edited(keep, [
    { kind: 'set', tab: 'Tasks', rowIndex: placeOf(keep, 'Tasks', 4), header: 'Description', value: 'Pack the swimming bag' },
    { kind: 'remove', tab: 'Tasks', rowIndex: placeOf(keep, 'Tasks', 7) },
    { kind: 'append', tab: 'Tasks', cells: { 'Day Key': '11', Category: 'JV', Subject: 'School', Description: 'Return the library books' } },
  ]);
}

// ----- the file -----

test('a file that is not a keep, a Champion\'s on a knight\'s row, another knight\'s and another fort\'s are each refused in a sentence', async () => {
  const keeps = await championsProfile();
  assert.match(readReturnedKeep('{"meta": {}}', JUNIPER, 'FortKnight').reason, /not a keep|not .*keep/i);
  assert.equal(readReturnedKeep('not json', JUNIPER, 'FortKnight').reason, 'That file is not readable JSON.');
  assert.equal(readReturnedKeep(JSON.stringify(keeps.RV), JUNIPER, 'FortKnight').reason, 'That file is RV’s fort, and Upload was pressed on JV’s keep.');
  assert.equal(readReturnedKeep(JSON.stringify(keeps.AV), JUNIPER, 'FortKnight').reason, 'That file is AV’s keep, and Upload was pressed on JV’s keep.');
  // A file that says it is a Champion's and JV's is no knight's keep either.
  const claimed = inItsFile(keeps.JV);
  claimed.meta.type = 'Champion';
  assert.equal(readReturnedKeep(JSON.stringify(claimed), JUNIPER, 'FortKnight').reason, 'That file is JV’s fort, and Upload was pressed on JV’s keep.');
  const elsewhere = inItsFile(keeps.JV);
  elsewhere.meta.fort = 'Hollow Fort';
  assert.equal(readReturnedKeep(JSON.stringify(elsewhere), JUNIPER, 'FortKnight').reason, 'That file is of the fort Hollow Fort, and this profile’s slab is the fort FortKnight’s.');
  const before = everything();
  const outcome = await take(elsewhere, answering());
  assert.equal(outcome.status, 'refused');
  assert.equal(everything(), before);
});

test('a bad file is refused before any question about saved changes', async () => {
  const keeps = await championsProfile();
  assert.equal((await saveEdits(slabTextsOf(PROFILE), [{ kind: 'set', tab: 'Tasks', rowNumber: 2, header: 'Description', value: 'Beat the mats' }])).ok, true);
  const questions = answering({ savedChanges: 'make' });
  const outcome = await take(keeps.AV, questions);
  assert.equal(outcome.status, 'refused');
  assert.deepEqual(questions.asked.savedChanges, []);
  assert.notEqual(storedSavedSlabText(PROFILE), null);
});

// ----- what is taken -----

test('a keep as it was handed out asks for nothing', async () => {
  const keeps = await championsProfile();
  const before = everything();
  const questions = answering();
  assert.deepEqual(await take(keeps.JV, questions), { status: 'same', settled: null });
  assert.equal(questions.asked.sorted, null);
  assert.equal(everything(), before);
});

test('an approved change, added row and removal each reach the slab and the fort made from it, and a left one does not', async () => {
  const keeps = await championsProfile();
  const returned = edited(withThreeChanges(keeps.JV), [
    { kind: 'set', tab: 'Events', rowIndex: placeOf(keeps.JV, 'Events', 2), header: 'Description', value: 'Library film hour' },
  ]);
  const questions = answering({ approve: (sorted) => sorted.filter((entry) => entry.change.tab === 'Tasks').map((entry) => entry.change) });
  const outcome = await take(returned, questions);
  assert.equal(outcome.status, 'taken');
  assert.deepEqual(questions.asked.sorted.map((entry) => entry.status), ['ready', 'ready', 'ready', 'ready']);
  assert.equal(outcome.taken.length, 3);
  assert.equal(outcome.stored, 'remade');
  assert.deepEqual(outcome.notTaken, ['Events, row 2: Description changed from “Library story hour” to “Library film hour”. Not taken: You left it.']);
  const tasks = await tasksOfSlab();
  assert.equal(tasks.includes('Pack the swimming bag'), true);
  assert.equal(tasks.includes('Brush Biscuit'), false);
  assert.equal(tasks.includes('Return the library books'), true);
  assert.equal((await profilesSlab()).tabs.Events[0].Description, 'Library story hour');
  // The Overview draws the profile's stored fort, which is made again from the slab.
  const fortsTasks = stoneOf(storedFort(), 'Tasks').tabs.Tasks.map((row) => row.Description);
  assert.equal(fortsTasks.includes('Pack the swimming bag') && fortsTasks.includes('Return the library books') && !fortsTasks.includes('Brush Biscuit'), true);
  assert.equal(storedSavedSlabText(PROFILE), null);
});

test('Cancel stores nothing, and so does approving nothing', async () => {
  const keeps = await championsProfile();
  const returned = withThreeChanges(keeps.JV);
  const before = everything();
  assert.deepEqual(await take(returned, answering({ approve: () => null })), { status: 'cancelled', settled: null });
  const nothing = await take(returned, answering({ approve: () => [] }));
  assert.equal(nothing.status, 'taken');
  assert.deepEqual([nothing.taken, nothing.stored, nothing.notTaken.length], [[], null, 3]);
  assert.equal(everything(), before);
});

test('a keep edited in its file, with no site involved, shows its changes', async () => {
  const keeps = await championsProfile();
  const returned = inItsFile(keeps.JV);
  rowOf(returned, 'Tasks', 4).Description = 'Pack the swimming bag';
  rowOf(returned, 'Friends&Family', 3).Shirt = 'L';
  addInItsFile(returned, 'Tasks', { 'Day Key': 6, Category: 'JV', Subject: 'Pets', Description: 'Clip Biscuit’s claws' });
  const questions = answering();
  const outcome = await take(returned, questions);
  assert.equal(outcome.status, 'taken');
  assert.equal(outcome.taken.length, 3);
  assert.equal((await tasksOfSlab()).includes('Clip Biscuit’s claws'), true);
  assert.equal((await profilesSlab()).tabs['Friends&Family'].find((row) => row.Code === 'JV').Shirt, 'L');
});

test('the same keep taken in twice adds nothing the second time', async () => {
  const keeps = await championsProfile();
  const returned = withThreeChanges(keeps.JV);
  assert.equal((await take(returned, answering())).taken.length, 3);
  const slabAfterTheFirst = storedSlabText(PROFILE);
  const questions = answering({ approve: (sorted) => sorted.filter((entry) => entry.status === 'ready').map((entry) => entry.change) });
  const second = await take(returned, questions);
  assert.deepEqual(questions.asked.sorted.map((entry) => entry.status), ['rejected', 'rejected', 'already-there']);
  assert.equal(questions.asked.sorted[0].reason, 'The slab already says this.');
  assert.deepEqual(second.taken, []);
  assert.equal(storedSlabText(PROFILE), slabAfterTheFirst);
});

test('a row changed in the slab since the keep was handed out is rejected', async () => {
  const keeps = await championsProfile();
  const returned = withThreeChanges(keeps.JV);
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks')[3][3] = 'Pack the gym bag';
  localStorage.setItem(slabKey(PROFILE), slabText('FortKnight.xlsx', buildSlabFile(tabs)));
  const questions = answering();
  const outcome = await take(returned, questions);
  assert.equal(reasonOf(questions.asked.sorted, /row 4/), 'Row 4 of the slab’s Tasks tab is not as it was when this change was made.');
  assert.equal(outcome.taken.length, 2);
  assert.equal((await tasksOfSlab()).includes('Pack the gym bag'), true);
});

test('a keep that comes back naming a guest Guest is rejected: only the Champion names the row of the Guest\'s keep', async () => {
  const tabs = withAGuestsKeep(inventedTabs());
  rowsOf(tabs, 'Friends&Family')[2][17] = 'CR';
  const keeps = await championsProfile(tabs);
  const keep = inItsFile(keeps.JV);
  rowOf(keep, 'Friends&Family', 6).Name = 'guest';
  const sorted = sortKnightsChanges(await profilesSlab(), keep, 'JV', 'FortKnight');
  assert.deepEqual(sorted.map((entry) => [entry.status, entry.reason]), [['rejected', 'The name Guest is the row of the Guest’s keep, which only the fort’s Champion names.']]);
  // Upload pressed on a knight's row with the Guest's keep chosen says whose file it is without a code.
  const outcome = await take(keeps.GS, answering());
  assert.deepEqual([outcome.status, outcome.reason], ['refused', 'That file is the Guest’s keep, and Upload was pressed on JV’s keep.']);
});

test('a change to Code, Keep, Responsibility or a formula, to a row not theirs, an added Work row, a removed Friends&Family row and a task renamed to someone not theirs are each rejected with a reason', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks')[6][2] = { formula: 'UPPER("pets")', text: 'PETS' };
  const keeps = await championsProfile(tabs);
  const slab = await profilesSlab();
  const sortedOf = (keep) => sortKnightsChanges(slab, keep, 'JV', 'FortKnight');
  const only = (keep) => {
    const sorted = sortedOf(keep);
    assert.equal(sorted.length, 1, JSON.stringify(sorted));
    return sorted[0];
  };
  const changing = (change) => {
    const keep = inItsFile(keeps.JV);
    change(keep);
    return keep;
  };
  for (const header of ['Code', 'Keep', 'Responsibility']) {
    const entry = only(changing((keep) => { rowOf(keep, 'Friends&Family', 3)[header] = header === 'Keep' ? 'Champion' : 'RV'; }));
    assert.deepEqual([entry.status, entry.reason], ['rejected', `${header} is changed by the fort’s Champion only.`]);
  }
  assert.equal(only(changing((keep) => { rowOf(keep, 'Tasks', 7).Subject = 'Dogs'; })).reason, 'The Subject cell of row 7 of the slab’s Tasks tab holds a formula, which is changed in the spreadsheet.');
  // A row the file says it was handed, which the slab says is AV's.
  const notTheirs = only(changing((keep) => {
    addInItsFile(keep, 'Tasks', { 'Day Key': 5, Category: 'AV', Subject: 'Garden', Description: 'Pull up the tomatoes' }, 5);
    stoneOf(keep, 'Tasks').handedOut.Tasks.push({ rowNumber: 5, cells: { 'Day Key': 5, Category: 'AV', Subject: 'Garden', Description: 'Water the tomatoes' } });
  }));
  assert.deepEqual([notTheirs.status, notTheirs.reason], ['rejected', 'Row 5 of the slab’s Tasks tab is not JV’s to change.']);
  assert.equal(only(changing((keep) => addInItsFile(keep, 'Work', { Block: 'Small hours', Timeframe: '1:00 AM - 3:00 AM' }))).reason, 'The Work tab is the fort’s, and only its Champion changes it.');
  assert.equal(only(changing((keep) => removeInItsFile(keep, 'Friends&Family', 3))).reason, 'A row is removed on the Friends&Family tab by the fort’s Champion only.');
  // A Category the knight wrote names only their people, as their own Save holds it: not another
  // knight, not another knight beside themselves, and nothing that is not a person.
  const NAMES_SOMEONE_ELSE = 'Category has to name JV or someone JV is responsible for, and nobody else.';
  for (const written of ['AV', 'JV & AV', 'JV & RV', 'JV & ', 'JV & Cleaning', null]) {
    assert.equal(only(changing((keep) => { rowOf(keep, 'Tasks', 4).Category = written; })).reason, NAMES_SOMEONE_ELSE, String(written));
    assert.equal(only(changing((keep) => addInItsFile(keep, 'Tasks', { 'Day Key': 3, Category: written, Subject: 'Letters', Description: 'Post the letters' }))).reason, NAMES_SOMEONE_ELSE, String(written));
  }
  // A row of another person's that the keep was never handed is no request at all.
  assert.deepEqual(sortedOf(changing((keep) => addInItsFile(keep, 'Tasks', { 'Day Key': 5, Category: 'AV', Subject: 'Garden', Description: 'Pull up the tomatoes' }, 5))), []);
  // Every one of them together goes nowhere near the slab.
  const before = storedSlabText(PROFILE);
  const outcome = await take(changing((keep) => {
    rowOf(keep, 'Friends&Family', 3).Code = 'RV';
    addInItsFile(keep, 'Work', { Block: 'Small hours', Timeframe: '1:00 AM - 3:00 AM' });
    rowOf(keep, 'Tasks', 4).Category = 'AV';
  }), answering());
  assert.deepEqual([outcome.status, outcome.taken, outcome.notTaken.length], ['taken', [], 3]);
  assert.match(outcome.notTaken.join('\n'), /Code is changed by the fort’s Champion only\./);
  assert.match(outcome.notTaken.join('\n'), /The Work tab is the fort’s/);
  assert.match(outcome.notTaken.join('\n'), /Category has to name JV or someone JV is responsible for/);
  assert.equal(storedSlabText(PROFILE), before);
});

test('a task for a royal the knight is responsible for is taken in, and one for a royal they are not is rejected', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Friends&Family')[2][17] = 'GF';
  rowsOf(tabs, 'Tasks').push([4, 'GF', 'Visits', 'Drive to the clinic']);
  const keeps = await championsProfile(tabs);
  const returned = edited(keeps.JV, [
    { kind: 'append', tab: 'Tasks', cells: { 'Day Key': '6', Category: 'GF', Subject: 'Visits', Description: 'Collect the prescription' } },
    { kind: 'set', tab: 'Tasks', rowIndex: placeOf(keeps.JV, 'Tasks', 9), header: 'Description', value: 'Drive to the surgery' },
  ]);
  const outcome = await take(returned, answering());
  assert.equal(outcome.taken.length, 2);
  const tasks = await tasksOfSlab();
  assert.equal(tasks.includes('Collect the prescription') && tasks.includes('Drive to the surgery'), true);
  // The same file against a slab that no longer makes JV responsible for GF.
  const without = inventedTabs();
  rowsOf(without, 'Tasks').push([4, 'GF', 'Visits', 'Drive to the clinic']);
  const slab = await readSlab(buildSlabFile(without));
  const sorted = sortKnightsChanges(slab, returned, 'JV', 'FortKnight');
  assert.deepEqual(sorted.map((entry) => entry.status), ['rejected', 'rejected']);
  assert.equal(sorted[0].reason, 'Row 9 of the slab’s Tasks tab is not JV’s to change.');
});

test('a cell under a column the fort keeps off the screen, and a time, go into the slab as the kinds they are', async () => {
  const keeps = await championsProfile(inventedTabsWithStars());
  const returned = edited(keeps.JV, [
    { kind: 'set', tab: 'Friends&Family', rowIndex: placeOf(keeps.JV, 'Friends&Family', 3), header: 'Shirt', value: 'L' },
    { kind: 'set', tab: 'Events', rowIndex: placeOf(keeps.JV, 'Events', 2), header: 'Estimated Start', value: '10:30' },
  ]);
  const outcome = await take(returned, answering());
  assert.deepEqual([outcome.taken.length, outcome.notTaken], [2, []]);
  const slab = await profilesSlab();
  assert.equal(slab.tabs['Friends&Family'].find((row) => row.Code === 'JV').Shirt, 'L');
  assert.equal(slab.tabs.Events[0]['Estimated Start'], '10:30');
  assert.equal(slab.tabs.Events[0]['Estimated End'], '11:00');
  // The same keep a second time asks for what the slab already says.
  const again = answering();
  await take(returned, again);
  assert.deepEqual(again.asked.sorted.map((entry) => entry.reason), ['The slab already says this.', 'The slab already says this.']);
});

// ----- changes that stop the slab reading -----

test('three changes of which one stops the slab reading keep the other two', async () => {
  const keeps = await championsProfile();
  const returned = inItsFile(keeps.JV);
  rowOf(returned, 'Tasks', 4).Description = 'Pack the swimming bag';
  rowOf(returned, 'Tasks', 7)['Day Key'] = 99;
  addInItsFile(returned, 'Tasks', { 'Day Key': 6, Category: 'JV', Subject: 'Pets', Description: 'Clip Biscuit’s claws' });
  const outcome = await take(returned, answering());
  assert.equal(outcome.taken.length, 2);
  assert.equal(outcome.notTaken.length, 1);
  assert.match(outcome.notTaken[0], /^Tasks, row 7: Day Key changed from 9 to 99\. Not taken: .*a day key/);
  const tasks = await tasksOfSlab();
  assert.equal(tasks.includes('Pack the swimming bag') && tasks.includes('Clip Biscuit’s claws'), true);
});

test('two changes that only read together pass together', async () => {
  const bytes = buildSlabFile(inventedTabs());
  const slab = await readSlab(bytes);
  const [first, second] = slab.tabs.Operations;
  const swap = [
    { kind: 'changed', tab: 'Operations', rowNumber: 2, before: { ...first }, after: { ...first, 'Day Key': 2, Weekday: 'Monday', '/MEAL/TASK/': second['/MEAL/TASK/'] } },
    { kind: 'changed', tab: 'Operations', rowNumber: 3, before: { ...second }, after: { ...second, 'Day Key': 1, Weekday: 'Sunday', '/MEAL/TASK/': first['/MEAL/TASK/'] } },
  ];
  assert.equal((await takeChanges(bytes, 'FortKnight', [swap[0]])).taken.length, 0);
  const together = await takeChanges(bytes, 'FortKnight', swap);
  assert.deepEqual([together.taken.length, together.rejected.length], [2, 0]);
  assert.deepEqual((await readSlab(together.bytes)).tabs.Operations.slice(0, 2).map((row) => row['Day Key']), [2, 1]);
});

test('a change that throws while it is sorted rejects itself only', async () => {
  const keeps = await championsProfile();
  const returned = inItsFile(keeps.JV);
  rowOf(returned, 'Tasks', 4).Description = 'Pack the swimming bag';
  // No file holds such a cell. It stands for whatever the sorting of one change might trip on.
  rowOf(returned, 'Tasks', 7).Category = { toString() { throw new Error('a cell that cannot be read'); } };
  const sorted = sortKnightsChanges(await profilesSlab(), returned, 'JV', 'FortKnight');
  assert.deepEqual(sorted.map((entry) => [entry.change.rowNumber, entry.status]), [[4, 'ready'], [7, 'rejected']]);
  assert.equal(sorted[1].reason, 'The site could not work out where this change goes.');
});

// ----- a row shared with other people -----

/** The household with a task JV shares with AV, in row 9, and one the royal GF, whom JV is
 *  responsible for, shares with AV, in row 10. */
function tabsWithSharedTasks() {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Friends&Family')[2][17] = 'GF';
  rowsOf(tabs, 'Tasks').push([3, 'JV & AV', 'Garden', 'Turn the compost'], [4, 'GF&AV', 'Visits', 'Sunday lunch']);
  return tabs;
}

async function sharedRowRemoved(rowNumber, approve) {
  const keeps = await championsProfile(tabsWithSharedTasks());
  const returned = edited(keeps.JV, [{ kind: 'remove', tab: 'Tasks', rowIndex: placeOf(keeps.JV, 'Tasks', rowNumber) }]);
  const questions = answering({ approve });
  const outcome = await take(returned, questions);
  return { outcome, entry: questions.asked.sorted[0], row: (await profilesSlab()).tabs.Tasks.find((task) => task.Description === (rowNumber === 9 ? 'Turn the compost' : 'Sunday lunch')) };
}

test('a removed row that names several people is kept for everyone, kept for the others only, or removed', async () => {
  const kept = await sharedRowRemoved(9, () => []);
  assert.deepEqual(kept.entry.shared.others, ['AV']);
  assert.equal(kept.row.Category, 'JV & AV');
  assert.deepEqual(kept.outcome.notTaken, ['Tasks, row 9: removed. It had Day Key 3, Category “JV & AV”, Subject “Garden”, Description “Turn the compost”. Not taken: You left it.']);

  globalThis.localStorage = new FakeStorage();
  const forTheOthers = await sharedRowRemoved(9, ([entry]) => [entry.shared.withoutTheKnight]);
  assert.equal(forTheOthers.row.Category, 'AV');
  assert.equal(forTheOthers.row.Description, 'Turn the compost');
  assert.deepEqual([forTheOthers.outcome.taken.length, forTheOthers.outcome.notTaken], [1, []]);

  globalThis.localStorage = new FakeStorage();
  const removed = await sharedRowRemoved(9, ([entry]) => [entry.change]);
  assert.equal(removed.row, undefined);
  assert.deepEqual(removed.outcome.notTaken, []);
});

test('a shared row that was one of the knight\'s people\'s has no answer that takes only the knight out', async () => {
  const { entry, row } = await sharedRowRemoved(10, ([sorted]) => [sorted.change]);
  assert.deepEqual([entry.status, entry.shared.others, entry.shared.withoutTheKnight], ['ready', ['GF', 'AV'], null]);
  assert.equal(row, undefined);
});

test('a row handed out as shared keeps its Category through a change to another cell, and its knight may take the other person out of it', async () => {
  const keeps = await championsProfile(tabsWithSharedTasks());
  const slab = await profilesSlab();
  const other = edited(keeps.JV, [{ kind: 'set', tab: 'Tasks', rowIndex: placeOf(keeps.JV, 'Tasks', 9), header: 'Description', value: 'Turn the compost heap' }]);
  assert.deepEqual(sortKnightsChanges(slab, other, 'JV', 'FortKnight').map((entry) => entry.status), ['ready']);
  const alone = inItsFile(keeps.JV);
  rowOf(alone, 'Tasks', 9).Category = 'JV';
  const [entry] = sortKnightsChanges(slab, alone, 'JV', 'FortKnight');
  assert.deepEqual([entry.status, describeChange(entry.change)], ['ready', 'Tasks, row 9: Category changed from “JV & AV” to “JV”.']);
});

test('a row that names one person, and a changed row, are not asked about as shared', async () => {
  const keeps = await championsProfile(tabsWithSharedTasks());
  const returned = edited(keeps.JV, [
    { kind: 'remove', tab: 'Tasks', rowIndex: placeOf(keeps.JV, 'Tasks', 4) },
    { kind: 'set', tab: 'Tasks', rowIndex: placeOf(keeps.JV, 'Tasks', 9), header: 'Description', value: 'Turn the compost heap' },
  ]);
  const sorted = sortKnightsChanges(await profilesSlab(), returned, 'JV', 'FortKnight');
  assert.deepEqual(sorted.map((entry) => [entry.status, entry.shared]), [['ready', undefined], ['ready', undefined]]);
});

test('a day added to Operations in the file is shown and rejected', async () => {
  const keeps = await championsProfile();
  const returned = inItsFile(keeps.JV);
  addInItsFile(returned, 'Operations', { 'Day Key': 14, Weekday: 'Saturday' });
  const [entry] = sortKnightsChanges(await profilesSlab(), returned, 'JV', 'FortKnight');
  assert.deepEqual([entry.status, entry.reason], ['rejected', 'The Operations tab is the fort’s, and only its Champion changes it.']);
});

// ----- changes saved on the site -----

async function withASavedChange() {
  const keeps = await championsProfile();
  assert.equal((await saveEdits(slabTextsOf(PROFILE), [{ kind: 'set', tab: 'Tasks', rowNumber: 2, header: 'Description', value: 'Beat the mats' }])).ok, true);
  return withThreeChanges(keeps.JV);
}

test('with changes saved on the site, the keep is taken in once the saved slab is the profile\'s', async () => {
  const returned = await withASavedChange();
  const questions = answering({ savedChanges: 'make' });
  const outcome = await take(returned, questions);
  assert.deepEqual(questions.asked.savedChanges, [1]);
  assert.deepEqual([outcome.status, outcome.settled, outcome.taken.length], ['taken', 'made', 3]);
  const tasks = await tasksOfSlab();
  assert.equal(tasks.includes('Beat the mats') && tasks.includes('Pack the swimming bag'), true);
  assert.equal(storedSavedSlabText(PROFILE), null);
});

test('with changes saved on the site, deleting them takes the keep into the slab as it was uploaded', async () => {
  const returned = await withASavedChange();
  const outcome = await take(returned, answering({ savedChanges: 'delete' }));
  assert.deepEqual([outcome.status, outcome.settled, outcome.taken.length], ['taken', 'deleted', 3]);
  const tasks = await tasksOfSlab();
  assert.equal(tasks.includes('Shake out the mats') && tasks.includes('Pack the swimming bag'), true);
});

test('with changes saved on the site, Cancel leaves both slabs as they were and asks nothing more', async () => {
  const returned = await withASavedChange();
  const before = everything();
  const questions = answering({ savedChanges: null });
  assert.deepEqual(await take(returned, questions), { status: 'cancelled', settled: null });
  assert.equal(questions.asked.sorted, null);
  assert.equal(everything(), before);
});

test('saved changes that take the knight out of the slab stop the keep, and say what became of them', async () => {
  const keeps = await championsProfile();
  assert.equal((await saveEdits(slabTextsOf(PROFILE), [{ kind: 'set', tab: 'Friends&Family', rowNumber: 3, header: 'Keep', value: 'Guest' }])).ok, true);
  const outcome = await take(withThreeChanges(keeps.JV), answering({ savedChanges: 'make' }));
  assert.deepEqual(outcome, { status: 'refused', reason: 'The slab no longer names JV a Knight’s keep.', settled: 'made' });
});

test('a change another tab saves just after the saved changes were settled stops the keep', async () => {
  const returned = await withASavedChange();
  const otherTabsSave = storedSavedSlabText(PROFILE);
  // The other tab's Save lands between the deletion and the next look at the store.
  const storage = globalThis.localStorage;
  const removeItem = storage.removeItem.bind(storage);
  storage.removeItem = (key) => {
    removeItem(key);
    if (key.includes('saved-slab')) storage.items.set(key, otherTabsSave);
  };
  const questions = answering({ savedChanges: 'delete' });
  const outcome = await take(returned, questions);
  assert.deepEqual(outcome, { status: 'refused', reason: 'Another tab saved a change to the slab meanwhile, so the keep was not looked at. Press Upload again.', settled: 'deleted' });
  assert.equal(questions.asked.sorted, null);
  assert.equal((await tasksOfSlab()).includes('Beat the mats'), false);
  assert.equal(storedSavedSlabText(PROFILE), otherTabsSave);
});

test('a slab of another fort put in by another tab while the saved changes were settled stops the keep', async () => {
  const returned = await withASavedChange();
  // The other fort has a JV of its own. Its Champion's Responsibility is left blank, since the
  // household's names its own fort.
  const hollowTabs = inventedTabs();
  rowsOf(hollowTabs, 'Friends&Family')[1][17] = null;
  const hollowSlab = slabText('Hollow Fort.xlsx', buildSlabFile(hollowTabs));
  const storage = globalThis.localStorage;
  const removeItem = storage.removeItem.bind(storage);
  storage.removeItem = (key) => {
    removeItem(key);
    if (key.includes('saved-slab')) storage.items.set(slabKey(PROFILE), hollowSlab);
  };
  const outcome = await take(returned, answering({ savedChanges: 'delete' }));
  assert.deepEqual(outcome, { status: 'refused', reason: 'That file is of the fort FortKnight, and this profile’s slab is the fort Hollow Fort’s.', settled: 'deleted' });
});

test('a Category that is somebody else’s whole code is not read as two of the knight’s people', async () => {
  // J is responsible for the royal G, and another knight's code is J&G.
  const renamed = { JV: 'J', GF: 'G', AV: 'J&G' };
  const tabs = inventedTabs();
  rowsOf(tabs, 'Friends&Family')[2][17] = 'GF';
  for (const { rows } of tabs) {
    for (const row of rows.slice(1)) row.forEach((cell, index) => { if (Object.hasOwn(renamed, cell)) row[index] = renamed[cell]; });
  }
  const keeps = await championsProfile(tabs);
  const slab = await profilesSlab();
  const sortedOf = (category) => {
    const returned = inItsFile(keeps.J);
    addInItsFile(returned, 'Tasks', { 'Day Key': 3, Category: category, Subject: 'Visits', Description: 'Sunday lunch' });
    return sortKnightsChanges(slab, returned, 'J', 'FortKnight').map((entry) => entry.status);
  };
  assert.deepEqual(sortedOf('G'), ['ready']);
  assert.deepEqual(sortedOf('J&G'), ['rejected']);
  assert.deepEqual(sortedOf('J & G'), ['rejected']);
});

test('a formula with a new result on the row does not hide that the slab already says what the keep asks', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks')[6][2] = { formula: 'UPPER("pets")', text: 'PETS' };
  const keeps = await championsProfile(tabs);
  const returned = edited(keeps.JV, [{ kind: 'set', tab: 'Tasks', rowIndex: placeOf(keeps.JV, 'Tasks', 7), header: 'Description', value: 'Walk Biscuit' }]);
  // The slab already holds the change, and the spreadsheet has worked the formula out again.
  rowsOf(tabs, 'Tasks')[6][2] = { formula: 'UPPER("dogs")', text: 'DOGS' };
  rowsOf(tabs, 'Tasks')[6][3] = 'Walk Biscuit';
  const [entry] = sortKnightsChanges(await readSlab(buildSlabFile(tabs)), returned, 'JV', 'FortKnight');
  assert.deepEqual([entry.status, entry.reason], ['rejected', 'The slab already says this.']);
});

test('another tab changing the slab while the Champion is asked stops the write', async () => {
  const keeps = await championsProfile();
  const returned = withThreeChanges(keeps.JV);
  const questions = answering({
    approve: (sorted) => {
      localStorage.setItem(slabKey(PROFILE), slabText('FortKnight.xlsx', buildSlabFile(inventedTabs(), { compression: 'stored' })));
      return sorted.map((entry) => entry.change);
    },
  });
  const outcome = await take(returned, questions);
  assert.equal(outcome.status, 'refused');
  assert.match(outcome.reason, /Another tab changed/);
  assert.equal((await tasksOfSlab()).includes('Pack the swimming bag'), false);
});

// ----- a fort that keeps its people and its days on other tabs -----

test('on a fort that keeps its people on Operations, a keep comes back and its changes go into the slab', async () => {
  const keeps = await championsProfile(inventedTabsMoved());
  const returned = edited(withThreeChanges(keeps.JV), [
    { kind: 'set', tab: 'Operations', rowIndex: placeOf(keeps.JV, 'Operations', 3), rowNumber: 3, header: 'Shirt', value: 'M' },
  ]);
  const questions = answering();
  const outcome = await take(returned, questions);
  assert.equal(outcome.status, 'taken');
  assert.deepEqual(questions.asked.sorted.map((entry) => [entry.change.tab, entry.status]), [['Operations', 'ready'], ['Tasks', 'ready'], ['Tasks', 'ready'], ['Tasks', 'ready']]);
  assert.deepEqual([outcome.taken.length, outcome.stored, outcome.notTaken], [4, 'remade', []]);
  const slab = await profilesSlab();
  assert.equal(slab.tabs.Operations.find((row) => row.Code === 'JV').Shirt, 'M');
  const tasks = slab.tabs.Tasks.map((row) => row.Description);
  assert.equal(tasks.includes('Pack the swimming bag') && tasks.includes('Return the library books') && !tasks.includes('Brush Biscuit'), true);
  assert.equal(slab.tabs.Health.length, 14);
});

test('on a fort that keeps its people on Operations, Code, Keep and Responsibility are still the Champion’s, and so are the days', async () => {
  const keeps = await championsProfile(inventedTabsMoved());
  const slab = await profilesSlab();
  const only = (change) => {
    const keep = inItsFile(keeps.JV);
    change(keep);
    const sorted = sortKnightsChanges(slab, keep, 'JV', 'FortKnight');
    assert.equal(sorted.length, 1, JSON.stringify(sorted));
    return [sorted[0].status, sorted[0].reason];
  };
  for (const header of ['Code', 'Keep', 'Responsibility']) {
    assert.deepEqual(only((keep) => { rowOf(keep, 'Operations', 3)[header] = header === 'Keep' ? 'Champion' : 'RV'; }), ['rejected', `${header} is changed by the fort’s Champion only.`]);
  }
  assert.deepEqual(only((keep) => removeInItsFile(keep, 'Operations', 3)), ['rejected', 'A row is removed on the Operations tab by the fort’s Champion only.']);
  assert.deepEqual(only((keep) => addInItsFile(keep, 'Health', { 'Day Key': 15, Weekday: 'Sunday' })), ['rejected', 'The Health tab is the fort’s, and only its Champion changes it.']);
});

test('a keep handed out before the fort moved its tabs has each change to a moved tab rejected for that, and its tasks still sorted', async () => {
  const keeps = await championsProfile();
  const returned = edited(keeps.JV, [
    { kind: 'set', tab: 'Friends&Family', rowIndex: placeOf(keeps.JV, 'Friends&Family', 3), rowNumber: 3, header: 'Shirt', value: 'M' },
    { kind: 'set', tab: 'Tasks', rowIndex: placeOf(keeps.JV, 'Tasks', 4), header: 'Description', value: 'Pack the swimming bag' },
  ]);
  localStorage.setItem(slabKey(PROFILE), slabText('FortKnight.xlsx', buildSlabFile(inventedTabsMoved())));
  const sorted = sortKnightsChanges(await profilesSlab(), returned, 'JV', 'FortKnight');
  assert.deepEqual(sorted.map((entry) => [entry.change.tab, entry.status, entry.reason]), [
    ['Friends&Family', 'rejected', 'The slab’s Friends&Family tab was the people tab when this change was made and is a plain tab now.'],
    ['Tasks', 'ready', undefined],
  ]);
});

// ----- the Guest's keep comes back -----

const takeGuests = (keep, questions = answering()) => takeReturnedGuestsKeep({ profileId: PROFILE, text: JSON.stringify(keep) }, questions);
const peopleOfSlab = async () => (await profilesSlab()).tabs['Friends&Family'];
const setInGuestsRow = (keep, cells) => edited(keep, Object.entries(cells).map(([header, value]) => ({ kind: 'set', tab: 'Friends&Family', rowIndex: 0, header, value })));

test('a Guest\'s keep with a name of the guest\'s own is saved as a guest on the slab once its Champion ticks it', async () => {
  const keeps = await championsProfile(withAGuestsKeep(inventedTabs()));
  const rowsBefore = (await peopleOfSlab()).length;
  const named = setInGuestsRow(keeps.GS, { Name: 'Cousin Rae', Code: 'RAE', Notes: 'Allergic to wool' });
  const before = everything();
  assert.deepEqual(await takeGuests(named, answering({ approve: () => null })), { status: 'cancelled', settled: null });
  const left = await takeGuests(named, answering({ approve: () => [] }));
  assert.deepEqual([left.status, left.taken.length, left.notTaken.length, left.stored], ['taken', 0, 1, null]);
  assert.equal(everything(), before);
  const questions = answering();
  const outcome = await takeGuests(named, questions);
  assert.deepEqual(outcome, { status: 'guest-saved', name: 'Cousin Rae', code: 'RAE', isNew: true, stored: 'remade', settled: null });
  // One row to add, with a tick box and no code to type: RAE is nobody's.
  assert.deepEqual(questions.asked.sorted.map((entry) => [entry.change.kind, entry.status, entry.code]), [['added', 'ready', undefined]]);
  const people = await peopleOfSlab();
  assert.equal(people.length, rowsBefore + 1);
  const rae = people.find((row) => row.Code === 'RAE');
  assert.deepEqual([rae.Name, rae.Keep, rae.Notes], ['Cousin Rae', 'Guest', 'Allergic to wool']);
  // The Guest's keep itself is as it was, and is still the one row the fort hands out.
  const guests = people.find((row) => row.Code === 'GS');
  assert.deepEqual([guests.Name, guests.Keep, guests.Notes], ['GUEST', 'Guest', 'The spare key is with the neighbour']);
  // The Champion's fort was made again and holds the new guest.
  assert.equal(JSON.stringify(storedFort()).includes('Cousin Rae'), true);
});

test('the same guest\'s keep coming back again brings their row up to the file, and adds none', async () => {
  const keeps = await championsProfile(withAGuestsKeep(inventedTabs()));
  await takeGuests(setInGuestsRow(keeps.GS, { Name: 'Cousin Rae', Code: 'RAE' }));
  const rowsAfterFirst = (await peopleOfSlab()).length;
  const again = setInGuestsRow(keeps.GS, { Name: 'Cousin Rae', Code: 'RAE', Shirt: 'Medium' });
  const outcome = await takeGuests(again);
  assert.deepEqual([outcome.status, outcome.isNew], ['guest-saved', false]);
  const people = await peopleOfSlab();
  assert.equal(people.length, rowsAfterFirst);
  assert.equal(people.find((row) => row.Code === 'RAE').Shirt, 'Medium');
  assert.deepEqual(await takeGuests(again), { status: 'same', name: 'Cousin Rae', settled: null });
});

test('a guest whose code someone of the fort already has is given another by the Champion, in the pop-up', async () => {
  const keeps = await championsProfile(withAGuestsKeep(inventedTabs()));
  const clashing = setInGuestsRow(keeps.GS, { Name: 'Cousin Rae', Code: 'JV', Notes: 'Allergic to wool' });
  const before = everything();
  // An answer that kept the taken code, as no pop-up gives, writes nothing.
  const kept = answering();
  const keptOutcome = await takeGuests(clashing, kept);
  assert.deepEqual([keptOutcome.status, keptOutcome.reason], ['refused', 'Cousin Rae was not saved on the slab. The slab already names someone JV, and each code must be different.']);
  assert.equal(everything(), before);
  const [{ code }] = kept.asked.sorted;
  assert.deepEqual([code.label, code.value, code.why], ['Code for Cousin Rae', 'JV', 'The slab already names someone JV, and each code must be different. Type a code for Cousin Rae to save them under.']);
  assert.deepEqual(['jv', ' GS ', '', 'RAES', 'RAE'].map((typed) => code.whyNot(typed)), [
    'The slab already names someone jv, and each code must be different.',
    'The slab already names someone GS, and each code must be different.',
    'A person of a fort is told by their code, and this guest has none.',
    'A Code is one to 3 characters, and RAES is longer.',
    null,
  ]);

  const outcome = await takeGuests(clashing, answering({ approve: (sorted) => [sorted[0].code.withCode(' RAE ')] }));
  assert.deepEqual([outcome.status, outcome.name, outcome.code, outcome.isNew], ['guest-saved', 'Cousin Rae', 'RAE', true]);
  const people = await peopleOfSlab();
  const rae = people.find((row) => row.Code === 'RAE');
  assert.deepEqual([rae.Name, rae.Keep, rae.Notes], ['Cousin Rae', 'Guest', 'Allergic to wool']);
  // JV is who they were.
  assert.equal(people.filter((row) => row.Code === 'JV').length, 1);
});

test('a guest who sent no code is given one by the Champion', async () => {
  const keeps = await championsProfile(withAGuestsKeep(inventedTabs()));
  const named = inItsFile(setInGuestsRow(keeps.GS, { Name: 'Cousin Rae', Code: 'RAE' }));
  stoneOf(named, 'Friends&Family').tabs['Friends&Family'][0].Code = null;
  const questions = answering({ approve: (sorted) => [sorted[0].code.withCode('RAE')] });
  const outcome = await takeGuests(named, questions);
  assert.equal(questions.asked.sorted[0].code.value, '');
  assert.deepEqual([outcome.status, outcome.code], ['guest-saved', 'RAE']);
});

test('a Guest\'s keep still named Guest has its changes asked about, as a knight\'s are', async () => {
  const keeps = await championsProfile(withAGuestsKeep(inventedTabs()));
  assert.deepEqual(await takeGuests(keeps.GS), { status: 'same', settled: null });
  const changed = setInGuestsRow(keeps.GS, { Notes: 'The spare key is under the mat' });

  const left = answering({ approve: () => [] });
  const leftOutcome = await takeGuests(changed, left);
  assert.deepEqual([leftOutcome.status, leftOutcome.taken.length, leftOutcome.notTaken.length], ['taken', 0, 1]);
  assert.deepEqual(left.asked.sorted.map((entry) => entry.status), ['ready']);
  assert.equal((await peopleOfSlab()).find((row) => row.Code === 'GS').Notes, 'The spare key is with the neighbour');

  const outcome = await takeGuests(changed);
  assert.deepEqual([outcome.status, outcome.taken.length, outcome.stored], ['taken', 1, 'remade']);
  assert.equal((await peopleOfSlab()).find((row) => row.Code === 'GS').Notes, 'The spare key is under the mat');
});

test('what a Guest\'s keep asks beyond its own row, and of what only a Champion says, is rejected', async () => {
  const keeps = await championsProfile(withAGuestsKeep(inventedTabs()));
  const keep = inItsFile(keeps.GS);
  stoneOf(keep, 'Friends&Family').tabs['Friends&Family'][0].Responsibility = 'GF';
  addInItsFile(keep, 'Tasks', { 'Day Key': 3, Category: 'GS', Subject: 'Garden', Description: 'Water the plants' });
  const questions = answering();
  const outcome = await takeGuests(keep, questions);
  assert.deepEqual(questions.asked.sorted.map((entry) => [entry.status, entry.reason]).sort(), [
    ['rejected', 'A Guest’s keep changes only its own row of the people tab.'],
    ['rejected', 'Responsibility is changed by the fort’s Champion only.'],
  ]);
  assert.deepEqual([outcome.status, outcome.taken.length], ['taken', 0]);
});

test('a knight\'s keep, another fort\'s Guest\'s keep and a slab with no row named Guest are each refused under Guests', async () => {
  const keeps = await championsProfile(withAGuestsKeep(inventedTabs()));
  assert.equal((await takeGuests(keeps.JV)).reason, 'That file is JV’s keep, and Upload was pressed on the Guest’s keep.');
  const elsewhere = inItsFile(keeps.GS);
  elsewhere.meta.fort = 'Hollow Fort';
  assert.equal((await takeGuests(elsewhere)).reason, 'That file is of the fort Hollow Fort, and this profile’s slab is the fort FortKnight’s.');
});

test('changes saved on the site are settled before a Guest\'s keep is looked at', async () => {
  const keeps = await championsProfile(withAGuestsKeep(inventedTabs()));
  assert.equal((await saveEdits(slabTextsOf(PROFILE), [{ kind: 'set', tab: 'Tasks', rowNumber: 4, header: 'Description', value: 'Pack the bag' }])).ok, true);
  const named = setInGuestsRow(keeps.GS, { Name: 'Cousin Rae', Code: 'RAE' });
  assert.deepEqual(await takeGuests(named, answering({ savedChanges: null })), { status: 'cancelled', settled: null });
  const outcome = await takeGuests(named, answering({ savedChanges: 'delete' }));
  assert.deepEqual([outcome.status, outcome.settled], ['guest-saved', 'deleted']);
  assert.equal(storedSavedSlabText(PROFILE), null);
});

test('the guest\'s row is told by its place in the slab, though the fort gives every keep everybody\'s Keep, Code and Name', async () => {
  const tabs = withAGuestsKeep(inventedTabs());
  const [headers] = rowsOf(tabs, 'Friends&Family');
  for (const header of ['Keep', 'Code', 'Name']) headers[headers.indexOf(header)] = `${header}@`;
  const keeps = await championsProfile(tabs);
  // CR, a guest the fort received, is above the Guest's keep's row and travels in it now.
  assert.equal(stoneOf(keeps.GS, 'Friends&Family').tabs['Friends&Family'].some((row) => row.Code === 'CR' && row.Keep === 'Guest'), true);
  const place = placeOf(keeps.GS, 'Friends&Family', stoneOf(keeps.GS, 'Friends&Family').handedOut['Friends&Family'][0].rowNumber);
  const named = edited(keeps.GS, [['Name', 'Cousin Rae'], ['Code', 'RAE']].map(([header, value]) => ({ kind: 'set', tab: 'Friends&Family', rowIndex: place, header, value })));
  const outcome = await takeGuests(named);
  assert.deepEqual([outcome.status, outcome.name, outcome.code, outcome.isNew], ['guest-saved', 'Cousin Rae', 'RAE', true]);
  // And a file that changed the row's Keep by hand is still that row's, saved as a guest all the same.
  const byHand = inItsFile(named);
  rowOf(byHand, 'Friends&Family', stoneOf(byHand, 'Friends&Family').handedOut['Friends&Family'][0].rowNumber).Keep = 'Knight';
  rowOf(byHand, 'Friends&Family', stoneOf(byHand, 'Friends&Family').handedOut['Friends&Family'][0].rowNumber).Code = 'RA2';
  rowOf(byHand, 'Friends&Family', stoneOf(byHand, 'Friends&Family').handedOut['Friends&Family'][0].rowNumber).Name = 'Rae Two';
  assert.equal((await takeGuests(byHand)).status, 'guest-saved');
  assert.equal((await peopleOfSlab()).find((row) => row.Code === 'RA2').Keep, 'Guest');
});

test('a column the slab has lost since the Guest\'s keep was handed out does not stop a new guest being saved', async () => {
  const keeps = await championsProfile(withAGuestsKeep(inventedTabs()));
  const named = inItsFile(setInGuestsRow(keeps.GS, { Name: 'Cousin Rae', Code: 'RAE' }));
  stoneOf(named, 'Friends&Family').tabs['Friends&Family'][0]['Hat Size'] = 'Large';
  assert.equal((await takeGuests(named)).status, 'guest-saved');
});
