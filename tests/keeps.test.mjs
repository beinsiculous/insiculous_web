// Keeps: who is given one, what each holds, what a handed-over file must be, and how a keep stays with
// its profile when the browser refuses a write half-way.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { forgetKeep, keepKey, keepProfileIds, readStoredKeep, storedKeepText } from '../src/lib/keeps/keep-store.js';
import { keepHolders, makeKeep } from '../src/lib/keeps/make-keep.js';
import {
  ProfileChanged, activeProfileKeep, deleteProfileWithKeep, keepsWithoutAProfile, readActiveKeep, renameProfileWithKeep, saveKeepToActiveProfile,
} from '../src/lib/keeps/profile-keeps.js';
import { shownValue } from '../src/lib/keeps/keep-view.js';
import { headersOfKeep, readKeep, readKeepText, starredOfKeep, tabsOfKeep } from '../src/lib/keeps/read-keep.js';
import {
  createProfile, duplicateProfile, loadSettings, newProfileId, profileIds, saveSettings, switchProfile, takenProfileIds,
} from '../src/lib/shared/user-settings.js';
import { chisel } from '../src/lib/slab/chisel.js';
import { readSlab } from '../src/lib/slab/read-slab.js';
import { buildSlabFile, INVENTED_STARRED_HEADERS, inventedTabs, inventedTabsWithStars, rowsOf } from './slab_fixture.mjs';

const SETTINGS_KEY_PATTERN = /settings/;

/** A stand-in for the browser's storage, which can be told to refuse the next writes to chosen keys. */
class FakeStorage {
  constructor() {
    this.items = new Map();
    this.refuses = () => false;
  }
  get length() { return this.items.size; }
  key(index) { return [...this.items.keys()][index] ?? null; }
  getItem(key) { return this.items.has(key) ? this.items.get(key) : null; }
  setItem(key, value) {
    if (this.refuses(key)) throw new Error('The quota has been exceeded.');
    this.items.set(key, String(value));
  }
  removeItem(key) { this.items.delete(key); }
}

/** What was announced on the page, in order, each with what storage held at that moment. */
let announced;

beforeEach(() => {
  globalThis.localStorage = new FakeStorage();
  announced = [];
  globalThis.Event = class { constructor(type) { this.type = type; } };
  globalThis.document = {
    dispatchEvent(event) {
      announced.push({ type: event.type, keeps: keepProfileIds(), profiles: profileIds(loadSettings()) });
    },
  };
});

async function stonesOf(tabs = inventedTabs()) {
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  return chisel(slab);
}

async function keepFor(person, tabs) {
  const stones = await stonesOf(tabs);
  return makeKeep(stones, keepHolders(stones).find((holder) => holder.person === person));
}

function settingsKeyOf(storage) {
  return [...storage.items.keys()].find((key) => SETTINGS_KEY_PATTERN.test(key) && !key.includes('fort-knight-keep'));
}

// ----- who is given a keep -----

test('the Keep column decides who is given a keep, and which types are made yet', async () => {
  assert.deepEqual(keepHolders(await stonesOf()), [
    { person: 'Rowan Vale', type: 'Champion', made: true },
    { person: 'Juniper Vale', type: 'Knight', made: true },
    { person: 'Ash Vale', type: 'Knight', made: true },
    { person: 'Grandma Fern', type: 'Royal', made: false },
    { person: 'Cousin Reed', type: 'Guest', made: false },
  ]);
});

test('a fort that names nobody is given a Champion\'s keep with no name on it', async () => {
  const tabs = inventedTabs();
  for (const tab of ['Friends&Family', 'Events', 'Tasks']) rowsOf(tabs, tab).length = 1;
  const stones = await stonesOf(tabs);
  assert.deepEqual(keepHolders(stones), [{ person: null, type: 'Champion', made: true }]);
  assert.deepEqual(makeKeep(stones, keepHolders(stones)[0]).meta, { format: 'fort-knight-keep', version: 7, type: 'Champion', person: null });
});

