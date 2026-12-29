// Editing a slab on the site: the changes between two slabs, the saved slab beside the profile's,
// taking saved changes into a newer slab, and what a tab offers to edit. The household is invented.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { changesBetween, describeChange, rowsAreEqual, rowsOfSlab } from '../src/lib/keeps/changes.js';
import { editableTab, hasSeveralLines, kindOfValue, typedText } from '../src/lib/keeps/editable-tab.js';
import { keepKey } from '../src/lib/keeps/keep-store.js';
import { keepsOfSlab } from '../src/lib/keeps/keeps-of-slab.js';
import {
  ProfileChanged, StoreChanged, StoreRefused, deleteProfileWithKeep, renameProfileWithKeep, savedSlabsWithoutAProfile, writeTogether,
} from '../src/lib/keeps/profile-keeps.js';
import {
  deleteSavedChanges, makeSavedSlabTheProfiles, offerSavedChangesTo, readSlabsOf, saveEdits, slabTextsOf, storeSlabOverSavedChanges,
  writeOverSavedChanges,
} from '../src/lib/keeps/saved-slab.js';
import { SAVED_CHANGE, markSavedChanges, profilesCell, savedRemovalsOf, savedTagOf } from '../src/lib/keeps/saved-marks.js';
import { savedSlabKey, slabKey, slabOfText, slabText, storedSavedSlabText, storedSlabText } from '../src/lib/keeps/slab-store.js';
import { sortChanges, takeChanges } from '../src/lib/keeps/take-changes.js';
import { profileIsOnThisDevice } from '../src/lib/profile-import.js';
import { createProfile, loadSettings, newProfileId, saveSettings, switchProfile, takenProfileIds } from '../src/lib/shared/user-settings.js';
import { SLAB_TABS } from '../src/lib/slab/contract.js';
import { patchSlab } from '../src/lib/slab/patch-slab.js';
import { readSlab } from '../src/lib/slab/read-slab.js';
import { buildSlabFile, inventedTabs, inventedTabsAllMoved, inventedTabsMoved, inventedTabsWithStars, inventedTabsWithoutBlocksOrRooms, rowsOf } from './slab_fixture.mjs';

const SLAB_NAME = 'FortKnight.xlsx';
const PROFILE = 'vale-fort';

/** A stand-in for the browser's storage. It can refuse the writes to chosen keys, and it can be
 *  given a size, past which it refuses as a full one does. */
class FakeStorage {
  constructor() {
    this.items = new Map();
    this.refuses = () => false;
    this.room = Infinity;
  }
  get length() { return this.items.size; }
  key(index) { return [...this.items.keys()][index] ?? null; }
  getItem(key) { return this.items.has(key) ? this.items.get(key) : null; }
  used() { return [...this.items.values()].reduce((total, text) => total + text.length, 0); }
  setItem(key, value) {
    const text = String(value);
    if (this.refuses(key) || this.used() - (this.items.get(key)?.length ?? 0) + text.length > this.room) throw new Error('The quota has been exceeded.');
    this.items.set(key, text);
  }
  removeItem(key) { this.items.delete(key); }
}

beforeEach(() => {
  globalThis.localStorage = new FakeStorage();
  globalThis.Event = class { constructor(type) { this.type = type; } };
  globalThis.document = { dispatchEvent() {} };
});

/** A saved profile holding the invented household's slab and, unless `person` is null, the keep the
 *  slab makes for `person`. Returns the slab's bytes. */
async function profileWithSlab({ tabs = inventedTabs(), person = 'RV' } = {}) {
  const settings = loadSettings();
  createProfile(settings, 'Vale Fort');
  saveSettings(settings);
  const bytes = buildSlabFile(tabs);
  localStorage.setItem(slabKey(PROFILE), slabText(SLAB_NAME, bytes));
  if (person !== null) {
    const made = await keepsOfSlab(bytes, 'FortKnight');
    assert.equal(made.ok, true, made.reason);
    localStorage.setItem(keepKey(PROFILE), JSON.stringify(made.holders.find((holder) => holder.person === person).keep));
  }
  return bytes;
}

const everything = () => JSON.stringify([...localStorage.items].sort());
const setTask = (rowNumber, value) => ({ kind: 'set', tab: 'Tasks', rowNumber, header: 'Description', value });
const tasksOf = async (text) => (await readSlab(slabOfText(text).bytes)).tabs.Tasks.map((row) => row.Description);

async function saved(edits) {
  const result = await saveEdits(slabTextsOf(PROFILE), edits);
  assert.equal(result.ok, true, result.reason);
  return result;
}

// ----- the changes between two sets of rows -----

test('a row is as it was when every header of the older one has the same value in both', () => {
  assert.equal(rowsAreEqual({ Description: 'Sweep', Note: null }, { Description: 'Sweep' }), true);
  assert.equal(rowsAreEqual({ Description: 'Sweep', Note: '' }, { Description: 'Sweep', Note: null, Extra: 'x' }), true);
  assert.equal(rowsAreEqual({ Description: 'Sweep', Note: 'wet' }, { Description: 'Sweep' }), false);
  assert.equal(rowsAreEqual({ 'Day Key': 3 }, { 'Day Key': '3' }), false);
});

test('rows are paired by row number: changed, removed and added', () => {
  const before = { Tasks: [{ rowNumber: 2, cells: { Description: 'Sweep' } }, { rowNumber: 3, cells: { Description: 'Mop' } }, { rowNumber: 4, cells: { Description: 'Dust' } }] };
  const after = { Tasks: [{ rowNumber: 2, cells: { Description: 'Sweep the hall' } }, { rowNumber: 4, cells: { Description: 'Dust' } }, { rowNumber: null, cells: { Description: 'Polish' } }] };
  assert.deepEqual(changesBetween(before, after), [
    { kind: 'changed', tab: 'Tasks', rowNumber: 2, before: { Description: 'Sweep' }, after: { Description: 'Sweep the hall' } },
    { kind: 'removed', tab: 'Tasks', rowNumber: 3, before: { Description: 'Mop' } },
    { kind: 'added', tab: 'Tasks', rowNumber: null, after: { Description: 'Polish' } },
  ]);
});

test('a row with a number the older rows lack is added between two slabs, and is no change otherwise', () => {
  const before = { Tasks: [{ rowNumber: 2, cells: { Description: 'Sweep' } }] };
  const after = { Tasks: [{ rowNumber: 2, cells: { Description: 'Sweep' } }, { rowNumber: 9, cells: { Description: 'Polish' } }] };
  assert.deepEqual(changesBetween(before, after), []);
  assert.deepEqual(changesBetween(before, after, { rowsWithNewNumbersAreAdded: true }), [{ kind: 'added', tab: 'Tasks', rowNumber: 9, after: { Description: 'Polish' } }]);
});

test('each kind of change is one plain line', () => {
  assert.equal(describeChange({ kind: 'changed', tab: 'Tasks', rowNumber: 2, before: { Description: 'Sweep', 'Day Key': 1, Note: null }, after: { Description: 'Mop', 'Day Key': 1, Note: 'wet' } }),
    'Tasks, row 2: Description changed from “Sweep” to “Mop”; Note set to “wet”.');
  assert.equal(describeChange({ kind: 'changed', tab: 'Tasks', rowNumber: 2, before: { Description: 'Sweep' }, after: { Description: null } }), 'Tasks, row 2: Description emptied, which was “Sweep”.');
  assert.equal(describeChange({ kind: 'added', tab: 'Tasks', rowNumber: null, after: { 'Day Key': 3, Description: 'Mop', Note: null } }), 'Tasks: a row added, with Day Key 3, Description “Mop”.');
  assert.equal(describeChange({ kind: 'removed', tab: 'Tasks', rowNumber: 4, before: { 'Day Key': 3, Description: 'Mop' } }), 'Tasks, row 4: removed. It had Day Key 3, Description “Mop”.');
});

