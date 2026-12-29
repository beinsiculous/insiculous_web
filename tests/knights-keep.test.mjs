// A knight changes their keep: which rows are theirs, what a save writes into the keep, and how
// the changes read against the rows as they were handed out. The household is invented.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { describeChange } from '../src/lib/keeps/changes.js';
import { keepFileName } from '../src/lib/download.js';
import { keepKey, storedKeepText, storedSavedKeepText } from '../src/lib/keeps/keep-store.js';
import { hasRowsToChange, knightsChanges, knightsTab, withKnightsEdits } from '../src/lib/keeps/knights-keep.js';
import { keepTextsOf, readKeepsOf, saveKnightsEdits } from '../src/lib/keeps/saved-keep.js';
import { keepHolders, makeKeep } from '../src/lib/keeps/make-keep.js';
import { readKeepText, starredOfKeep } from '../src/lib/keeps/read-keep.js';
import { shownValue } from '../src/lib/keeps/shown-value.js';
import { createProfile, loadSettings, saveSettings } from '../src/lib/shared/user-settings.js';
import { chisel } from '../src/lib/slab/chisel.js';
import { readSlab } from '../src/lib/slab/read-slab.js';
import { INVENTED_STARRED_HEADERS, buildSlabFile, inventedTabs, inventedTabsMoved, inventedTabsWithStars, rowsOf, withAGuestsKeep } from './slab_fixture.mjs';

const PROFILE = 'juniper';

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

/** The keep the invented household's slab makes for `person`, read as a stored one is. */
async function keepFor(person, tabs = inventedTabs()) {
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  const stones = chisel(slab);
  const made = makeKeep(stones, keepHolders(stones).find((holder) => holder.person === person));
  const read = readKeepText(JSON.stringify(made));
  assert.equal(read.ok, true, read.reason);
  return read.keep;
}

/** The household with JV responsible for the royal GF, who has a task of their own. */
function tabsWithARoyalOfJuniper() {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Friends&Family')[2][17] = 'GF';
  rowsOf(tabs, 'Tasks').push([4, 'GF', 'Visits', 'Drive to the clinic']);
  return tabs;
}

const tasksOf = (keep) => keep.stones.find((stone) => stone.meta.stone === 'fort-knight').tabs.Tasks;
const fortKnightOf = (keep) => keep.stones.find((stone) => stone.meta.stone === 'fort-knight');
const placeOfTask = (keep, task) => tasksOf(keep).findIndex((row) => row.Description === task);
const lines = (keep) => knightsChanges(keep).map(describeChange);

function edited(keep, edits) {
  const result = withKnightsEdits(keep, edits);
  assert.equal(result.ok, true, result.reason);
  return result.keep;
}

/** A keep as it is after a reload or a download: through its text and the reader. */
function throughText(keep) {
  const read = readKeepText(JSON.stringify(keep));
  assert.equal(read.ok, true, read.reason);
  return read.keep;
}

// ----- what is changed -----

test('a keep as it was handed out has no changes, and a Champion\'s fort has none to speak of', async () => {
  assert.deepEqual(knightsChanges(await keepFor('JV')), []);
  assert.deepEqual(knightsChanges(await keepFor('RV')), []);
});

test('an edit, an added row and a removed row each show as a change, across a reload and a download', async () => {
  const keep = await keepFor('JV');
  const changed = edited(keep, [
    { kind: 'set', tab: 'Tasks', rowIndex: placeOfTask(keep, 'Brush Biscuit'), rowNumber: 7, header: 'Description', value: 'Brush and feed Biscuit' },
    { kind: 'remove', tab: 'Tasks', rowIndex: placeOfTask(keep, 'Pack the library bag'), rowNumber: 4 },
    { kind: 'append', tab: 'Tasks', cells: { 'Day Key': '11', Category: 'JV', Subject: 'School', Description: 'Return the library books' } },
    { kind: 'set', tab: 'Friends&Family', rowIndex: 0, rowNumber: 3, header: 'Shirt', value: 'L' },
  ]);
  const expected = [
    'Friends&Family, row 3: Shirt changed from “S” to “L”.',
    'Tasks, row 4: removed. It had Day Key 2, Category “JV”, Subject “School”, Description “Pack the library bag”.',
    'Tasks, row 7: Description changed from “Brush Biscuit” to “Brush and feed Biscuit”.',
    'Tasks: a row added, with Day Key 11, Category “JV”, Subject “School”, Description “Return the library books”.',
  ];
  assert.deepEqual(lines(changed), expected);
  assert.deepEqual(lines(throughText(changed)), expected, 'the changes are in no list: they are read from the file again');
  assert.deepEqual(knightsChanges(keep), [], 'the keep the edits were made from is left as it was');
  assert.equal(keepFileName(changed), 'JV_FortKnight.json');
  const added = tasksOf(changed).at(-1);
  assert.equal(added['Day Key'], 11, 'a day is a number, as the slab\'s reader hands it out');
  assert.equal(fortKnightOf(changed).rowNumbers.Tasks.at(-1), null, 'an added row has no row of the slab');
});