test('a keep of a type not made yet is refused, not guessed at', async () => {
  const stones = await stonesOf();
  assert.throws(() => makeKeep(stones, { person: 'Grandma Fern', type: 'Royal', made: false }), /Royal's keep is not made yet/);
});

// ----- what each keep holds -----

test('the Champion\'s keep is every stone whole', async () => {
  const stones = await stonesOf();
  const keep = makeKeep(stones, keepHolders(stones)[0]);
  assert.deepEqual(keep.meta, { format: 'fort-knight-keep', version: 7, type: 'Champion', person: 'Rowan Vale' });
  assert.deepEqual(keep.stones, stones);
});

test('a Knight\'s keep holds their own row, the rows that name them, and what every knight shares', async () => {
  const stones = await stonesOf();
  const tabs = tabsOfKeep(await keepFor('Juniper Vale'));
  assert.deepEqual(Object.keys(tabs).sort(), ['Cleaning', 'Events', 'Friends&Family', 'Meals', 'Operations', 'Shopping', 'Spirituality&Development', 'Tasks', 'Work']);
  // Of a tab that is the fort's, only the columns the site reads.
  assert.deepEqual(tabs.Meals, [{ Season: 'Winter' }, { Season: 'Summer' }]);
  assert.deepEqual(tabs.Cleaning.map((row) => Object.keys(row)), tabs.Cleaning.map(() => ['Room']));
  assert.deepEqual(headersOfKeep(await keepFor('Juniper Vale')).Meals, ['Season']);
  // Of the seasons, only what dates the days: each one's name and the words for its start.
  assert.deepEqual(tabs['Spirituality&Development'], [
    { Season: 'Winter', 'Season Start On The Sunday...': 'On or after December 1' },
    { Season: 'Summer', 'Season Start On The Sunday...': 'On or after June 1' },
  ]);
  assert.deepEqual(tabs['Friends&Family'].map((row) => row.Code), ['Juniper Vale']);
  assert.deepEqual(tabs.Tasks.map((row) => row.Task), ['Pack the library bag', 'Brush Biscuit']);
  assert.deepEqual(tabs.Events.map((row) => row["Description"]), ['Library story hour']);
  const whole = tabsOfKeep({ stones });
  for (const shared of ['Operations', 'Work', 'Shopping']) assert.deepEqual(tabs[shared], whole[shared], shared);
});

test('nothing that is not a knight\'s own travels in their keep', async () => {
  const text = JSON.stringify(await keepFor('Juniper Vale'));
  // Other people's rows, the fort's category rows, and the stones a knight is not given at all.
  for (const notTheirs of [
    'Rowan Vale', 'Ash Vale', 'Grandma Fern', 'Cousin Reed', 'The dog', 'Prefers wool', 'Deep winter',
    'Water the tomatoes', 'Write to Grandma Fern', 'Choir practice', 'Boiler service', 'Recycling to the kerb', 'Shake out the mats',
    'Pollen count high', 'Leek and potato soup', 'Midwinter', 'Midsummer', 'Generosity', 'Garden journal', 'December to February', 'Celebrated Heritage', 'Bookshelves',
    'Cabbage', 'Roast with trimmings', 'Veg - Hero', 'Stove and counters', 'Bagua', 'fun-knee',
  ]) assert.equal(text.includes(notTheirs), false, notTheirs);
});

test('a column or a tab the fort marks with @ travels in every keep, with every row', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Meals')[0][1] = 'Veg - Hero@';
  rowsOf(tabs, 'Tasks')[0][3] = 'Task @';
  rowsOf(tabs, 'Friends&Family')[0][16] = 'Notes!@';
  tabs.find((entry) => entry.tab === 'Health').tab = 'Health@';
  tabs.find((entry) => entry.tab === 'Cleaning').tab = 'Cleaning!@';
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  // The mark is on the column, never part of its name.
  assert.deepEqual(slab.shared, { 'Friends&Family': ['Notes'], Meals: ['Veg - Hero'], Tasks: ['Task'] });
  assert.deepEqual(slab.sharedTabs, ['Cleaning', 'Health']);
  assert.deepEqual(slab.starredTabs, ['Cleaning']);
  assert.deepEqual(slab.starred['Friends&Family'], ['Notes']);
  assert.equal(slab.headers.Meals[1], 'Veg - Hero');

  const stones = chisel(slab);
  const whole = tabsOfKeep({ stones });
  const knights = makeKeep(stones, keepHolders(stones).find((holder) => holder.person === 'Juniper Vale'));
  const kept = tabsOfKeep(knights);
  assert.deepEqual(kept.Health, whole.Health);
  assert.deepEqual(kept.Cleaning, whole.Cleaning);
  assert.deepEqual(kept.Meals, [{ Season: 'Winter', 'Veg - Hero': 'Cabbage' }, { Season: 'Summer', 'Veg - Hero': 'Tomato' }]);
  // On a tab whose rows belong to people, a marked column travels in everyone's rows, and the rest of a
  // row only where the row is the knight's own.
  assert.deepEqual(kept.Tasks.map((row) => row.Task), whole.Tasks.map((row) => row.Task));
  assert.deepEqual(kept.Tasks.filter((row) => Object.hasOwn(row, 'Category')).map((row) => row.Task), ['Pack the library bag', 'Brush Biscuit']);
  assert.deepEqual(kept['Friends&Family'].filter((row) => Object.hasOwn(row, 'Code')).map((row) => row.Code), ['Juniper Vale']);
  // Another person's row with nothing in its marked column does not travel as an empty row.
  const notesWritten = whole['Friends&Family'].filter((row) => row.Notes !== null || row.Code === 'Juniper Vale').length;
  assert.equal(kept['Friends&Family'].length, notesWritten);
  assert.equal(notesWritten < whole['Friends&Family'].length, true);
  assert.equal(JSON.stringify(knights).includes('Rowan Vale'), false);
  // What a keep carries is settled when it is made: it does not carry the fort's marks for it.
  for (const stone of knights.stones) assert.equal(stone.shared ?? stone.sharedTabs, undefined);
  assert.equal(readKeep(JSON.parse(JSON.stringify(knights))).ok, true);
  assert.equal(readKeep(JSON.parse(JSON.stringify(makeKeep(stones, keepHolders(stones)[0])))).ok, true);

  const refusal = async (change) => (await readSlab(buildSlabFile((() => { const changed = inventedTabs(); change(changed); return changed; })()))).reason;
  for (const markOnly of ['@', '@@']) assert.equal(await refusal((changed) => { rowsOf(changed, 'Meals')[0][1] = markOnly; }), 'Cell B1 of the `Meals` tab is a mark with no header; write the column\'s name before the `@`.');
  // The mark before the exclamation point is still refused when the new mark follows it.
  assert.match(await refusal((changed) => { rowsOf(changed, 'Friends&Family')[0][4] = 'Shirt*@'; }), /^Cell E1 of the `Friends&Family` tab says `Shirt\*@`\. The mark that keeps a column off the screen is now `!`: write `Shirt!@`\.$/);
  assert.match(await refusal((changed) => { changed.find((entry) => entry.tab === 'Meals').tab = 'Meals*@'; }), /^The slab has a tab named `Meals\*`\. The mark that keeps a tab off the screen is now `!`/);
  const doubled = inventedTabs();
  rowsOf(doubled, 'Meals')[0][1] = 'Veg - Hero@@';
  assert.deepEqual((await readSlab(buildSlabFile(doubled))).shared, { Meals: ['Veg - Hero'] });
});