// ----- the saved slab -----

test('an edit, an added row and a removed row each reach the saved slab and leave the profile’s slab alone', async () => {
  const bytes = await profileWithSlab();
  const profilesText = storedSlabText(PROFILE);
  const result = await saved([
    setTask(2, 'Beat the mats'),
    { kind: 'append', tab: 'Tasks', cells: { 'Day Key': '4', Category: 'AV', Subject: 'Garden', Description: 'Prune the roses' } },
    { kind: 'remove', tab: 'Tasks', rowNumber: 6 },
  ]);
  assert.equal(storedSlabText(PROFILE), profilesText);
  assert.deepEqual(slabOfText(profilesText).bytes, bytes);
  assert.deepEqual(result.changes.map((change) => [change.kind, change.rowNumber]), [['changed', 2], ['removed', 6], ['added', 9]]);
  assert.deepEqual(await tasksOf(storedSavedSlabText(PROFILE)), ['Beat the mats', 'Cook the lentil base', 'Pack the library bag', 'Water the tomatoes', 'Brush Biscuit', 'Write to Grandma Fern', 'Prune the roses']);
  const slabs = await readSlabsOf(slabTextsOf(PROFILE));
  assert.equal(slabs.changes.length, 3);
});

test('an added row edited and then removed after a reload leaves no change, and no saved slab', async () => {
  await profileWithSlab();
  const first = await saved([{ kind: 'append', tab: 'Tasks', cells: { 'Day Key': '4', Category: 'AV', Subject: 'Garden', Description: 'Prune the roses' } }]);
  assert.deepEqual(first.changes.map((change) => change.kind), ['added']);
  // A reload: the page reads the texts again.
  const second = await saved([setTask(9, 'Prune the apple tree')]);
  assert.equal(second.changes[0].after.Description, 'Prune the apple tree');
  const third = await saved([{ kind: 'remove', tab: 'Tasks', rowNumber: 9 }]);
  assert.deepEqual(third.changes, []);
  assert.equal(storedSavedSlabText(PROFILE), null);
});

test('a refused edit stores nothing', async () => {
  await profileWithSlab();
  const before = everything();
  const badDay = await saveEdits(slabTextsOf(PROFILE), [{ kind: 'set', tab: 'Tasks', rowNumber: 2, header: 'Day Key', value: '15' }]);
  assert.equal(badDay.ok, false);
  assert.match(badDay.reason, /Cell A2 of the `Tasks` tab must be a day key/);
  assert.equal(badDay.editIndex, null);
  const noColumn = await saveEdits(slabTextsOf(PROFILE), [setTask(2, 'Fine'), { kind: 'set', tab: 'Tasks', rowNumber: 2, header: 'Mood', value: 'x' }]);
  assert.equal(noColumn.ok, false);
  assert.equal(noColumn.editIndex, 1);
  assert.ok(everything() === before, 'storage must be as it was');
});

test('a second tab changing either slab stops the save', async () => {
  await profileWithSlab();
  const texts = slabTextsOf(PROFILE);
  await saved([setTask(2, 'From the other tab')]);
  const stale = await saveEdits(texts, [setTask(3, 'From this tab')]);
  assert.equal(stale.ok, false);
  assert.match(stale.reason, /Another tab changed what is saved on profile vale-fort/);
  assert.deepEqual((await readSlabsOf(slabTextsOf(PROFILE))).changes.map((change) => change.after.Description), ['From the other tab']);

  const again = slabTextsOf(PROFILE);
  localStorage.setItem(slabKey(PROFILE), slabText(SLAB_NAME, buildSlabFile(inventedTabsWithStars())));
  const afterANewSlab = await saveEdits(again, [setTask(3, 'From this tab')]);
  assert.equal(afterANewSlab.ok, false);
  assert.match(afterANewSlab.reason, /Another tab changed/);
});

test('a switched profile stops the save', async () => {
  await profileWithSlab();
  const texts = slabTextsOf(PROFILE);
  const settings = loadSettings();
  switchProfile(settings, 'someone-else');
  saveSettings(settings);
  const before = everything();
  const result = await saveEdits(texts, [setTask(2, 'For the wrong profile')]);
  assert.equal(result.ok, false);
  assert.match(result.reason, /The active profile changed from vale-fort to someone-else/);
  assert.ok(everything() === before, 'storage must be as it was');
});

test('making the saved slab the profile’s stores the remade file, and no saved slab is left', async () => {
  await profileWithSlab();
  await saved([setTask(2, 'Beat the mats')]);
  const savedText = storedSavedSlabText(PROFILE);
  assert.deepEqual(await makeSavedSlabTheProfiles(PROFILE), { ok: true, stored: 'remade' });
  assert.equal(storedSlabText(PROFILE), savedText);
  assert.equal(storedSavedSlabText(PROFILE), null);
  const keep = JSON.parse(localStorage.getItem(keepKey(PROFILE)));
  assert.equal(keep.meta.type, 'Champion');
  assert.equal(keep.stones.find((stone) => stone.meta.stone === 'fort-knight').tabs.Tasks[0].Description, 'Beat the mats');
  assert.deepEqual(await makeSavedSlabTheProfiles(PROFILE), { ok: false, reason: 'No changes are saved, so the profile’s slab is as it was.' });
});

test('a stored Knight’s file whose person left the slab is left alone, and never becomes a Champion’s', async () => {
  await profileWithSlab({ person: 'JV' });
  const keepText = localStorage.getItem(keepKey(PROFILE));
  await saved([
    { kind: 'remove', tab: 'Tasks', rowNumber: 4 },
    { kind: 'remove', tab: 'Tasks', rowNumber: 7 },
    { kind: 'remove', tab: 'Events', rowNumber: 2 },
    { kind: 'remove', tab: 'Friends&Family', rowNumber: 3 },
  ]);
  assert.deepEqual(await makeSavedSlabTheProfiles(PROFILE), { ok: true, stored: 'left' });
  assert.equal(localStorage.getItem(keepKey(PROFILE)), keepText);
  assert.equal(JSON.parse(keepText).meta.type, 'Knight');
});

test('a profile with no stored file stays without one', async () => {
  await profileWithSlab({ person: null });
  await saved([setTask(2, 'Beat the mats')]);
  assert.deepEqual(await makeSavedSlabTheProfiles(PROFILE), { ok: true, stored: 'none' });
  assert.equal(localStorage.getItem(keepKey(PROFILE)), null);
});

test('a write failing at each key in turn leaves everything as it was, and a full store says so', async () => {
  await profileWithSlab();
  await saved([setTask(2, 'Beat the mats')]);
  const before = everything();
  for (const key of [slabKey(PROFILE), keepKey(PROFILE)]) {
    // The one write is refused, as a full store refuses a text too long for it and takes back the
    // shorter one that was there.
    let refusals = 1;
    localStorage.refuses = (written) => written === key && refusals-- > 0;
    const result = await makeSavedSlabTheProfiles(PROFILE);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'This browser would not store that: its storage for this site is full or blocked. Nothing was changed.');
    assert.ok(everything() === before, `a refusal at ${key} must leave everything as it was`);
  }
});