test('a row put back as it was handed out shows no change, changed or removed', async () => {
  const keep = await keepFor('JV');
  const changed = edited(keep, [
    { kind: 'set', tab: 'Tasks', rowIndex: placeOfTask(keep, 'Brush Biscuit'), rowNumber: 7, header: 'Description', value: 'Brush and feed Biscuit' },
    { kind: 'remove', tab: 'Tasks', rowIndex: placeOfTask(keep, 'Pack the library bag'), rowNumber: 4 },
  ]);
  const model = knightsTab(changed, 'Tasks');
  assert.deepEqual(model.rows.filter((row) => row.canBePutBack).map((row) => row.rowNumber), [7]);
  assert.deepEqual(model.removed.map((row) => row.rowNumber), [4]);
  const back = edited(changed, [{ kind: 'restore', tab: 'Tasks', rowNumber: 7 }, { kind: 'restore', tab: 'Tasks', rowNumber: 4 }]);
  assert.deepEqual(knightsChanges(back), []);
  assert.deepEqual(fortKnightOf(back).rowNumbers.Tasks, [4, 7], 'a row put back sits where it sat');
  assert.deepEqual(tasksOf(back), tasksOf(keep));
});

test('an added row is changed and removed again by its place in the keep, and leaves no change', async () => {
  const keep = await keepFor('JV');
  const added = edited(keep, [{ kind: 'append', tab: 'Tasks', cells: { 'Day Key': '3', Category: 'JV', Description: 'Sweep' } }]);
  const place = placeOfTask(added, 'Sweep');
  assert.equal(knightsTab(added, 'Tasks').rows[place].name, 'Added row 1');
  const renamed = edited(throughText(added), [{ kind: 'set', tab: 'Tasks', rowIndex: place, rowNumber: null, header: 'Description', value: 'Sweep the yard' }]);
  assert.deepEqual(lines(renamed), ['Tasks: a row added, with Day Key 3, Category “JV”, Description “Sweep the yard”.']);
  const gone = edited(renamed, [{ kind: 'remove', tab: 'Tasks', rowIndex: place, rowNumber: null }]);
  assert.deepEqual(knightsChanges(gone), []);
});

test('a knight with no tasks adds one', async () => {
  const tabs = inventedTabs();
  for (const row of rowsOf(tabs, 'Tasks').slice(1)) if (row[1] === 'JV') row[1] = 'RV';
  const keep = await keepFor('JV', tabs);
  assert.deepEqual(tasksOf(keep), []);
  const model = knightsTab(keep, 'Tasks');
  assert.equal(model.canBeAdded, true);
  assert.deepEqual(model.choices.Category, ['JV']);
  assert.match(model.choiceWords['Day Key']['6'], /^6 \w+day$/);
  const changed = edited(keep, [{ kind: 'append', tab: 'Tasks', cells: { 'Day Key': '6', Category: 'JV', Subject: 'Pets', Description: 'Walk Biscuit' } }]);
  assert.deepEqual(tasksOf(changed), [{ 'Day Key': 6, Category: 'JV', Subject: 'Pets', Description: 'Walk Biscuit' }]);
});