test('a Category cell that joins several codes with & puts the row in each named person\'s keep', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks')[3][1] = 'Juniper Vale & ash vale';
  rowsOf(tabs, 'Events')[1][8] = 'Ash Vale&Juniper Vale';
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  const junipers = tabsOfKeep(await keepFor('Juniper Vale', tabs));
  const ashes = tabsOfKeep(await keepFor('Ash Vale', tabs));
  assert.equal(junipers.Tasks.some((row) => row.Category === 'Juniper Vale & ash vale'), true);
  assert.equal(ashes.Tasks.some((row) => row.Category === 'Juniper Vale & ash vale'), true);
  assert.equal(junipers.Events.some((row) => row.Category === 'Ash Vale&Juniper Vale'), true);
  assert.equal(ashes.Events.some((row) => row.Category === 'Ash Vale&Juniper Vale'), true);
  // A category whose own name has an & is still a category, and every joined part must be someone.
  const refusal = async (cell) => { const changed = inventedTabs(); rowsOf(changed, 'Tasks')[3][1] = cell; return (await readSlab(buildSlabFile(changed))).reason; };
  assert.equal(await refusal('Friends & Family'), undefined);
  for (const notPeople of ['Juniper Vale & Nobody', 'Juniper Vale &', 'Juniper Vale & Meals']) {
    assert.match(await refusal(notPeople), /^Cell B4 of the `Tasks` tab must name one of the ten categories, or a `Code` from the `Friends&Family` tab, or several codes joined by `&`, and it says/, notPeople);
  }
});