test('a save that the store has no room for leaves everything as it was', async () => {
  await profileWithSlab();
  localStorage.room = localStorage.used() + 100;
  const before = everything();
  const result = await saveEdits(slabTextsOf(PROFILE), [setTask(2, 'Beat the mats')]);
  assert.equal(result.ok, false);
  assert.match(result.reason, /storage for this site is full or blocked/);
  assert.ok(everything() === before, 'storage must be as it was');
});

test('the saved slab is made the profile’s in a store with no spare room', async () => {
  await profileWithSlab();
  await saved([setTask(2, 'Beat')]);
  // Room for what is there and a little more: the saved slab can only become the profile's because
  // it is removed from where it was before it is written where it goes.
  localStorage.room = localStorage.used() + 200;
  assert.deepEqual(await makeSavedSlabTheProfiles(PROFILE), { ok: true, stored: 'remade' });
  assert.equal(storedSavedSlabText(PROFILE), null);
});

test('writeTogether refuses a switched profile and a changed key, and undoes a refused write', () => {
  const settings = loadSettings();
  createProfile(settings, 'Vale Fort');
  saveSettings(settings);
  localStorage.setItem('one', 'first');
  localStorage.setItem('two', 'second');
  assert.throws(() => writeTogether('another', {}, { one: 'x' }), ProfileChanged);
  assert.throws(() => writeTogether(PROFILE, { one: 'stale' }, { one: 'x' }), StoreChanged);
  localStorage.refuses = (key) => key === 'three';
  assert.throws(() => writeTogether(PROFILE, { one: 'first' }, { one: null, two: 'changed', three: 'new' }), StoreRefused);
  assert.deepEqual([localStorage.getItem('one'), localStorage.getItem('two'), localStorage.getItem('three')], ['first', 'second', null]);
  localStorage.refuses = () => false;
  writeTogether(PROFILE, { one: 'first' }, { one: null, two: 'changed', three: 'new' });
  assert.deepEqual([localStorage.getItem('one'), localStorage.getItem('two'), localStorage.getItem('three')], [null, 'changed', 'new']);
});

test('deleting every change leaves the profile’s slab as it was', async () => {
  await profileWithSlab();
  const profilesText = storedSlabText(PROFILE);
  await saved([setTask(2, 'Beat the mats')]);
  assert.deepEqual(deleteSavedChanges(PROFILE), { ok: true });
  assert.equal(storedSavedSlabText(PROFILE), null);
  assert.equal(storedSlabText(PROFILE), profilesText);
});

test('the saved slab is renamed and deleted with its profile, and its name is taken', async () => {
  await profileWithSlab();
  await saved([setTask(2, 'Beat the mats')]);
  const savedText = storedSavedSlabText(PROFILE);
  assert.equal(profileIsOnThisDevice(PROFILE), true);
  const renamed = renameProfileWithKeep(PROFILE, 'Vale Keep');
  assert.equal(storedSavedSlabText(PROFILE), null);
  assert.equal(storedSavedSlabText(renamed), savedText);
  deleteProfileWithKeep(renamed);
  assert.equal(storedSavedSlabText(renamed), null);

  localStorage.setItem(savedSlabKey('left-behind'), savedText);
  assert.deepEqual(savedSlabsWithoutAProfile(), ['left-behind']);
  assert.equal(profileIsOnThisDevice('left-behind'), true);
  assert.ok(takenProfileIds(loadSettings()).includes('left-behind'));
  assert.throws(() => newProfileId(loadSettings(), 'Left Behind'), /Changes to a slab are already saved on this device under the name left-behind/);
});

// ----- saved changes and a newer slab -----

/** A profile with five saved changes, and a newer slab each meets differently. */
async function savedChangesAndANewSlab() {
  await profileWithSlab();
  await saved([
    setTask(2, 'Beat the mats'),
    { kind: 'set', tab: 'Cleaning', rowNumber: 2, header: 'Area', value: 'Porch' },
    setTask(5, 'Water the beans'),
    { kind: 'set', tab: 'Shopping', rowNumber: 2, header: 'Requirements', value: 'Worn through' },
    { kind: 'append', tab: 'Tasks', cells: { 'Day Key': '4', Category: 'AV', Subject: 'Garden', Description: 'Prune the roses' } },
  ]);
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks')[4][3] = 'Water the peas';
  rowsOf(tabs, 'Tasks').push([4, 'AV', 'Garden', 'Prune the roses']);
  rowsOf(tabs, 'Shopping')[0][1] = 'Needs';
  return buildSlabFile(tabs);
}

test('a new slab meets saved changes: one approved, one left, one whose row changed, one for a removed column, one row already there', async () => {
  const newBytes = await savedChangesAndANewSlab();
  let offered;
  const offer = await offerSavedChangesTo({ profileId: PROFILE, name: SLAB_NAME, bytes: newBytes }, {
    confirmOtherFort: () => assert.fail('the fort has the same name'),
    askAboutChanges: async (sorted) => {
      offered = sorted;
      return sorted.filter((entry) => entry.change.tab === 'Tasks' && entry.status === 'ready').map((entry) => entry.change);
    },
  });
  assert.deepEqual(offered.map((entry) => [entry.change.tab, entry.change.kind, entry.status]), [
    ['Cleaning', 'changed', 'ready'],
    ['Shopping', 'changed', 'rejected'],
    ['Tasks', 'changed', 'ready'],
    ['Tasks', 'changed', 'rejected'],
    ['Tasks', 'added', 'already-there'],
  ]);
  assert.equal(offered[1].reason, 'The slab’s Shopping tab has no Requirements column.');
  assert.equal(offered[3].reason, 'Row 5 of the slab’s Tasks tab is not as it was when this change was made.');
  assert.equal(offer.status, 'taken');
  assert.deepEqual(offer.taken.map((change) => describeChange(change)), ['Tasks, row 2: Description changed from “Shake out the mats” to “Beat the mats”.']);
  assert.deepEqual(offer.notTaken, [
    'Shopping, row 2: Requirements changed from “Replaces something worn out” to “Worn through”. Not taken: The slab’s Shopping tab has no Requirements column.',
    'Tasks, row 5: Description changed from “Water the tomatoes” to “Water the beans”. Not taken: Row 5 of the slab’s Tasks tab is not as it was when this change was made.',
    'Cleaning, row 2: Area changed from “Entry” to “Porch”. Not taken: You left it.',
    'Tasks: a row added, with Day Key 4, Category “AV”, Subject “Garden”, Description “Prune the roses”. Not taken: The slab already has a row like it.',
  ]);

  storeSlabOverSavedChanges(offer.texts, SLAB_NAME, offer.bytes);
  assert.equal(storedSavedSlabText(PROFILE), null);
  assert.deepEqual(await tasksOf(storedSlabText(PROFILE)), ['Beat the mats', 'Cook the lentil base', 'Pack the library bag', 'Water the peas', 'Recycling to the kerb', 'Brush Biscuit', 'Write to Grandma Fern', 'Prune the roses']);
});

test('Cancel stores nothing', async () => {
  const newBytes = await savedChangesAndANewSlab();
  const before = everything();
  const offer = await offerSavedChangesTo({ profileId: PROFILE, name: SLAB_NAME, bytes: newBytes }, { confirmOtherFort: () => true, askAboutChanges: async () => null });
  assert.deepEqual(offer, { status: 'cancelled' });
  assert.ok(everything() === before, 'storage must be as it was');
});

test('a new slab of another name asks first, saying both names', async () => {
  const newBytes = await savedChangesAndANewSlab();
  const asked = [];
  const declined = await offerSavedChangesTo({ profileId: PROFILE, name: 'Vale.xlsx', bytes: newBytes }, {
    confirmOtherFort: async (...names) => { asked.push(names); return false; },
    askAboutChanges: () => assert.fail('nothing is offered once the person has said no'),
  });
  assert.deepEqual(asked, [['FortKnight', 'Vale']]);
  assert.deepEqual(declined, { status: 'cancelled' });
});