test('a knight adds a task for a royal they are responsible for, and changes that royal\'s rows', async () => {
  const keep = await keepFor('JV', tabsWithARoyalOfJuniper());
  const model = knightsTab(keep, 'Tasks');
  assert.deepEqual(model.choices.Category, ['JV', 'GF'], 'the knight first');
  assert.equal(model.rows.every((row) => !row.readOnly), true);
  const changed = edited(keep, [
    { kind: 'append', tab: 'Tasks', cells: { 'Day Key': '7', Category: 'GF', Subject: 'Visits', Description: 'Collect the prescription' } },
    { kind: 'set', tab: 'Tasks', rowIndex: placeOfTask(keep, 'Drive to the clinic'), rowNumber: 9, header: 'Description', value: 'Drive to the surgery' },
  ]);
  assert.deepEqual(lines(changed), [
    'Tasks, row 9: Description changed from “Drive to the clinic” to “Drive to the surgery”.',
    'Tasks: a row added, with Day Key 7, Category “GF”, Subject “Visits”, Description “Collect the prescription”.',
  ]);
  const people = knightsTab(keep, 'Friends&Family');
  assert.deepEqual(people.rows.map((row) => [row.cells.Code, row.readOnly]), [['JV', false], ['GF', false]]);
});

// ----- what is refused -----

test('a bad day, an empty Category and a Category that names nobody of the knight\'s are refused, and the edit is said', async () => {
  const keep = await keepFor('JV');
  const place = placeOfTask(keep, 'Brush Biscuit');
  const refused = (edits) => {
    const result = withKnightsEdits(keep, edits);
    assert.equal(result.ok, false);
    return result;
  };
  // The editor gives a row's edits in the order of its columns, so the day comes before the task.
  const day = refused([{ kind: 'set', tab: 'Tasks', rowIndex: place, rowNumber: 7, header: 'Day Key', value: '15' }, { kind: 'set', tab: 'Tasks', rowIndex: place, rowNumber: 7, header: 'Description', value: 'Fine' }]);
  assert.match(day.reason, /Day Key takes a day of the fortnight, from 1 to 14\./);
  assert.equal(day.editIndex, 0, 'the refusal goes beside the cell it is about, not the last one written');
  const whose = refused([{ kind: 'set', tab: 'Tasks', rowIndex: place, rowNumber: 7, header: 'Category', value: 'AV' }, { kind: 'set', tab: 'Tasks', rowIndex: place, rowNumber: 7, header: 'Description', value: 'Fine' }]);
  assert.equal(whose.editIndex, 0);
  assert.match(refused([{ kind: 'set', tab: 'Tasks', rowIndex: place, rowNumber: 7, header: 'Day Key', value: 'soon' }]).reason, /Day Key/);
  assert.match(refused([{ kind: 'set', tab: 'Tasks', rowIndex: place, rowNumber: 7, header: 'Category', value: null }]).reason, /Category cannot be left empty\./);
  assert.match(refused([{ kind: 'set', tab: 'Tasks', rowIndex: place, rowNumber: 7, header: 'Category', value: 'AV' }]).reason, /has to name you or someone you are responsible for: JV\./);
  assert.match(refused([{ kind: 'append', tab: 'Tasks', cells: { 'Day Key': '2', Category: 'Cleaning', Description: 'Mop' } }]).reason, /has to name you/);
  assert.match(refused([{ kind: 'append', tab: 'Tasks', cells: { Category: 'JV', Description: 'Mop' } }]).reason, /Day Key/);
  // A Category a knight writes names nobody but their people, as the slab's reader would hold it.
  for (const written of ['JV & AV', 'JV & ', 'JV & Cleaning']) {
    assert.match(refused([{ kind: 'set', tab: 'Tasks', rowIndex: place, rowNumber: 7, header: 'Category', value: written }]).reason, /has to name you/, written);
  }
});

test('a row handed out as shared with someone else keeps its Category through a change to another cell', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks').push([6, 'JV & AV', 'Garden', 'Stake the beans']);
  const keep = await keepFor('JV', tabs);
  const place = placeOfTask(keep, 'Stake the beans');
  const changed = edited(keep, [{ kind: 'set', tab: 'Tasks', rowIndex: place, rowNumber: 9, header: 'Description', value: 'Stake the peas' }]);
  assert.equal(tasksOf(changed)[place].Category, 'JV & AV');
});

test('a cell of a kind the page did not check is still held to what the keep was read as', async () => {
  const keep = await keepFor('JV');
  // A keep is a file anyone may edit: here a day is text, which the reader lets through and the dropdown shows as a day.
  const written = JSON.parse(JSON.stringify(keep));
  tasksOf(written)[1]['Day Key'] = '9';
  const result = withKnightsEdits(throughText(written), [{ kind: 'set', tab: 'Tasks', rowIndex: 1, rowNumber: 7, header: 'Description', value: 'Fine' }]);
  assert.equal(result.ok, false);
  assert.match(result.reason, /Day Key/);
  assert.equal(result.editIndex, 0, 'with no edit to the cell at fault, the refusal goes to the row\'s first');
});