test('a knight is matched by name whatever the letter case and spacing of the cell that names them', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks')[3][1] = 'juniper  VALE';
  assert.deepEqual(tabsOfKeep(await keepFor('Juniper Vale', tabs)).Tasks.map((row) => row.Task), ['Pack the library bag', 'Brush Biscuit']);
});

test('a knight nothing names still gets a keep, with empty tabs where their rows would be', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks').splice(4, 1);
  const kept = tabsOfKeep(await keepFor('Ash Vale', tabs));
  assert.deepEqual(kept.Tasks, []);
  assert.deepEqual(kept.Events, []);
  assert.equal(kept.Operations.length, 14);
});

// ----- reading a keep someone was handed -----

test('every keep this site makes reads back, through text, as itself', async () => {
  const stones = await stonesOf();
  for (const holder of keepHolders(stones).filter((entry) => entry.made)) {
    const keep = makeKeep(stones, holder);
    const result = readKeepText(JSON.stringify(keep));
    assert.equal(result.ok, true, result.reason);
    assert.deepEqual(result.keep, keep);
  }
});

test('a file that is not a keep is refused in one sentence, and nothing throws', async () => {
  const keep = await keepFor('Juniper Vale');
  const withMeta = (meta) => ({ ...keep, meta: { ...keep.meta, ...meta } });
  const withoutFixKnit = { ...keep, stones: keep.stones.filter((stone) => stone.meta.stone !== 'fix-knit') };
  const fixKnit = keep.stones.find((stone) => stone.meta.stone === 'fix-knit');
  const withFixKnit = (changed) => ({ ...keep, stones: keep.stones.map((stone) => (stone === fixKnit ? { ...fixKnit, ...changed } : stone)) });
  const notAKeep = /^That file is not a Fort Knight keep\.$/;
  for (const [refused, pattern] of [
    [null, notAKeep], [[], notAKeep], ['keep', notAKeep], [{}, notAKeep], [{ meta: [] }, notAKeep],
    [withMeta({ format: 'stone' }), notAKeep],
    [withMeta({ version: '1' }), notAKeep],
    [withMeta({ version: 0 }), notAKeep],
    [withMeta({ person: 7 }), notAKeep],
    [withMeta({ type: null }), notAKeep],
    [withMeta({ type: '' }), notAKeep],
    [withMeta({ type: 'Commander' }), notAKeep],
    [{ ...keep, stones: [...keep.stones, { ...fixKnit, tabs: { Operations: [] } }] }, notAKeep],
    [withFixKnit({ tabs: { Operations: [{ 'Day Key': 0 }] } }), notAKeep],
    [withFixKnit({ tabs: { Operations: [{ 'Day Key': 15 }] } }), notAKeep],
    [{ ...keep, stones: 'all of them' }, notAKeep],
    [{ ...keep, stones: [null] }, notAKeep],
    [{ ...keep, stones: [{ meta: { stone: 'fix-knit' } }] }, notAKeep],
    [withoutFixKnit, notAKeep],
    [withFixKnit({ fortnight: undefined }), notAKeep],
    [withFixKnit({ fortnight: { startWeekday: 'Someday' } }), notAKeep],
    [withFixKnit({ tabs: {} }), notAKeep],
    [withFixKnit({ tabs: { Operations: [] } }), notAKeep],
    [withFixKnit({ tabs: { Operations: [{ 'Day Key': 'one' }] } }), notAKeep],
    [withFixKnit({ tabs: { Operations: 'fourteen' } }), notAKeep],
    [withFixKnit({ tabs: { Operations: [{ 'Day Key': 1, Weekday: { nested: true } }] } }), notAKeep],
    [withMeta({ format: 'keep' }), /before Fort Knight was rebuilt/],
    [withMeta({ format: 'myfort' }), /before Fort Knight was rebuilt/],
    [withMeta({ version: 8 }), /newer version of this site/],
    [withMeta({ version: 1, type: 'Champion', person: null }), /made before this site was last updated; upload your slab/],
    [withMeta({ version: 6, type: 'Champion', person: null }), /made before this site was last updated; upload your slab/],
    [withMeta({ version: 6, type: 'Knight', person: 'Juniper Vale' }), /ask your fort’s Champion for a new one/],
    [withMeta({ version: 6, type: 'Commander' }), notAKeep],
    [withMeta({ version: 6, person: 7 }), notAKeep],
    [withMeta({ type: 'Royal' }), /Royal's keep, which this site does not show yet/],
  ]) {
    const result = readKeep(refused);
    assert.equal(result.ok, false, JSON.stringify(refused)?.slice(0, 80));
    assert.match(result.reason, pattern);
  }
  assert.deepEqual(readKeepText('{ not json'), { ok: false, reason: 'That file is not readable JSON.' });
});

test('a table takes its columns from the keep\'s list, then from the rows it is given', async () => {
  const { cellOf, headersOfKeep, headersOfRows } = await import('../src/lib/keeps/read-keep.js');
  const rows = [{ Season: 'Winter', Emoji: '🌱' }, { Season: 'Summer', Emoji: null, Notes: 'late' }];
  assert.deepEqual(headersOfRows(rows), ['Season', 'Emoji', 'Notes']);
  assert.deepEqual(headersOfRows(rows, ['2026', 'Emoji', 'Season']), ['2026', 'Emoji', 'Season', 'Notes']);
  assert.deepEqual(headersOfRows([]), []);
  assert.equal(cellOf(rows[0], 'constructor'), null);
  assert.equal(cellOf(rows[0], 'Emoji'), '🌱');

  const champions = await keepFor('Rowan Vale');
  const knights = await keepFor('Juniper Vale');
  assert.equal(Object.keys(headersOfKeep(champions)).length, 10);
  // A knight's keep lists the headers of the tabs that travel, and no other tab's.
  assert.deepEqual(Object.keys(headersOfKeep(knights)).sort(), Object.keys(tabsOfKeep(knights)).sort());
  assert.deepEqual(headersOfKeep(readKeep(JSON.parse(JSON.stringify(knights))).keep), headersOfKeep(knights));

  const [first, ...others] = knights.stones;
  for (const unreadable of ['Code', { [Object.keys(first.tabs)[0]]: 'Code' }, { [Object.keys(first.tabs)[0]]: [7] }]) {
    assert.equal(readKeep({ ...knights, stones: [{ ...first, headers: unreadable }, ...others] }).ok, false);
  }
});

test('a stone or tab this site does not know is left out, so a page never draws it', async () => {
  const keep = await keepFor('Rowan Vale');
  const later = {
    ...keep,
    stones: [
      ...keep.stones.map((stone) => (stone.meta.stone === 'fun-knee' ? { ...stone, tabs: { ...stone.tabs, Tasks: [{ Task: 'smuggled' }], Later: 'anything' } } : stone)),
      { meta: { stone: 'a-ninth-stone' }, tabs: { Anything: 'at all' } },
    ],
  };
  const result = readKeep(later);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.keep.stones, keep.stones);
});