test('nothing approved leaves the new slab as it came', async () => {
  const newBytes = await savedChangesAndANewSlab();
  const offer = await offerSavedChangesTo({ profileId: PROFILE, name: SLAB_NAME, bytes: newBytes }, { confirmOtherFort: () => true, askAboutChanges: async () => [] });
  assert.equal(offer.status, 'taken');
  assert.deepEqual(offer.bytes, newBytes);
  assert.deepEqual(offer.taken, []);
  assert.equal(offer.notTaken.length, 5);
});

// ----- taking changes into a slab -----

test('a change to a formula’s cell, and a removal of a row that holds one, are rejected', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Shopping')[1][1] = { formula: 'UPPER("worn")', text: 'WORN' };
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  const before = { Points: 3, Requirements: 'WORN' };
  const sorted = sortChanges(slab, [
    { kind: 'changed', tab: 'Shopping', rowNumber: 2, before, after: { Points: 3, Requirements: 'Typed over' } },
    { kind: 'removed', tab: 'Shopping', rowNumber: 2, before },
    { kind: 'changed', tab: 'Shopping', rowNumber: 2, before, after: { Points: 5, Requirements: 'WORN' } },
    { kind: 'removed', tab: 'Shopping', rowNumber: 40, before },
  ]);
  assert.deepEqual(sorted.map((entry) => entry.status), ['rejected', 'rejected', 'ready', 'rejected']);
  assert.match(sorted[0].reason, /The Requirements cell of row 2 of the slab’s Shopping tab holds a formula/);
  assert.match(sorted[1].reason, /Row 2 of the slab’s Shopping tab holds a formula/);
});

test('a formula with a new result elsewhere on the row does not reject a change to another cell', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Shopping')[1][0] = { formula: '1+3', text: '4' };
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  const [row] = rowsOfSlab(slab).Shopping;
  // The change was made when the formula's last result was 3.
  const before = { ...row.cells, Points: 3 };
  const sorted = sortChanges(slab, [
    { kind: 'changed', tab: 'Shopping', rowNumber: 2, before, after: { ...before, Requirements: 'Worn through' } },
    { kind: 'changed', tab: 'Shopping', rowNumber: 2, before: { ...before, Requirements: 'Something else' }, after: { ...before, Requirements: 'Worn through' } },
  ]);
  assert.deepEqual(sorted.map((entry) => entry.status), ['ready', 'rejected']);
  assert.match(sorted[1].reason, /is not as it was/);
});

test('three changes of which one stops the slab reading keep the other two', async () => {
  const bytes = buildSlabFile(inventedTabs());
  const slab = await readSlab(bytes);
  const [first] = rowsOfSlab(slab).Tasks;
  const changes = [
    { kind: 'changed', tab: 'Tasks', rowNumber: 2, before: first.cells, after: { ...first.cells, Description: 'Beat the mats' } },
    { kind: 'added', tab: 'Tasks', rowNumber: null, after: { 'Day Key': 40, Category: 'AV', Subject: 'Garden', Description: 'Never' } },
    { kind: 'added', tab: 'Tasks', rowNumber: null, after: { 'Day Key': 4, Category: 'AV', Subject: 'Garden', Description: 'Prune the roses' } },
  ];
  const result = await takeChanges(bytes, 'FortKnight', changes);
  assert.deepEqual(result.taken, [changes[0], changes[2]]);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].change, changes[1]);
  assert.match(result.rejected[0].reason, /must be a day key/);
  const read = await readSlab(result.bytes);
  assert.deepEqual(read.tabs.Tasks.map((row) => row.Description).filter((task) => ['Beat the mats', 'Never', 'Prune the roses'].includes(task)), ['Beat the mats', 'Prune the roses']);
});

test('a change the patcher refuses is rejected by itself, and when nothing can go in the slab is as it came', async () => {
  const bytes = buildSlabFile(inventedTabs());
  const refused = { kind: 'changed', tab: 'Tasks', rowNumber: 2, before: { Mood: null }, after: { Mood: 'x' } };
  const fine = { kind: 'added', tab: 'Shopping', rowNumber: null, after: { Points: 2, Requirements: 'A gift' } };
  const both = await takeChanges(bytes, 'FortKnight', [refused, fine]);
  assert.deepEqual(both.taken, [fine]);
  assert.deepEqual(both.rejected.map((entry) => entry.change), [refused]);
  const alone = await takeChanges(bytes, 'FortKnight', [refused]);
  assert.deepEqual(alone.bytes, bytes);
  assert.deepEqual(alone.taken, []);
});

// ----- what a tab offers to edit -----

async function slabOf(tabs) {
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  return slab;
}

test('columns and tabs the fort keeps off the screen are edited like any other', async () => {
  const tabs = inventedTabsWithStars();
  tabs.find((entry) => entry.tab === 'Health').tab = 'Health!';
  const slab = await slabOf(tabs);
  const people = editableTab(slab, 'Friends&Family');
  assert.ok(people.headers.includes('Shirt'));
  assert.ok(people.offScreenHeaders.includes('Shirt'));
  assert.equal(people.rows[0].cells.Shirt, 'M');
  const health = editableTab(slab, 'Health');
  assert.equal(health.isOffScreen, true);
  assert.equal(health.rows.length, 2);
  assert.equal(health.canBeAdded, true);
});

test('Operations has no Add and no Remove, and every other tab has both', async () => {
  const slab = await slabOf(inventedTabs());
  const operations = editableTab(slab, 'Operations');
  assert.deepEqual([operations.canBeAdded, operations.canBeRemoved], [false, false]);
  assert.match(operations.note, /always its fourteen days/);
  const tasks = editableTab(slab, 'Tasks');
  assert.deepEqual([tasks.canBeAdded, tasks.canBeRemoved, tasks.note], [true, true, null]);
});

test('a tab with headers and no rows has Add, and one with no headers is set up in the spreadsheet first', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Shopping').length = 1;
  rowsOf(tabs, 'Health').length = 0;
  const slab = await slabOf(tabs);
  const shopping = editableTab(slab, 'Shopping');
  assert.deepEqual([shopping.rows.length, shopping.canBeAdded], [0, true]);
  const health = editableTab(slab, 'Health');
  assert.equal(health.canBeAdded, false);
  assert.match(health.note, /no headers in the slab yet. Set the tab up in the spreadsheet first/);
  const operations = editableTab(slab, 'Operations');
  assert.deepEqual([operations.canBeAdded, operations.canBeRemoved], [false, false]);
  assert.match(operations.note, /Operations is always its fourteen days/);
});

test('a formula’s cell is named, so it is not an input, and its row cannot be removed', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Shopping')[1][1] = { formula: 'UPPER("worn")', text: 'WORN' };
  const shopping = editableTab(await slabOf(tabs), 'Shopping');
  assert.deepEqual(shopping.rows.map((row) => [row.rowNumber, row.formulas, row.fixed]), [[2, ['Requirements'], true], [3, [], false], [4, [], false]]);
});