test('a knight gives nobody the name Guest, which is the row of the Guest\'s keep', async () => {
  const tabs = withAGuestsKeep(inventedTabs());
  rowsOf(tabs, 'Friends&Family')[2][17] = 'CR';
  const keep = await keepFor('JV', tabs);
  const rows = keep.stones.find((stone) => stone.meta.stone === 'folk-knowledge').tabs['Friends&Family'];
  const place = rows.findIndex((row) => row.Code === 'CR');
  const naming = (value) => withKnightsEdits(keep, [{ kind: 'set', tab: 'Friends&Family', rowIndex: place, rowNumber: 6, header: 'Name', value }]);
  for (const name of ['Guest', ' guest ', 'GUEST!']) assert.deepEqual([naming(name).ok, naming(name).reason], [false, 'The name Guest is the row of the Guest’s keep, which only the fort’s Champion names.'], name);
  assert.equal(naming('Cousin Rae').ok, true);
});

test('a run of digits too long for a number is refused in a number cell and is text in a blank one', async () => {
  const keep = await keepFor('JV');
  const digits = '9'.repeat(400);
  const person = keep.stones.find((stone) => stone.meta.stone === 'folk-knowledge').tabs['Friends&Family'][0];
  const numberHeader = Object.keys(person).find((header) => typeof person[header] === 'number');
  const refusal = withKnightsEdits(keep, [{ kind: 'set', tab: 'Friends&Family', rowIndex: 0, rowNumber: 3, header: numberHeader, value: digits }]);
  assert.equal(refusal.ok, false);
  assert.match(refusal.reason, /holds a number/);
  const added = edited(keep, [{ kind: 'append', tab: 'Tasks', cells: { 'Day Key': '3', Category: 'JV', Description: digits } }]);
  assert.equal(tasksOf(added).at(-1).Description, digits);
  assert.deepEqual(throughText(added), added, 'what is stored is what the page holds');
  assert.equal(readKeepText(JSON.stringify(keep).replace('"Day Key":2', '"Day Key":1e999')).ok, false, 'a number JSON cannot hold is no cell');
});

test('nothing given for a cell empties it, and a yes or no is not written over a cell of another kind', async () => {
  const keep = await keepFor('JV');
  const emptied = edited(keep, [{ kind: 'set', tab: 'Tasks', rowIndex: 0, rowNumber: 4, header: 'Subject', value: undefined }]);
  assert.equal(tasksOf(emptied)[0].Subject, null);
  const result = withKnightsEdits(keep, [{ kind: 'set', tab: 'Tasks', rowIndex: 0, rowNumber: 4, header: 'Subject', value: true }]);
  assert.equal(result.ok, false);
  assert.match(result.reason, /Subject holds text, and takes text\./);
});

test('a refused save stores nothing', async () => {
  const keep = await keepFor('JV');
  const settings = loadSettings();
  createProfile(settings, 'Juniper');
  saveSettings(settings);
  const text = JSON.stringify(keep);
  localStorage.setItem(keepKey(PROFILE), text);
  const result = saveKnightsEdits(keepTextsOf(PROFILE), [{ kind: 'set', tab: 'Tasks', rowIndex: 0, rowNumber: 4, header: 'Day Key', value: '0' }]);
  assert.equal(result.ok, false);
  assert.equal(storedKeepText(PROFILE), text);
  assert.equal(storedSavedKeepText(PROFILE), null);
});