// ----- a keep and its profile -----

test('saving a keep saves the profile it is saved onto, under the name it already had', async () => {
  const keep = await keepFor('Rowan Vale');
  const { profileId, hasKeep } = activeProfileKeep();
  assert.equal(hasKeep, false);
  assert.deepEqual(profileIds(loadSettings()), []);
  assert.equal(saveKeepToActiveProfile(keep), profileId);
  assert.deepEqual(profileIds(loadSettings()), [profileId]);
  assert.deepEqual(readStoredKeep(profileId), { status: 'keep', keep });
  assert.deepEqual(keepsWithoutAProfile(), []);
  assert.equal(activeProfileKeep().hasKeep, true);
  // Both announcements come after both writes: a listener never sees a keep whose profile is not saved.
  assert.deepEqual(announced, [
    { type: 'beinsiculous:profiles-changed', keeps: [profileId], profiles: [profileId] },
    { type: 'beinsiculous:fort-knight-keep-changed', keeps: [profileId], profiles: [profileId] },
  ]);
});

test('a refused keep write changes nothing', async () => {
  const keep = await keepFor('Rowan Vale');
  localStorage.refuses = (key) => key.includes('fort-knight-keep');
  assert.throws(() => saveKeepToActiveProfile(keep), /quota/);
  assert.deepEqual(profileIds(loadSettings()), []);
  assert.deepEqual(keepProfileIds(), []);
});

