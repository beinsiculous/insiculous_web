// A knight's saved keep: what a save stores beside the profile's keep, the changes between the two,
// what the pages draw of them, the two ways they are settled, and what becomes of them when the
// profile's keep is replaced, moved or removed. The household is invented.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { forgetKeep, keepKey, readStoredKeep, savedKeepKey, storedKeepText, storedSavedKeepText } from '../src/lib/keeps/keep-store.js';
import { knightsChanges } from '../src/lib/keeps/knights-keep.js';
import { keepsOfSlab } from '../src/lib/keeps/keeps-of-slab.js';
import { keepHolders, makeKeep } from '../src/lib/keeps/make-keep.js';
import { deleteProfileWithKeep, renameProfileWithKeep, saveKeepToActiveProfile, savedKeepsWithoutAProfile } from '../src/lib/keeps/profile-keeps.js';
import { readKeepText } from '../src/lib/keeps/read-keep.js';
import {
  changesBetweenKeeps, deleteSavedKeepChanges, keepTextsOf, keepWithSavedKeepChanges, makeSavedKeepTheProfiles, readKeepsOf, saveKnightsEdits,
} from '../src/lib/keeps/saved-keep.js';
import { slabTextsOf, storeSlabWithItsFile } from '../src/lib/keeps/saved-slab.js';
import { slabKey, slabText } from '../src/lib/keeps/slab-store.js';
import { profilesCell, profilesSays, savedOver, savedRemovalsOf, savedTagOf } from '../src/lib/keeps/saved-marks.js';
import { keepWithSavedChanges } from '../src/lib/keeps/saved-view.js';
import { importProfile } from '../src/lib/profile-import.js';
import { createProfile, loadSettings, newProfileId, saveSettings } from '../src/lib/shared/user-settings.js';
import { chisel } from '../src/lib/slab/chisel.js';
import { readSlab } from '../src/lib/slab/read-slab.js';
import { buildSlabFile, inventedTabs } from './slab_fixture.mjs';

const PROFILE = 'juniper';

class FakeStorage {
  constructor() { this.items = new Map(); }
  get length() { return this.items.size; }
  key(index) { return [...this.items.keys()][index] ?? null; }
  getItem(key) { return this.items.has(key) ? this.items.get(key) : null; }
  setItem(key, value) { this.items.set(key, String(value)); }
  removeItem(key) { this.items.delete(key); }
}

async function keepFor(person) {
  const slab = await readSlab(buildSlabFile(inventedTabs()));
  assert.equal(slab.ok, true, slab.reason);
  const stones = chisel(slab);
  const read = readKeepText(JSON.stringify(makeKeep(stones, keepHolders(stones).find((holder) => holder.person === person))));
  assert.equal(read.ok, true, read.reason);
  return read.keep;
}

let handedOutText;

beforeEach(async () => {
  globalThis.localStorage = new FakeStorage();
  globalThis.Event = class { constructor(type) { this.type = type; } };
  globalThis.document = { dispatchEvent() {} };
  const settings = loadSettings();
  createProfile(settings, 'Juniper');
  saveSettings(settings);
  handedOutText = JSON.stringify(await keepFor('JV'));
  localStorage.setItem(keepKey(PROFILE), handedOutText);
});

const tasksOf = (keep) => keep.stones.find((stone) => stone.meta.stone === 'fort-knight').tabs.Tasks;
const setTask = (rowIndex, value) => ({ kind: 'set', tab: 'Tasks', rowIndex, header: 'Description', value });
const addTask = (task) => ({ kind: 'append', tab: 'Tasks', cells: { 'Day Key': '3', Category: 'JV', Description: task } });

function save(edits) {
  const result = saveKnightsEdits(keepTextsOf(PROFILE), edits);
  assert.equal(result.ok, true, result.reason);
  return result;
}

test('a save is in the saved keep only, and a save that puts the rows back removes it', () => {
  const was = tasksOf(JSON.parse(handedOutText))[0].Description;
  const saved = save([setTask(0, 'Pack the swimming bag')]);
  assert.equal(storedKeepText(PROFILE), handedOutText);
  assert.equal(saved.changes.length, 1);
  assert.equal(tasksOf(JSON.parse(storedSavedKeepText(PROFILE)))[0].Description, 'Pack the swimming bag');
  // The next save starts from the saved keep, not the profile's.
  const more = save([addTask('Sweep')]);
  assert.deepEqual(more.changes.map((change) => change.kind), ['changed', 'added']);
  const back = save([setTask(0, was), { kind: 'remove', tab: 'Tasks', rowIndex: tasksOf(more.keep).length - 1 }]);
  assert.deepEqual(back.changes, []);
  assert.equal(storedSavedKeepText(PROFILE), null);
});