test('Code, Keep and Responsibility are locked, and so are a formula, another tab and a row that is not theirs', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks')[0][3] = 'Description@';
  const keep = await keepFor('JV', tabs);
  const model = knightsTab(keep, 'Friends&Family');
  assert.deepEqual(Object.keys(model.locked), ['Code', 'Keep', 'Responsibility']);
  assert.equal(model.canBeAdded, false);
  assert.equal(model.canBeRemoved, false);
  const reason = (edit) => {
    const result = withKnightsEdits(keep, [edit]);
    assert.equal(result.ok, false);
    assert.equal(result.editIndex, 0);
    return result.reason;
  };
  for (const header of ['Code', 'Keep', 'Responsibility']) {
    assert.match(reason({ kind: 'set', tab: 'Friends&Family', rowIndex: 0, rowNumber: 3, header, value: 'RV' }), /changed by your fort’s Champion/);
  }
  assert.match(reason({ kind: 'append', tab: 'Friends&Family', cells: { Code: 'ZZ' } }), /Rows are added to Friends&Family by your fort’s Champion/);
  assert.match(reason({ kind: 'remove', tab: 'Friends&Family', rowIndex: 0, rowNumber: 3 }), /Rows are removed from Friends&Family/);
  assert.match(reason({ kind: 'append', tab: 'Shopping', cells: { Points: '1' } }), /The Shopping tab is the fort’s/);
  assert.match(reason({ kind: 'set', tab: 'Operations', rowIndex: 0, rowNumber: 2, header: 'Weekday', value: 'Monday' }), /The Operations tab is the fort’s/);
  // Every task travels for its @ column, and only two of them are JV's.
  const tasks = knightsTab(keep, 'Tasks');
  assert.deepEqual(tasks.rows.filter((row) => !row.readOnly).map((row) => row.rowNumber), [4, 7]);
  assert.equal(tasks.rows.length, 7);
  const others = tasks.rows.find((row) => row.readOnly);
  assert.deepEqual(Object.keys(others.cells), ['Description'], 'another person\'s row carries only what the fort gave every keep');
  assert.match(reason({ kind: 'set', tab: 'Tasks', rowIndex: others.index, rowNumber: others.rowNumber, header: 'Description', value: 'Mine now' }), /not yours to change/);
  assert.match(reason({ kind: 'remove', tab: 'Tasks', rowIndex: others.index, rowNumber: others.rowNumber }), /not yours to change/);
  assert.match(reason({ kind: 'restore', tab: 'Tasks', rowNumber: others.rowNumber }), /was not handed out/);
});

test('a cell keeps its kind: a number stays a number, text stays text, and a time takes a time', async () => {
  const keep = await keepFor('JV');
  const set = (tab, rowIndex, header, value) => withKnightsEdits(keep, [{ kind: 'set', tab, rowIndex, rowNumber: null, header, value }]);
  const person = (result) => result.keep.stones.find((stone) => stone.meta.stone === 'folk-knowledge').tabs['Friends&Family'][0];
  const held = (await keepFor('JV')).stones.find((stone) => stone.meta.stone === 'folk-knowledge').tabs['Friends&Family'][0];
  const numberHeader = Object.keys(held).find((header) => typeof held[header] === 'number');
  const textHeader = Object.keys(held).find((header) => typeof held[header] === 'string' && !['Code', 'Keep', 'Responsibility'].includes(header) && !/^\d{4}-/.test(held[header]));
  assert.equal(person(set('Friends&Family', 0, numberHeader, '41'))[numberHeader], 41);
  const notANumber = set('Friends&Family', 0, numberHeader, 'about forty');
  assert.equal(notANumber.ok, false);
  assert.match(notANumber.reason, /holds a number, and takes a number\./);
  assert.equal(person(set('Friends&Family', 0, textHeader, '007'))[textHeader], '007');
  assert.equal(person(set('Friends&Family', 0, textHeader, '  '))[textHeader], null, 'nothing typed empties the cell');
  const event = (result) => result.keep.stones.find((stone) => stone.meta.stone === 'fort-knight').tabs.Events[0];
  assert.equal(event(set('Events', 0, 'Estimated Start', '10:30'))['Estimated Start'], '10:30');
  assert.equal(set('Events', 0, 'Estimated Start', 'after lunch').ok, false);
});

// ----- the store -----