test('a refused profile write takes the keep back out, or puts back the one that was there', async () => {
  const first = await keepFor('Rowan Vale');
  const second = await keepFor('Juniper Vale');
  const { profileId } = activeProfileKeep();
  localStorage.refuses = (key) => !key.includes('fort-knight-keep');
  assert.throws(() => saveKeepToActiveProfile(first), /quota/);
  assert.deepEqual(keepProfileIds(), [], 'no keep is left under a name no profile has');

  // An unsaved profile can already hold a keep that an earlier interruption left; a failed save must not eat it.
  localStorage.items.set(keepKey(profileId), JSON.stringify(first));
  assert.throws(() => saveKeepToActiveProfile(second), /quota/);
  assert.deepEqual(readStoredKeep(profileId), { status: 'keep', keep: first });
  assert.deepEqual(announced, [], 'a save that was undone is one no listener saw');
});

test('renaming a profile moves its keep with it', async () => {
  const keep = await keepFor('Rowan Vale');
  const fromId = saveKeepToActiveProfile(keep);
  const newId = renameProfileWithKeep(fromId, 'Stone Keeper');
  assert.equal(newId, 'stone-keeper');
  assert.deepEqual(profileIds(loadSettings()), ['stone-keeper']);
  assert.equal(loadSettings().activeWeightsId, 'stone-keeper');
  assert.deepEqual(keepProfileIds(), ['stone-keeper']);
  assert.deepEqual(readStoredKeep('stone-keeper'), { status: 'keep', keep });
});

test('a rename the browser refuses at either write leaves the profile and its keep where they were', async () => {
  const keep = await keepFor('Rowan Vale');
  const fromId = saveKeepToActiveProfile(keep);
  for (const refuses of [(key) => key === keepKey('stone-keeper'), (key) => !key.includes('fort-knight-keep')]) {
    localStorage.refuses = refuses;
    assert.throws(() => renameProfileWithKeep(fromId, 'Stone Keeper'), /quota/);
    localStorage.refuses = () => false;
    assert.deepEqual(profileIds(loadSettings()), [fromId]);
    assert.deepEqual(keepProfileIds(), [fromId]);
  }
});

test('a rename never takes over a keep stranded under the new name', async () => {
  const keep = await keepFor('Rowan Vale');
  const stranded = JSON.stringify(await keepFor('Juniper Vale'));
  const fromId = saveKeepToActiveProfile(keep);
  localStorage.items.set(keepKey('stone-keeper'), stranded);
  assert.throws(() => renameProfileWithKeep(fromId, 'Stone Keeper'), /A keep is already saved on this device under the name stone-keeper/);
  assert.equal(storedKeepText('stone-keeper'), stranded);
  assert.deepEqual(profileIds(loadSettings()), [fromId]);
  assert.deepEqual(readStoredKeep(fromId), { status: 'keep', keep });
});

test('no new profile can take the name a stranded keep is stored under', async () => {
  const fromId = saveKeepToActiveProfile(await keepFor('Rowan Vale'));
  const stranded = JSON.stringify(await keepFor('Juniper Vale'));
  localStorage.items.set(keepKey('stone-keeper'), stranded);
  const refused = /A keep is already saved on this device under the name stone-keeper/;
  assert.throws(() => newProfileId(loadSettings(), 'Stone Keeper'), refused);
  assert.throws(() => createProfile(loadSettings(), 'Stone Keeper'), refused);
  assert.throws(() => duplicateProfile(loadSettings(), fromId, 'Stone Keeper'), refused);
  // A generated name avoids it too, so Regenerate never offers a name that will be refused.
  assert.deepEqual(takenProfileIds(loadSettings()).sort(), [fromId, 'stone-keeper'].sort());
  assert.equal(storedKeepText('stone-keeper'), stranded);
});