test('a cell is edited with the input its value needs, and a blank one with its column’s', async () => {
  assert.deepEqual(['2026-12-31', '14:30', '2026-12-31T14:30', true, 7, 'text', '007', null, ''].map(kindOfValue),
    ['date', 'time', 'date-and-time', 'checkbox', 'number', 'text', 'text', null, null]);
  const slab = await slabOf(inventedTabs());
  assert.equal(editableTab(slab, 'Friends&Family').kinds['Date Verified'], 'date');
  assert.equal(editableTab(slab, 'Events').kinds['Estimated Start'], 'time');
  assert.equal(editableTab(slab, 'Events').kinds['Time Start'], 'text');
  assert.equal(editableTab(slab, 'Tasks').kinds['Day Key'], 'text');
});

test('a date typed into the site reaches the slab as a date', async () => {
  await profileWithSlab();
  const result = await saved([{ kind: 'set', tab: 'Friends&Family', rowNumber: 3, header: 'Date Verified', value: '2026-12-25' }]);
  assert.equal(result.working.slab.tabs['Friends&Family'][1]['Date Verified'], '2026-12-25');
  const refused = await saveEdits(slabTextsOf(PROFILE), [{ kind: 'set', tab: 'Friends&Family', rowNumber: 3, header: 'Date Verified', value: 'soon' }]);
  assert.equal(refused.ok, false);
  assert.equal(refused.editIndex, 0);
  assert.match(refused.reason, /holds a date, and takes a date written as 2026-12-31/);
});

test('the patcher’s own edit of a slab is not a change when the rows read the same', async () => {
  const bytes = buildSlabFile(inventedTabs());
  const patched = await patchSlab(bytes, [setTask(2, 'Shake out the mats')]);
  const [before, after] = [await readSlab(bytes), await readSlab(patched.bytes)];
  assert.deepEqual(changesBetween(rowsOfSlab(before), rowsOfSlab(after), { rowsWithNewNumbersAreAdded: true }), []);
});

test('text that only looks like a date or a time is edited as text', () => {
  assert.equal(kindOfValue('2026-12-31'), 'date');
  assert.equal(kindOfValue('2026-13-01'), 'text');
  assert.equal(kindOfValue('2026-02-30'), 'text');
  assert.equal(kindOfValue('23:59'), 'time');
  assert.equal(kindOfValue('25:00'), 'text');
  assert.equal(kindOfValue('2026-12-31T14:30'), 'date-and-time');
  assert.equal(kindOfValue('2026-12-31T24:30'), 'text');
  assert.equal(hasSeveralLines('Mop\nSweep'), true);
  assert.equal(hasSeveralLines('Mop and sweep'), false);
  assert.equal(hasSeveralLines(3), false);
});

test('a control nobody touched types nothing, whatever the browser made of its value', () => {
  // A one-line input given two lines holds them run together: that is not something typed.
  assert.equal(typedText('MopSweep', 'MopSweep'), undefined);
  assert.equal(typedText('', ''), undefined);
  assert.equal(typedText(' Mop', ' Mop'), undefined);
  assert.equal(typedText('Mop', 'Mop '), undefined);
  assert.equal(typedText('Mop', 'Sweep '), 'Sweep');
  assert.equal(typedText('Mop', '  '), null);
});

test('two changes that each stop the slab reading are taken out, and the good ones after them go in', async () => {
  const bytes = buildSlabFile(inventedTabs());
  const slab = await readSlab(bytes);
  const [first, second, third] = rowsOfSlab(slab).Tasks;
  const badDay = (row, day) => ({ kind: 'changed', tab: 'Tasks', rowNumber: row.rowNumber, before: row.cells, after: { ...row.cells, 'Day Key': day } });
  const changes = [
    badDay(first, 15),
    badDay(second, 16),
    { kind: 'changed', tab: 'Tasks', rowNumber: third.rowNumber, before: third.cells, after: { ...third.cells, Description: 'Lay the table' } },
    { kind: 'added', tab: 'Shopping', rowNumber: null, after: { Points: 2, Requirements: 'A present for Grandma Fern' } },
  ];
  const result = await takeChanges(bytes, undefined, changes);
  assert.deepEqual(result.taken, changes.slice(2));
  assert.deepEqual(result.rejected.map((entry) => entry.change), changes.slice(0, 2));
  assert.match(result.rejected[0].reason, /says `15`/);
  assert.match(result.rejected[1].reason, /says `16`/);
  const read = await readSlab(result.bytes);
  assert.equal(read.ok, true, read.reason);
  assert.equal(read.tabs.Tasks[2].Description, 'Lay the table');
});

test('a row added after the tab’s last row was removed is an added row, not that row changed', async () => {
  await profileWithSlab();
  const last = rowsOfSlab(await readSlab(buildSlabFile(inventedTabs()))).Tasks.at(-1);
  const removed = await saveEdits(slabTextsOf(PROFILE), [{ kind: 'remove', tab: 'Tasks', rowNumber: last.rowNumber }]);
  assert.equal(removed.ok, true, removed.reason);
  const added = await saveEdits(removed.texts, [{ kind: 'append', tab: 'Tasks', cells: { 'Day Key': 4, Category: 'AV', Subject: 'Garden', Description: 'Prune the roses' } }]);
  assert.equal(added.ok, true, added.reason);
  assert.deepEqual(added.changes.map((change) => [change.kind, change.rowNumber]), [['removed', last.rowNumber], ['added', last.rowNumber + 1]]);
});

test('a removal is rejected when the row holds something under a column the slab has gained', async () => {
  const before = rowsOfSlab(await readSlab(buildSlabFile(inventedTabs()))).Shopping[1];
  const tabs = inventedTabs();
  const shopping = rowsOf(tabs, 'Shopping');
  shopping[0].push('Store');
  shopping[2].push('Hardware');
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  const sorted = sortChanges(slab, [
    { kind: 'removed', tab: 'Shopping', rowNumber: before.rowNumber, before: before.cells },
    { kind: 'changed', tab: 'Shopping', rowNumber: before.rowNumber, before: before.cells, after: { ...before.cells, Points: 5 } },
  ]);
  assert.deepEqual(sorted.map((entry) => entry.status), ['rejected', 'ready']);
});

test('saved changes that no longer read are said to, and are not taken for none', async () => {
  await profileWithSlab();
  localStorage.setItem(savedSlabKey(PROFILE), '{"name":"FortKnight.xlsx","bytes":"not a file');
  const slabs = await readSlabsOf(slabTextsOf(PROFILE));
  assert.equal(slabs.ok, false);
  assert.match(slabs.reason, /can no longer be read/);
  const made = await makeSavedSlabTheProfiles(PROFILE);
  assert.equal(made.ok, false);
  assert.match(made.reason, /can no longer be read/);
  assert.equal(deleteSavedChanges(PROFILE).ok, true);
  assert.equal(storedSavedSlabText(PROFILE), null);
});

test('a write over saved changes frees their room first, puts them back when refused, and refuses a stale read', async () => {
  await profileWithSlab();
  const saved = await saveEdits(slabTextsOf(PROFILE), [{ kind: 'set', tab: 'Tasks', rowNumber: 2, header: 'Description', value: 'Beat the mats' }]);
  assert.equal(saved.ok, true, saved.reason);
  const texts = slabTextsOf(PROFILE);

  let seenDuringTheWrite;
  assert.deepEqual(writeOverSavedChanges(texts, () => { seenDuringTheWrite = storedSavedSlabText(PROFILE); }), { ok: true });
  assert.equal(seenDuringTheWrite, null);
  assert.equal(storedSavedSlabText(PROFILE), null);

  localStorage.setItem(savedSlabKey(PROFILE), texts.savedText);
  assert.throws(() => writeOverSavedChanges(texts, () => { throw new Error('The quota has been exceeded.'); }), /quota/);
  assert.equal(storedSavedSlabText(PROFILE), texts.savedText);

  // Another tab saves a second change while the person is being asked.
  const second = await saveEdits(texts, [{ kind: 'set', tab: 'Tasks', rowNumber: 3, header: 'Description', value: 'Something else' }]);
  assert.equal(second.ok, true, second.reason);
  let ran = false;
  const stale = writeOverSavedChanges(texts, () => { ran = true; });
  assert.equal(stale.ok, false);
  assert.match(stale.reason, /Another tab changed/);
  assert.equal(ran, false);
  assert.equal(storedSavedSlabText(PROFILE), second.texts.savedText);
});