test('a save writes the saved keep and leaves the profile\'s, and a second tab that saved first stops it', async () => {
  const keep = await keepFor('JV');
  const settings = loadSettings();
  createProfile(settings, 'Juniper');
  saveSettings(settings);
  const text = JSON.stringify(keep);
  localStorage.setItem(keepKey(PROFILE), text);
  // Two tabs open on two stones of the one keep, each holding the texts it read.
  const read = keepTextsOf(PROFILE);
  const first = saveKnightsEdits(read, [{ kind: 'set', tab: 'Friends&Family', rowIndex: 0, rowNumber: 3, header: 'Shirt', value: 'L' }]);
  assert.equal(first.ok, true, first.reason);
  assert.equal(storedKeepText(PROFILE), text, 'the profile\'s keep is as it was');
  assert.equal(storedSavedKeepText(PROFILE), first.texts.savedText);
  const second = saveKnightsEdits(read, [{ kind: 'append', tab: 'Tasks', cells: { 'Day Key': '3', Category: 'JV', Description: 'Sweep' } }]);
  assert.equal(second.ok, false);
  assert.match(second.reason, /Another tab changed what is saved/);
  assert.equal(storedSavedKeepText(PROFILE), first.texts.savedText, 'the first tab\'s save is not written over');
  // Reloaded, the second tab saves on top of the first.
  const reloaded = saveKnightsEdits(keepTextsOf(PROFILE), [{ kind: 'append', tab: 'Tasks', cells: { 'Day Key': '3', Category: 'JV', Description: 'Sweep' } }]);
  assert.equal(reloaded.ok, true, reloaded.reason);
  assert.equal(reloaded.changes.length, 2);
  const keeps = readKeepsOf(keepTextsOf(PROFILE));
  assert.equal(keeps.ok, true, keeps.reason);
  assert.equal(lines(keeps.working).length, 2);
  assert.equal(lines(keeps.profiles).length, 0);
});

// ----- the pages -----

test('a stone has an options page for a knight only where rows of their own are', async () => {
  const keep = await keepFor('JV');
  assert.deepEqual(['fort-knight', 'folk-knowledge', 'fix-knit', 'fork-knife'].map((stone) => hasRowsToChange(keep, stone)), [true, true, false, false]);
  assert.equal(hasRowsToChange(await keepFor('RV'), 'fix-knit'), true);
});

test('a column the fort keeps off the screen is changed in the menu, and the pages still hide it', async () => {
  const keep = await keepFor('JV', inventedTabsWithStars());
  const model = knightsTab(keep, 'Friends&Family');
  assert.deepEqual(model.offScreenHeaders, INVENTED_STARRED_HEADERS);
  assert.equal(INVENTED_STARRED_HEADERS.every((header) => model.headers.includes(header)), true);
  const changed = edited(keep, [{ kind: 'set', tab: 'Friends&Family', rowIndex: 0, rowNumber: 3, header: 'Shirt', value: 'L' }]);
  assert.deepEqual(starredOfKeep(changed)['Friends&Family'], INVENTED_STARRED_HEADERS, 'the marks travel through a save');
  assert.equal(shownValue('L', true), null, 'a changed cell under a starred header is still off the pages');
});

// ----- a fort that keeps its people and its days on other tabs -----

test('on a fort that keeps its people on Operations, a knight changes their own row there and their tasks, and Code stays locked', async () => {
  const keep = await keepFor('JV', inventedTabsMoved());
  assert.deepEqual(['fort-knight', 'fix-knit', 'folk-knowledge', 'fun-knee'].map((stone) => hasRowsToChange(keep, stone)), [true, true, false, false]);
  const people = knightsTab(keep, 'Operations');
  assert.deepEqual(Object.keys(people.locked), ['Code', 'Keep', 'Responsibility']);
  assert.deepEqual([people.canBeAdded, people.canBeRemoved], [false, false]);
  assert.deepEqual(people.rows.map((row) => row.cells.Code), ['JV']);
  const refused = (edit) => {
    const result = withKnightsEdits(keep, [edit]);
    assert.equal(result.ok, false);
    return result.reason;
  };
  for (const header of ['Code', 'Keep', 'Responsibility']) {
    assert.match(refused({ kind: 'set', tab: 'Operations', rowIndex: 0, rowNumber: 3, header, value: 'RV' }), /changed by your fort’s Champion/);
  }
  assert.match(refused({ kind: 'append', tab: 'Operations', cells: { Code: 'ZZ' } }), /Rows are added to Operations by your fort’s Champion/);
  // The days are the fort's wherever they are kept.
  assert.match(refused({ kind: 'set', tab: 'Health', rowIndex: 0, rowNumber: 2, header: 'Weekday', value: 'Monday' }), /The Health tab is the fort’s/);
  const changed = edited(keep, [
    { kind: 'set', tab: 'Operations', rowIndex: 0, rowNumber: 3, header: 'Shirt', value: 'M' },
    { kind: 'set', tab: 'Tasks', rowIndex: placeOfTask(keep, 'Pack the library bag'), header: 'Description', value: 'Pack the swimming bag' },
    { kind: 'append', tab: 'Tasks', cells: { 'Day Key': '11', Category: 'JV', Subject: 'School', Description: 'Return the library books' } },
  ]);
  assert.deepEqual(lines(throughText(changed)), [
    'Operations, row 3: Shirt changed from “S” to “M”.',
    'Tasks, row 4: Description changed from “Pack the library bag” to “Pack the swimming bag”.',
    'Tasks: a row added, with Day Key 11, Category “JV”, Subject “School”, Description “Return the library books”.',
  ]);
});