test('making the saved keep the profile\'s moves it there, and what it asks of the Champion goes with it', () => {
  save([setTask(0, 'Pack the swimming bag'), addTask('Sweep')]);
  const savedText = storedSavedKeepText(PROFILE);
  assert.equal(knightsChanges(readKeepText(storedKeepText(PROFILE)).keep).length, 0, 'a downloaded keep carries nothing yet');
  assert.deepEqual(makeSavedKeepTheProfiles(PROFILE), { ok: true });
  assert.equal(storedKeepText(PROFILE), savedText);
  assert.equal(storedSavedKeepText(PROFILE), null);
  assert.equal(knightsChanges(readKeepText(storedKeepText(PROFILE)).keep).length, 2);
  assert.equal(makeSavedKeepTheProfiles(PROFILE).ok, false, 'with nothing saved there is nothing to make');
});

test('deleting the saved changes leaves the profile\'s keep, and a page that shows older texts is refused', () => {
  save([setTask(0, 'Pack the swimming bag')]);
  const shown = keepTextsOf(PROFILE);
  save([addTask('Sweep')]);
  assert.match(makeSavedKeepTheProfiles(PROFILE, shown).reason, /not as this page shows them/);
  assert.match(deleteSavedKeepChanges(PROFILE, shown).reason, /not as this page shows them/);
  assert.notEqual(storedSavedKeepText(PROFILE), null);
  assert.deepEqual(deleteSavedKeepChanges(PROFILE, keepTextsOf(PROFILE)), { ok: true });
  assert.equal(storedSavedKeepText(PROFILE), null);
  assert.equal(storedKeepText(PROFILE), handedOutText);
});

test('a row added and then made the profile\'s is paired by what it holds', () => {
  save([addTask('Sweep'), addTask('Dust')]);
  makeSavedKeepTheProfiles(PROFILE);
  assert.deepEqual(readKeepsOf(keepTextsOf(PROFILE)).changes, []);
  const profiles = readKeepText(storedKeepText(PROFILE)).keep;
  const place = tasksOf(profiles).findIndex((row) => row.Description === 'Sweep');
  // Changed afterwards, it reads as that row removed and another added.
  const changed = save([setTask(place, 'Sweep the porch')]);
  assert.deepEqual(changed.changes.map((change) => [change.kind, (change.row ?? change.before).Description]).sort(), [['added', 'Sweep the porch'], ['removed', 'Sweep']]);
  const removed = save([setTask(place, 'Sweep'), { kind: 'remove', tab: 'Tasks', rowIndex: tasksOf(changed.keep).findIndex((row) => row.Description === 'Dust') }]);
  assert.deepEqual(removed.changes.map((change) => [change.kind, change.before?.Description]), [['removed', 'Dust']]);
  assert.deepEqual(changesBetweenKeeps(profiles, profiles), []);
});

test('a save that leaves the same rows in another order works on the profile\'s keep again', () => {
  save([addTask('Sweep'), addTask('Dust')]);
  makeSavedKeepTheProfiles(PROFILE);
  const profiles = readKeepText(storedKeepText(PROFILE)).keep;
  const place = (keep, task) => tasksOf(keep).findIndex((row) => row.Description === task);
  // Sweep removed and one like it added: the same rows, with Sweep now under Dust.
  const reordered = save([{ kind: 'remove', tab: 'Tasks', rowIndex: place(profiles, 'Sweep') }, addTask('Sweep')]);
  assert.deepEqual(reordered.changes, []);
  assert.equal(storedSavedKeepText(PROFILE), null);
  assert.equal(place(reordered.keep, 'Dust'), place(profiles, 'Dust'), 'the page is handed the rows in the places storage has them');
  const changed = save([setTask(place(reordered.keep, 'Dust'), 'Dust the shelves')]);
  assert.deepEqual(changed.changes.map((change) => [change.kind, (change.row ?? change.before).Description]).sort(), [['added', 'Dust the shelves'], ['removed', 'Dust']]);
});

test('a slab does not make a keep again over changes saved to it', async () => {
  const bytes = buildSlabFile(inventedTabs());
  localStorage.setItem(slabKey(PROFILE), slabText('FortKnight.xlsx', bytes));
  localStorage.setItem(keepKey(PROFILE), JSON.stringify((await keepsOfSlab(bytes, 'FortKnight')).holders.find((holder) => holder.person === 'JV').keep));
  save([setTask(0, 'Pack the swimming bag')]);
  const savedText = storedSavedKeepText(PROFILE);
  const keepText = storedKeepText(PROFILE);
  const refused = await storeSlabWithItsFile(slabTextsOf(PROFILE), 'FortKnight.xlsx', bytes);
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /Press “Commit saved changes to my profile”, or delete every change to the keep/);
  assert.equal(storedSavedKeepText(PROFILE), savedText);
  assert.equal(storedKeepText(PROFILE), keepText);
  deleteSavedKeepChanges(PROFILE);
  assert.deepEqual(await storeSlabWithItsFile(slabTextsOf(PROFILE), 'FortKnight.xlsx', bytes), { ok: true, stored: 'remade' });
});