test('every choice a dropdown offers reads, and every needed cell left blank is refused', async () => {
  const bytes = buildSlabFile(inventedTabs());
  const slab = await readSlab(bytes, 'FortKnight');
  assert.equal(slab.ok, true, slab.reason);
  let choicesTried = 0;
  let neededTried = 0;
  for (const { tab } of SLAB_TABS) {
    const model = editableTab(slab, tab, 'FortKnight');
    const [row] = model.rows;
    if (row === undefined) continue;
    for (const [header, choices] of Object.entries(model.choices)) {
      // A day of Operations is held to its place in the fortnight, and its weekday to the day it is, so only what the row has is tried on those.
      const isHeldToItsRow = tab === 'Operations' && header !== '7:30 AM Inspection';
      for (const choice of isHeldToItsRow ? [String(row.cells[header])] : choices) {
        // Two Champions are refused, whichever row says so: that is the fort's rule, not the cell's.
        if (header === 'Keep' && choice === 'Champion' && row.cells.Keep !== 'Champion') continue;
        const patched = await patchSlab(bytes, [{ kind: 'set', tab, rowNumber: row.rowNumber, header, value: choice }]);
        assert.equal(patched.ok, true, `${tab} ${header} ${choice}: ${patched.reason}`);
        const read = await readSlab(patched.bytes, 'FortKnight');
        // A change of Keep can leave the fort with no Champion or strand a Responsibility; the cell itself read.
        if (!(header === 'Keep' && !read.ok)) assert.equal(read.ok, true, `${tab} ${header} ${choice}: ${read.reason}`);
        choicesTried += 1;
      }
    }
    for (const header of model.needed) {
      const patched = await patchSlab(bytes, [{ kind: 'set', tab, rowNumber: row.rowNumber, header, value: null }]);
      assert.equal(patched.ok, true, patched.reason);
      const read = await readSlab(patched.bytes, 'FortKnight');
      assert.equal(read.ok, false, `${tab} with a blank ${header} should be refused`);
      neededTried += 1;
    }
  }
  assert.ok(choicesTried > 40, `only ${choicesTried} choices were tried`);
  assert.equal(neededTried, 7);
});