// ----- a guest's keep -----

test('a guest puts a name and a code of their own in the row of the Guest\'s keep, and changes nothing else', async () => {
  const keep = await keepFor('GS', withAGuestsKeep(inventedTabs()));
  const model = knightsTab(keep, 'Friends&Family');
  assert.deepEqual(Object.keys(model.locked), ['Keep', 'Responsibility']);
  assert.deepEqual([model.canBeAdded, model.canBeRemoved, model.needed], [false, false, ['Code', 'Name']]);
  assert.deepEqual(model.rows.map((row) => row.readOnly), [false]);
  const setting = (cells) => withKnightsEdits(keep, Object.entries(cells).map(([header, value]) => ({ kind: 'set', tab: 'Friends&Family', rowIndex: 0, header, value })));

  const named = setting({ Name: 'Cousin Rae', Code: 'RAE' });
  assert.equal(named.ok, true, named.reason);
  assert.deepEqual(lines(throughText(named.keep)).length, 1);
  // A name of their own needs a code of their own, and the Guest's keep keeps its code.
  assert.match(setting({ Name: 'Cousin Rae' }).reason, /^The code GS is the Guest’s keep’s\. Choose a code of your own/);
  assert.match(setting({ Code: 'RAE' }).reason, /^The code GS is the Guest’s keep’s\. Put your own name under Name/);
  assert.equal(setting({ Name: 'Cousin Rae', Code: 'RAEX' }).reason, 'A Code is one to 3 characters.');
  assert.equal(setting({ Name: 'Cousin Rae', Code: '' }).reason, 'Code cannot be left empty.');
  assert.equal(setting({ Name: '' }).reason, 'Name cannot be left empty.');
  assert.equal(setting({ Keep: 'Knight' }).reason, 'Keep is changed by your fort’s Champion.');
  // The name Guest back, with the code it came with, is the row as it was handed out.
  const back = withKnightsEdits(named.keep, [{ kind: 'set', tab: 'Friends&Family', rowIndex: 0, header: 'Name', value: 'GUEST' }, { kind: 'set', tab: 'Friends&Family', rowIndex: 0, header: 'Code', value: 'GS' }]);
  assert.equal(back.ok, true, back.reason);
  assert.deepEqual(lines(back.keep), []);
  // Another cell of the row is theirs to change under the name Guest too.
  assert.equal(setting({ Notes: 'Allergic to wool' }).ok, true);
  assert.match(withKnightsEdits(keep, [{ kind: 'append', tab: 'Tasks', cells: { 'Day Key': '3', Category: 'GS', Description: 'Water the plants' } }]).reason, /^Rows are added to Tasks by your fort’s Champion/);
});

test('a Guest\'s keep whose fort keeps Name off the screen says why a code of the guest\'s own is not taken', async () => {
  const keep = await keepFor('GS', withAGuestsKeep(inventedTabs()));
  const stone = keep.stones.find((candidate) => candidate.meta.stone === 'folk-knowledge');
  delete stone.tabs['Friends&Family'][0].Name;
  delete stone.handedOut['Friends&Family'][0].cells.Name;
  stone.headers['Friends&Family'] = stone.headers['Friends&Family'].filter((header) => header !== 'Name');
  const result = withKnightsEdits(throughText(keep), [{ kind: 'set', tab: 'Friends&Family', rowIndex: 0, header: 'Code', value: 'RAE' }]);
  assert.deepEqual([result.ok, result.reason], [false, 'This keep’s row has no Name to put yours under, so its code stays GS. Ask the fort’s Champion to show the Name column.']);
});