test('a save is refused when the active profile is not the one the person was shown', async () => {
  const first = await keepFor('Rowan Vale');
  const shownProfileId = saveKeepToActiveProfile(first);
  // Another tab makes a second profile and switches to it while this tab's question is still open.
  const settings = loadSettings();
  switchProfile(settings, 'another-profile');
  saveSettings(settings);
  const knightsKeep = await keepFor('Juniper Vale');
  announced.length = 0;
  assert.throws(() => saveKeepToActiveProfile(knightsKeep, shownProfileId), ProfileChanged);
  assert.deepEqual(keepProfileIds(), [shownProfileId]);
  assert.deepEqual(readStoredKeep(shownProfileId), { status: 'keep', keep: first });
  assert.deepEqual(announced, []);
});

test('a rename of a profile another tab has already removed is refused', async () => {
  saveKeepToActiveProfile(await keepFor('Rowan Vale'));
  localStorage.items.set(keepKey('gone-already'), '{}');
  assert.throws(() => renameProfileWithKeep('gone-already', 'Stone Keeper'), /no profile called gone-already any more/);
  assert.deepEqual(keepProfileIds().includes('stone-keeper'), false);
});

test('a rename to a name already taken touches nothing', async () => {
  const fromId = saveKeepToActiveProfile(await keepFor('Rowan Vale'));
  assert.throws(() => renameProfileWithKeep(fromId, fromId), /already a profile/);
  assert.deepEqual(keepProfileIds(), [fromId]);
});

test('deleting a profile deletes its keep, and a refused delete deletes neither', async () => {
  const profileId = saveKeepToActiveProfile(await keepFor('Rowan Vale'));
  localStorage.refuses = (key) => !key.includes('fort-knight-keep');
  assert.throws(() => deleteProfileWithKeep(profileId), /quota/);
  localStorage.refuses = () => false;
  assert.deepEqual(profileIds(loadSettings()), [profileId]);
  assert.deepEqual(keepProfileIds(), [profileId]);

  deleteProfileWithKeep(profileId);
  assert.deepEqual(profileIds(loadSettings()), []);
  assert.deepEqual(keepProfileIds(), []);
});

test('a keep left under a name no profile has is listed, so it can be deleted', async () => {
  saveKeepToActiveProfile(await keepFor('Rowan Vale'));
  localStorage.items.set(keepKey('left-behind'), '{}');
  assert.deepEqual(keepsWithoutAProfile(), ['left-behind']);
});

// ----- what is already in storage -----

test('stored wreckage is forgotten, and a keep this page cannot draw is kept', async () => {
  assert.deepEqual(readStoredKeep('nobody'), { status: 'none' });

  localStorage.items.set(keepKey('torn'), '{"meta": ');
  assert.equal(readStoredKeep('torn').status, 'cleared');
  assert.equal(storedKeepText('torn'), null);
  assert.deepEqual(announced, [], 'clearing wreckage while reading does not call a redrawing listener back in');

  // A browser that will not remove it must not send a listener round in circles.
  localStorage.items.set(keepKey('stuck'), 'not json');
  localStorage.removeItem = () => { throw new Error('storage is read-only'); };
  document.dispatchEvent = () => readStoredKeep('stuck');
  assert.equal(readStoredKeep('stuck').status, 'cleared');
  forgetKeep('stuck');
  delete localStorage.removeItem;

  const newer = JSON.stringify({ ...(await keepFor('Rowan Vale')), meta: { format: 'fort-knight-keep', version: 8, type: 'Champion', person: null } });
  localStorage.items.set(keepKey('ahead'), newer);
  const kept = readStoredKeep('ahead');
  assert.equal(kept.status, 'kept');
  assert.match(kept.reason, /newer version of this site.*nothing was deleted/);
  assert.equal(storedKeepText('ahead'), newer);
});