test('a dropdown offers the days, the categories and the fort’s people, and what a column already says', async () => {
  const tabs = inventedTabs();
  const slab = await readSlab(buildSlabFile(tabs), 'FortKnight');
  const tasks = editableTab(slab, 'Tasks', 'FortKnight');
  assert.deepEqual(tasks.choices['Day Key'], ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14']);
  // A day is offered with its weekday, and still written as its key alone.
  const dayRows = slab.tabs.Operations;
  assert.equal(tasks.choiceWords['Day Key']['1'], `1 ${dayRows.find((row) => row['Day Key'] === 1).Weekday}`);
  assert.equal(Object.keys(tasks.choiceWords['Day Key']).length, 14);
  assert.deepEqual(editableTab(slab, 'Operations', 'FortKnight').choiceWords, {});
  assert.deepEqual(tasks.choices.Category.slice(0, 10), SLAB_TABS.map((contract) => contract.category));
  assert.ok(tasks.choices.Category.includes('JV'));
  assert.equal(new Set(tasks.choices.Category).size, tasks.choices.Category.length);
  assert.deepEqual(tasks.needed, ['Day Key', 'Category']);
  assert.equal(Object.hasOwn(tasks.choices, 'Description'), false);
  const people = editableTab(slab, 'Friends&Family', 'FortKnight');
  assert.deepEqual(people.choices.Keep, ['Champion', 'Knight', 'Royal', 'Guest']);
  assert.equal(people.choices.Responsibility[0], 'FortKnight');
  // A day inspects a room of the Cleaning tab, so those are the choices, each once.
  const rooms = editableTab(slab, 'Operations', 'FortKnight').choices['7:30 AM Inspection'];
  assert.ok(rooms.includes('Kitchen'));
  assert.equal(new Set(rooms).size, rooms.length);
  assert.deepEqual(people.needed, ['Code']);  assert.deepEqual(tasks.waiting, {});
  assert.equal(tasks.canBeAdded, true);
});

test('a dropdown waits while the saved slab differs from the profile’s where its choices come from', async () => {
  const slab = await readSlab(buildSlabFile(inventedTabs()), 'FortKnight');
  const [person] = slab.tabs['Friends&Family'];
  const cells = Object.fromEntries(Object.entries(person));
  const codeChanged = [{ kind: 'changed', tab: 'Friends&Family', rowNumber: 2, before: cells, after: { ...cells, Code: 'Rowan V' } }];
  const tasks = editableTab(slab, 'Tasks', 'FortKnight', codeChanged);
  assert.match(tasks.waiting.Category, /saved changes to Code on the Friends&Family tab/);
  // A new row needs a Category, which cannot be chosen yet.
  assert.equal(tasks.canBeAdded, false);
  assert.match(tasks.note, /A new row needs a Category/);
  assert.equal(Object.hasOwn(tasks.waiting, 'Day Key'), false);
  const people = editableTab(slab, 'Friends&Family', 'FortKnight', codeChanged);
  assert.match(people.waiting.Responsibility, /saved changes to Code on/);
  assert.equal(people.canBeAdded, true);
  // A change to another column of the same tab settles nothing a dropdown offers.
  const shirtChanged = [{ kind: 'changed', tab: 'Friends&Family', rowNumber: 2, before: cells, after: { ...cells, Shirt: 'L' } }];
  assert.deepEqual(editableTab(slab, 'Tasks', 'FortKnight', shirtChanged).waiting, {});
  assert.deepEqual(editableTab(slab, 'Friends&Family', 'FortKnight', shirtChanged).waiting, {});
  // A person added or removed changes the codes too, and a room added changes the rooms.
  const personAdded = [{ kind: 'added', tab: 'Friends&Family', rowNumber: 9, after: { Code: 'New', Keep: 'Guest' } }];
  assert.match(editableTab(slab, 'Events', 'FortKnight', personAdded).waiting.Category, /Code/);
  assert.match(editableTab(slab, 'Friends&Family', 'FortKnight', personAdded).waiting.Responsibility, /Code and Keep/);
  const roomRemoved = [{ kind: 'removed', tab: 'Cleaning', rowNumber: 2, before: { Area: 'Entry', Room: 'Hall' } }];
  const operations = editableTab(slab, 'Operations', 'FortKnight', roomRemoved);
  assert.match(operations.waiting['7:30 AM Inspection'], /saved changes to Room on the Cleaning tab/);
  assert.deepEqual(editableTab(slab, 'Operations', 'FortKnight', personAdded).waiting, {});
  // A row of Cleaning that names no room still counts: whether the tab has rows is what the reader asks.
  const roomlessRowRemoved = [{ kind: 'removed', tab: 'Cleaning', rowNumber: 2, before: { Area: 'Entry', Room: null } }];
  assert.match(editableTab(slab, 'Operations', 'FortKnight', roomlessRowRemoved).waiting['7:30 AM Inspection'], /Room on the Cleaning tab/);
  assert.deepEqual(editableTab(slab, 'Shopping', 'FortKnight').needed, []);
});

test('the keep a saved slab makes has its changed and added rows marked, and its removed rows beside it', async () => {
  await profileWithSlab();
  const result = await saveEdits(slabTextsOf(PROFILE), [
    setTask(2, 'Beat the mats'),
    { kind: 'remove', tab: 'Tasks', rowNumber: 5 },
    { kind: 'append', tab: 'Shopping', cells: { Points: 2, Requirements: 'A present for Grandma Fern' } },
  ]);
  assert.equal(result.ok, true, result.reason);
  const slabs = await readSlabsOf(result.texts);
  const made = await keepsOfSlab(slabs.working.bytes, slabs.fortName);
  const keep = markSavedChanges(made.holders.find((holder) => holder.type === 'Champion').keep, slabs.changes);
  const tabs = Object.assign({}, ...keep.stones.map((stone) => stone.tabs));

  const [changed, untouched] = tabs.Tasks;
  assert.equal(changed[SAVED_CHANGE].kind, 'changed');
  assert.equal(savedTagOf(changed), 'Changed by a saved change.');
  assert.equal(profilesCell(changed, 'Description', false), 'Shake out the mats');
  assert.equal(profilesCell(changed, 'Subject', false), undefined);
  assert.equal(savedTagOf(untouched), null);
  assert.equal(profilesCell(untouched, 'Description', false), undefined);
  assert.equal(savedTagOf(changed, false), 'Changed by a saved change, in a column not shown here.');
  // A cell that says "nothing" is not a blank one.
  assert.equal(profilesCell({ Note: 'nothing', [SAVED_CHANGE]: { kind: 'changed', before: { Note: null } } }, 'Note', false), 'nothing');
  assert.equal(profilesCell({ Note: '', [SAVED_CHANGE]: { kind: 'changed', before: { Note: null } } }, 'Note', false), undefined);

  assert.equal(savedTagOf(tabs.Shopping.at(-1)), 'Added by a saved change.');
  assert.equal(tabs.Shopping.filter((row) => savedTagOf(row) !== null).length, 1);

  assert.deepEqual(savedRemovalsOf(keep, 'Tasks').map((row) => row.Description), ['Water the tomatoes']);
  assert.deepEqual(savedRemovalsOf(keep, 'Events'), []);
  assert.equal(tabs.Tasks.some((row) => row.Description === 'Water the tomatoes'), false);
  // The marks are not part of the file: a keep written out carries none of them.
  assert.equal(JSON.stringify(keep).includes('Shake out the mats'), false);
});

test('a page that drew the saved changes is refused once another tab has changed them', async () => {
  await profileWithSlab();
  await saved([setTask(2, 'Beat the mats')]);
  const shown = slabTextsOf(PROFILE);
  await saved([setTask(3, 'Fold the towels')]);
  const refusal = 'The saved changes are not as this page shows them any more, so nothing was done. Reload the page to see them as they are.';
  assert.deepEqual(await makeSavedSlabTheProfiles(PROFILE, shown), { ok: false, reason: refusal });
  assert.deepEqual(deleteSavedChanges(PROFILE, shown), { ok: false, reason: refusal });
  assert.notEqual(storedSavedSlabText(PROFILE), null);
  assert.equal(storedSlabText(PROFILE), shown.slabText);
  assert.deepEqual(deleteSavedChanges(PROFILE, slabTextsOf(PROFILE)), { ok: true });
  // Accepted or deleted elsewhere already: a page still showing them deletes nothing and says so.
  assert.deepEqual(deleteSavedChanges(PROFILE, shown), { ok: false, reason: refusal });
});

test('a Champion who changed their own code has their fort made again when the saved slab is accepted', async () => {
  await profileWithSlab();
  const before = JSON.parse(localStorage.getItem(keepKey(PROFILE)));
  const row = rowsOfSlab((await readSlabsOf(slabTextsOf(PROFILE))).working.slab)['Friends&Family'].find((entry) => entry.cells.Code === before.meta.person);
  // The rows that name the Champion are renamed in the same save, as the reader requires.
  const slabNow = (await readSlabsOf(slabTextsOf(PROFILE))).working.slab;
  const naming = ['Events', 'Tasks'].flatMap((tab) => rowsOfSlab(slabNow)[tab]
    .filter((entry) => entry.cells.Category === before.meta.person)
    .map((entry) => ({ kind: 'set', tab, rowNumber: entry.rowNumber, header: 'Category', value: 'ROV' })));
  await saved([{ kind: 'set', tab: 'Friends&Family', rowNumber: row.rowNumber, header: 'Code', value: 'ROV' }, ...naming]);
  assert.deepEqual(await makeSavedSlabTheProfiles(PROFILE), { ok: true, stored: 'remade' });
  assert.equal(JSON.parse(localStorage.getItem(keepKey(PROFILE))).meta.person, 'ROV');
});

// ----- a fort that lays its slab out its own way -----

test('the editor goes by what a tab holds: the days take no rows wherever they are, and the people give the choices', async () => {
  const slab = await readSlab(buildSlabFile(inventedTabsMoved()), 'FortKnight');
  const days = editableTab(slab, 'Health', 'FortKnight');
  assert.deepEqual([days.canBeAdded, days.canBeRemoved, days.needed], [false, false, ['Day Key', 'Weekday']]);
  assert.equal(days.note, 'Health is always its fourteen days, so rows are not added or removed here.');
  assert.ok(days.choices['7:30 AM Inspection'].includes('Kitchen'));
  assert.equal(days.choices.Weekday.length, 7);
  const people = editableTab(slab, 'Operations', 'FortKnight');
  assert.deepEqual([people.canBeAdded, people.canBeRemoved, people.needed, people.note], [true, true, ['Code'], null]);
  assert.deepEqual(people.choices.Keep, ['Champion', 'Knight', 'Royal', 'Guest']);
  const reminders = editableTab(slab, 'Friends&Family', 'FortKnight');
  assert.deepEqual([reminders.canBeAdded, reminders.needed, reminders.choices], [true, [], {}]);
  assert.ok(editableTab(slab, 'Tasks', 'FortKnight').choices.Category.includes('JV'));
  // A dropdown waits on the tab its choices come from, which here is Operations.
  const cells = Object.fromEntries(Object.entries(slab.tabs.Operations[0]));
  const codeChanged = [{ kind: 'changed', tab: 'Operations', rowNumber: 2, before: cells, after: { ...cells, Code: 'Rowan V' } }];
  assert.match(editableTab(slab, 'Tasks', 'FortKnight', codeChanged).waiting.Category, /saved changes to Code on the Operations tab/);
  const unrelated = [{ kind: 'changed', tab: 'Friends&Family', rowNumber: 2, before: { Conditions: 'Heat above 30 degrees' }, after: { Conditions: 'Heat' } }];
  assert.deepEqual(editableTab(slab, 'Tasks', 'FortKnight', unrelated).waiting, {});
});

test('a day inspects a room of the rooms tab wherever the fort keeps its rooms', async () => {
  const slab = await readSlab(buildSlabFile(inventedTabsAllMoved()), 'FortKnight');
  assert.ok(editableTab(slab, 'Health', 'FortKnight').choices['7:30 AM Inspection'].includes('Kitchen'));
  const roomRemoved = [{ kind: 'removed', tab: 'Work', rowNumber: 2, before: { Area: 'Entry', Room: 'Hall' } }];
  assert.match(editableTab(slab, 'Health', 'FortKnight', roomRemoved).waiting['7:30 AM Inspection'], /saved changes to Room on the Work tab/);
  const onCleaning = [{ kind: 'removed', tab: 'Cleaning', rowNumber: 2, before: { Block: 'Early' } }];
  assert.deepEqual(editableTab(slab, 'Health', 'FortKnight', onCleaning).waiting, {});
});

test('a fort with no rooms tab inspects any room, and nothing waits on rooms it does not list', async () => {
  const slab = await readSlab(buildSlabFile(inventedTabsWithoutBlocksOrRooms()), 'FortKnight');
  const cleaningChanged = [{ kind: 'removed', tab: 'Cleaning', rowNumber: 2, before: { Area: 'Entry', Place: 'Hall' } }];
  const days = editableTab(slab, 'Operations', 'FortKnight', cleaningChanged);
  assert.equal(Object.hasOwn(days.choices, '7:30 AM Inspection'), false);
  assert.deepEqual(days.waiting, {});
});

test('a saved change to a tab that is another type in the newer slab is rejected for that, and the rest go in', async () => {
  await profileWithSlab();
  await saved([
    setTask(2, 'Beat the mats'),
    { kind: 'set', tab: 'Friends&Family', rowNumber: 3, header: 'Shirt', value: 'M' },
    { kind: 'set', tab: 'Health', rowNumber: 2, header: 'Reminder', value: 'Hats on' },
    { kind: 'append', tab: 'Health', cells: { Conditions: 'Frost', Reminder: 'Grit the path' } },
  ]);
  let offered;
  const offer = await offerSavedChangesTo({ profileId: PROFILE, name: SLAB_NAME, bytes: buildSlabFile(inventedTabsMoved()) }, {
    confirmOtherFort: () => assert.fail('the fort has the same name'),
    askAboutChanges: async (sorted) => {
      offered = sorted;
      return sorted.filter((entry) => entry.status === 'ready').map((entry) => entry.change);
    },
  });
  const byTab = (tab) => offered.filter((entry) => entry.change.tab === tab).map((entry) => [entry.status, entry.reason]);
  assert.deepEqual(byTab('Friends&Family'), [['rejected', 'The slab’s Friends&Family tab was the people tab when this change was made and is a plain tab now.']]);
  assert.deepEqual(byTab('Health'), Array.from({ length: 2 }, () => ['rejected', 'The slab’s Health tab was a plain tab when this change was made and is the days tab now.']));
  assert.deepEqual(byTab('Tasks'), [['ready', undefined]]);
  assert.equal(offer.status, 'taken');
  assert.deepEqual(offer.taken.map((change) => describeChange(change)), ['Tasks, row 2: Description changed from “Shake out the mats” to “Beat the mats”.']);
  assert.equal(offer.notTaken.length, 3);
  const taken = await readSlab(offer.bytes, 'FortKnight');
  assert.equal(taken.ok, true, taken.reason);
  assert.equal(taken.tabs.Health.length, 14);
});

test('the days tab offers its rhythm column as one swap, which saves as fourteen cells that still take turns', async () => {
  const bytes = buildSlabFile(inventedTabs());
  const slab = await readSlab(bytes);
  const operations = editableTab(slab, 'Operations');
  assert.deepEqual(operations.swap.names, ['MEAL', 'TASK']);
  assert.equal(operations.swap.header, '/MEAL/TASK/');
  assert.deepEqual(Object.keys(operations.locked), ['/MEAL/TASK/']);
  assert.deepEqual(operations.rows.map((row) => operations.swap.values[row.rowNumber]), operations.rows.map((row) => (row.cells['/MEAL/TASK/'] === 'MEAL' ? 'TASK' : 'MEAL')));
  const edits = operations.rows.map((row) => ({ kind: 'set', tab: 'Operations', rowNumber: row.rowNumber, header: '/MEAL/TASK/', value: operations.swap.values[row.rowNumber] }));
  const patched = await patchSlab(bytes, edits);
  assert.equal(patched.ok, true, patched.reason);
  const swapped = await readSlab(patched.bytes);
  assert.equal(swapped.ok, true, swapped.reason);
  assert.deepEqual(swapped.tabs.Operations.slice(0, 2).map((row) => row['/MEAL/TASK/']), ['MEAL', 'TASK']);
  // One cell of it changed alone is what the reader refuses, which is why no cell is offered.
  const alone = await readSlab((await patchSlab(bytes, [edits[0]])).bytes);
  assert.equal(alone.ok, false);
});

test('a swap keeps a cell’s own mark, and a tab with no rhythm column, or a formula in it, offers none', async () => {
  const starred = inventedTabs();
  const headers = rowsOf(starred, 'Operations')[0];
  const column = headers.indexOf('/MEAL/TASK/');
  headers[column] = '/MEAL/TASK/!';
  rowsOf(starred, 'Operations')[1][column] = 'TASK!';
  const model = editableTab(await slabOf(starred), 'Operations');
  assert.deepEqual([model.swap.values[2], model.swap.values[3]], ['MEAL!', 'TASK']);
  const without = inventedTabs();
  rowsOf(without, 'Operations')[0][column] = 'Kind';
  const plain = editableTab(await slabOf(without), 'Operations');
  assert.deepEqual([plain.swap, plain.locked], [null, {}]);
  assert.equal(editableTab(await slabOf(inventedTabs()), 'Tasks').swap, null);
  // Days named by numbers are held to their turns all the same, and are swapped in the spreadsheet.
  const numbered = inventedTabs();
  rowsOf(numbered, 'Operations')[0][column] = '/1/2/';
  rowsOf(numbered, 'Operations').slice(1).forEach((row, index) => { row[column] = (index % 2) + 1; });
  const counted = editableTab(await slabOf(numbered), 'Operations');
  assert.equal(counted.swap, null);
  assert.match(counted.locked['/1/2/'], /in the spreadsheet\.$/);
  assert.match(model.locked['/MEAL/TASK/'], /with the button above the rows\.$/);
  assert.equal(editableTab(await slabOf(inventedTabsMoved()), 'Health').swap.header, '/MEAL/TASK/');
});

test('a swap saved on the site is not carried to a newer slab, and a day’s other changes still are', async () => {
  await profileWithSlab();
  await saved([
    ...Array.from({ length: 14 }, (unused, index) => ({ kind: 'set', tab: 'Operations', rowNumber: index + 2, header: '/MEAL/TASK/', value: index % 2 === 0 ? 'MEAL' : 'TASK' })),
    { kind: 'set', tab: 'Operations', rowNumber: 3, header: 'Day Type', value: 'Rest' },
    setTask(2, 'Beat the mats'),
  ]);
  let offered;
  const offer = await offerSavedChangesTo({ profileId: PROFILE, name: SLAB_NAME, bytes: buildSlabFile(inventedTabs()) }, {
    confirmOtherFort: () => assert.fail('the fort has the same name'),
    askAboutChanges: async (sorted) => {
      offered = sorted;
      return sorted.map((entry) => entry.change);
    },
  });
  assert.deepEqual(offered.map((entry) => [entry.change.tab, entry.change.rowNumber, entry.status]), [['Operations', 3, 'ready'], ['Tasks', 2, 'ready']]);
  assert.equal(offer.status, 'taken');
  assert.deepEqual(offer.notTaken, []);
  const slab = await readSlab(offer.bytes);
  assert.equal(slab.ok, true, slab.reason);
  assert.deepEqual(slab.tabs.Operations.slice(0, 2).map((row) => [row['/MEAL/TASK/'], row['Day Type']]), [['TASK', 'Prep'], ['MEAL', 'Rest']]);
});