test('the pages draw the saved keep with each change marked as saved over the keep', async () => {
  const was = tasksOf(JSON.parse(handedOutText));
  assert.equal(keepWithSavedKeepChanges(PROFILE), null, 'with nothing saved the pages draw the profile\'s keep');
  save([setTask(0, 'Pack the swimming bag'), { kind: 'remove', tab: 'Tasks', rowIndex: 1 }, addTask('Sweep')]);
  const saved = await keepWithSavedChanges(PROFILE, readKeepText(storedKeepText(PROFILE)).keep);
  assert.equal(saved.of, 'keep');
  assert.equal(saved.count, 3);
  assert.deepEqual(saved.texts, keepTextsOf(PROFILE));
  const rows = tasksOf(saved.keep);
  assert.equal(savedTagOf(rows[0]), 'Changed by a saved change.');
  assert.equal(profilesCell(rows[0], 'Description', false), was[0].Description);
  assert.equal(profilesSays(rows[0]), 'Profile’s keep: ');
  assert.equal(savedTagOf(rows.at(-1)), 'Added by a saved change.');
  assert.equal(rows.filter((row) => savedTagOf(row) !== null).length, 2);
  const removals = savedRemovalsOf(saved.keep, 'Tasks');
  assert.deepEqual(removals.map((row) => row.Description), [was[1].Description]);
  assert.equal(savedOver(removals[0]), 'keep');
  assert.equal(profilesSays({}), 'Profile’s slab: ');
  // The marks ride under symbols, so the keep still stores as it was saved.
  assert.equal(JSON.stringify(saved.keep), storedSavedKeepText(PROFILE));
});

test('a saved keep that is not this keep with rows changed is not drawn, and is said', async () => {
  localStorage.setItem(savedKeepKey(PROFILE), JSON.stringify(await keepFor('AV')));
  assert.equal(keepWithSavedKeepChanges(PROFILE), null);
  assert.match(readKeepsOf(keepTextsOf(PROFILE)).reason, /another keep than the one on this profile/);
  assert.equal(makeSavedKeepTheProfiles(PROFILE).ok, false);
  localStorage.setItem(keepKey(PROFILE), 'not json');
  localStorage.setItem(savedKeepKey(PROFILE), handedOutText);
  assert.equal(readStoredKeep(PROFILE).status, 'cleared');
  assert.equal(storedSavedKeepText(PROFILE), null, 'a keep forgotten as unreadable takes its saved changes with it');
  localStorage.setItem(keepKey(PROFILE), handedOutText);
  localStorage.setItem(savedKeepKey(PROFILE), 'not a keep');
  assert.equal(keepWithSavedKeepChanges(PROFILE), null);
  assert.match(readKeepsOf(keepTextsOf(PROFILE)).reason, /no longer reads/);
  assert.equal(saveKnightsEdits(keepTextsOf(PROFILE), [setTask(0, 'x')]).ok, false);
  assert.deepEqual(deleteSavedKeepChanges(PROFILE), { ok: true });
});

test('the saved keep does not outlive the keep it was saved over', async () => {
  save([setTask(0, 'Pack the swimming bag')]);
  saveKeepToActiveProfile(await keepFor('JV'), PROFILE);
  assert.equal(storedSavedKeepText(PROFILE), null, 'a keep saved over the profile\'s removes it');
  save([setTask(0, 'Pack the swimming bag')]);
  forgetKeep(PROFILE);
  assert.equal(storedSavedKeepText(PROFILE), null, 'removing the keep removes it');
  localStorage.setItem(keepKey(PROFILE), handedOutText);
  save([setTask(0, 'Pack the swimming bag')]);
  importProfile({ profileId: PROFILE, saved: null, keepText: undefined, slabText: undefined, achievements: null });
  assert.notEqual(storedSavedKeepText(PROFILE), null, 'an import that leaves the keep leaves its saved changes');
  importProfile({ profileId: PROFILE, saved: null, keepText: handedOutText, slabText: undefined, achievements: null });
  assert.equal(storedSavedKeepText(PROFILE), null, 'an import that replaces the keep removes it');
});

test('the saved keep moves with its profile, goes with it, and holds its name', () => {
  save([setTask(0, 'Pack the swimming bag')]);
  const savedText = storedSavedKeepText(PROFILE);
  const renamed = renameProfileWithKeep(PROFILE, 'Juniper V');
  assert.equal(storedSavedKeepText(PROFILE), null);
  assert.equal(storedSavedKeepText(renamed), savedText);
  deleteProfileWithKeep(renamed);
  assert.equal(storedSavedKeepText(renamed), null);
  localStorage.setItem(savedKeepKey('left-behind'), savedText);
  assert.deepEqual(savedKeepsWithoutAProfile(), ['left-behind']);
  assert.throws(() => newProfileId(loadSettings(), 'Left behind'), /Changes to a keep are already saved/);
});