test('a keep an update left behind earns Bump in the Road, once, and is still saved', async () => {
  const profileId = loadSettings().activeWeightsId;
  const older = await keepFor('Rowan Vale');
  localStorage.setItem(keepKey(profileId), JSON.stringify({ ...older, meta: { ...older.meta, version: older.meta.version - 1 } }));
  const stored = readActiveKeep();
  assert.equal(stored.status, 'kept');
  assert.equal(stored.bumped, true);
  assert.match(stored.reason, /made before this site was last updated/);
  const unlocks = () => Object.keys(JSON.parse(localStorage.getItem('beinsiculous.achievements') ?? '{"unlocks":{}}').unlocks);
  assert.deepEqual(unlocks(), ['bump-in-the-road']);
  const firstRecord = localStorage.getItem('beinsiculous.achievements');
  readActiveKeep();
  assert.equal(localStorage.getItem('beinsiculous.achievements'), firstRecord);
  // Achievements a visitor deleted stay deleted while the bumped keep is still saved.
  localStorage.removeItem('beinsiculous.achievements');
  readActiveKeep();
  assert.equal(localStorage.getItem('beinsiculous.achievements'), null);
  assert.notEqual(localStorage.getItem(keepKey(profileId)), null);
});

test('a keep that reads earns nothing for being read', async () => {
  localStorage.setItem(keepKey(loadSettings().activeWeightsId), JSON.stringify(await keepFor('Rowan Vale')));
  assert.equal(readActiveKeep().status, 'keep');
  assert.equal(localStorage.getItem('beinsiculous.achievements'), null);
});

test('the keep the site read before the rebuild is never read as one of these', async () => {
  localStorage.items.set('beinsiculous.keep', JSON.stringify({ meta: { format: 'keep', version: 1 }, days: {} }));
  assert.deepEqual(keepProfileIds(), []);
  assert.equal(activeProfileKeep().hasKeep, false);
  assert.equal(settingsKeyOf(localStorage), undefined);
});

test('the stars travel in a keep with the tab they mark, and are read back', async () => {
  const tabs = inventedTabsWithStars();
  rowsOf(tabs, 'Meals')[0][0] = `${rowsOf(tabs, 'Meals')[0][0]}!`;
  const champions = await keepFor('Rowan Vale', tabs);
  const knights = await keepFor('Juniper Vale', tabs);
  assert.deepEqual(Object.keys(starredOfKeep(champions)).sort(), ['Friends&Family', 'Meals']);
  // A star travels with its column: a Knight's keep carries the one column of Meals the site reads.
  assert.deepEqual(starredOfKeep(knights), { 'Friends&Family': [...INVENTED_STARRED_HEADERS], Meals: ['Season'] });
  for (const keep of [champions, knights]) {
    const read = readKeep(JSON.parse(JSON.stringify(keep)));
    assert.equal(read.ok, true, read.reason);
    assert.deepEqual(starredOfKeep(read.keep), starredOfKeep(keep));
  }
});

test('a keep whose list of starred columns cannot be read is refused, not drawn in full', async () => {
  for (const damaged of ['Shirt', ['Shirt'], { 'Friends&Family': 'Shirt' }, { 'Friends&Family': [1] }]) {
    const keep = JSON.parse(JSON.stringify(await keepFor('Rowan Vale', inventedTabsWithStars())));
    keep.stones.find((stone) => stone.meta.stone === 'folk-knowledge').starred = damaged;
    assert.equal(readKeep(keep).ok, false, JSON.stringify(damaged));
  }
});

test('a starred column shows only a cell that ends in a star, without the star', () => {
  assert.equal(shownValue('Leo', true), null);
  assert.equal(shownValue('Leo!', true), 'Leo');
  assert.equal(shownValue('Leo ! ', true), 'Leo');
  assert.equal(shownValue('!Leo', true), null);
  // A star alone shows nothing: there is no value beside it to show.
  assert.equal(shownValue('!', true), null);
  assert.equal(shownValue(' ! ', true), null);
  assert.equal(shownValue(32, true), null);
  assert.equal(shownValue(null, true), null);
  // A column that is not starred shows every cell as written, a star included.
  assert.equal(shownValue('Leo!', false), 'Leo!');
  assert.equal(shownValue(32, false), 32);
  // The asterisk the site read before is no mark now.
  assert.equal(shownValue('Leo*', true), null);
});
