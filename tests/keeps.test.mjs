// Keeps: who is given one, what each holds, what a handed-over file must be, and how a keep stays with
// its profile when the browser refuses a write half-way.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { forgetKeep, keepKey, keepProfileIds, readStoredKeep, storedKeepText } from '../src/lib/keeps/keep-store.js';
import { slabKey, slabText, storedSlabText } from '../src/lib/keeps/slab-store.js';
import { readActiveKeepRemade } from '../src/lib/keeps/saved-slab.js';
import { keepHolders, makeKeep } from '../src/lib/keeps/make-keep.js';
import {
  ProfileChanged, activeProfileKeep, deleteProfileWithKeep, keepsWithoutAProfile, readActiveKeep, renameProfileWithKeep, saveKeepToActiveProfile, saveSlabToActiveProfile,
} from '../src/lib/keeps/profile-keeps.js';
import { describeKeep, shownValue } from '../src/lib/keeps/keep-view.js';
import { hasRowsToChange } from '../src/lib/keeps/knights-keep.js';
import { headersOfKeep, readKeep, readKeepText, rolesOfKeep, rowsOfType, starredOfKeep, tabsOfKeep, typesOfKeep } from '../src/lib/keeps/read-keep.js';
import {
  createProfile, duplicateProfile, loadSettings, newProfileId, profileIds, saveSettings, switchProfile, takenProfileIds,
} from '../src/lib/shared/user-settings.js';
import { chisel } from '../src/lib/slab/chisel.js';
import { fortNameOfSlab } from '../src/lib/slab/fort-name.js';
import { keepFileName, slabFileName } from '../src/lib/download.js';
import { keepsOfSlab } from '../src/lib/keeps/keeps-of-slab.js';
import { readSlab } from '../src/lib/slab/read-slab.js';
import { buildSlabFile, INVENTED_GUESTS_KEEP, INVENTED_HEADERS, INVENTED_STARRED_HEADERS, inventedTabs, inventedTabsMoved, inventedTabsWithStars, inventedTabsWithoutBlocksOrRooms, rowsOf, withAGuestsKeep } from './slab_fixture.mjs';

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

async function stonesOf(tabs = inventedTabs(), fortName = undefined) {
  const slab = await readSlab(buildSlabFile(tabs), fortName);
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
    { person: 'RV', type: 'Champion', made: true },
    { person: 'JV', type: 'Knight', made: true },
    { person: 'AV', type: 'Knight', made: true },
    { person: 'GF', type: 'Royal', made: false },
    { person: 'CR', type: 'Guest', made: false },
  ]);
});

test('a keep of a type not made yet is refused, not guessed at', async () => {
  const stones = await stonesOf();
  assert.throws(() => makeKeep(stones, { person: 'GF', type: 'Royal', made: false }), /Royal's keep is not made yet/);
});

// ----- the Guest's keep -----

test('a Guest\'s keep is made for the one row named Guest, and for no other guest', async () => {
  const stones = await stonesOf(withAGuestsKeep(inventedTabs()));
  const holders = keepHolders(stones);
  assert.deepEqual(holders.filter((holder) => holder.type === 'Guest'), [
    { person: 'CR', type: 'Guest', made: false },
    { person: INVENTED_GUESTS_KEEP.code, type: 'Guest', made: true },
  ]);
  assert.throws(() => makeKeep(stones, { person: 'CR', type: 'Guest', made: true }), /CR is a guest the fort received/);
  // A fort need not hand one out: with no row named Guest, no guest has a keep.
  assert.deepEqual(keepHolders(await stonesOf()).filter((holder) => holder.type === 'Guest'), [{ person: 'CR', type: 'Guest', made: false }]);
});

test('a row named Guest that is not a guest by its Keep cell hands out nothing', async () => {
  const tabs = withAGuestsKeep(inventedTabs());
  rowsOf(tabs, 'Friends&Family').at(-1)[3] = 'Royal';
  assert.deepEqual(keepHolders(await stonesOf(tabs)).filter((holder) => holder.made).map((holder) => holder.type), ['Champion', 'Knight', 'Knight']);
});

test('the Guest\'s keep holds its row as the screen shows it and what every keep is given, and hands out that row alone', async () => {
  const tabs = withAGuestsKeep(inventedTabsWithStars());
  // A task and an event that name the row's code, and a Responsibility that names a royal: none makes a row a guest's.
  rowsOf(tabs, 'Tasks')[1][1] = INVENTED_GUESTS_KEEP.code;
  rowsOf(tabs, 'Events')[1][INVENTED_HEADERS.Events.indexOf('Category')] = INVENTED_GUESTS_KEEP.code;
  rowsOf(tabs, 'Friends&Family').at(-1)[17] = 'GF';
  const stones = await stonesOf(tabs);
  const keep = makeKeep(stones, keepHolders(stones).find((holder) => holder.type === 'Guest' && holder.made), 'Vale House');
  assert.deepEqual(keep.meta, { format: 'fort-knight-keep', version: keep.meta.version, type: 'Guest', person: INVENTED_GUESTS_KEEP.code, fort: 'Vale House' });
  const read = readKeepText(JSON.stringify(keep));
  assert.equal(read.ok, true, read.reason);
  assert.deepEqual(read.keep, keep);

  const people = tabsOfKeep(keep)['Friends&Family'];
  assert.equal(people.length, 1);
  const shownHeaders = INVENTED_HEADERS['Friends&Family'].filter((header) => !INVENTED_STARRED_HEADERS.includes(header)).concat('Name');
  assert.deepEqual(Object.keys(people[0]).sort(), [...shownHeaders].sort());
  assert.deepEqual(headersOfKeep(keep)['Friends&Family'], shownHeaders);
  assert.equal(people[0].Notes, INVENTED_GUESTS_KEEP.notes);
  assert.equal(starredOfKeep(keep)['Friends&Family'], undefined);

  assert.deepEqual([tabsOfKeep(keep).Tasks, tabsOfKeep(keep).Events], [[], []]);
  // Its one row is handed out, for a guest to put a name and a code in; no task or event is.
  const handedOut = keep.stones.flatMap((stone) => Object.entries(stone.handedOut ?? {}));
  assert.deepEqual(handedOut.filter(([, rows]) => rows.length > 0).map(([tab, rows]) => [tab, rows.map((row) => row.cells.Code)]), [['Friends&Family', [INVENTED_GUESTS_KEEP.code]]]);
  // What every knight shares is a guest's too: the days and the blocks whole.
  const knights = makeKeep(stones, keepHolders(stones).find((holder) => holder.person === 'JV'), 'Vale House');
  for (const tab of ['Operations', 'Work', 'Spirituality&Development']) assert.deepEqual(tabsOfKeep(keep)[tab], tabsOfKeep(knights)[tab], tab);
  assert.equal(JSON.stringify(keep).includes('Prefers wool'), false);
});

test('a cell of the Guest\'s row that the fort shows in a column kept off the screen travels, with its mark', async () => {
  const tabs = withAGuestsKeep(inventedTabsWithStars());
  rowsOf(tabs, 'Friends&Family').at(-1)[4] = 'Any!';
  const stones = await stonesOf(tabs);
  const keep = makeKeep(stones, keepHolders(stones).find((holder) => holder.type === 'Guest' && holder.made));
  const [row] = tabsOfKeep(keep)['Friends&Family'];
  assert.equal(row.Shirt, 'Any!');
  assert.deepEqual(starredOfKeep(keep)['Friends&Family'], ['Shirt']);
  assert.equal(shownValue(row.Shirt, true), 'Any');
  assert.equal(headersOfKeep(keep)['Friends&Family'].includes('Shirt'), true);
  assert.equal(Object.hasOwn(row, 'Pants'), false);
  assert.equal(readKeepText(JSON.stringify(keep)).ok, true);
});

test('a people tab kept off the screen whole still gives the Guest\'s keep its row', async () => {
  const tabs = withAGuestsKeep(inventedTabs());
  tabs.find((entry) => entry.tab === 'Friends&Family').tab = 'Friends&Family!';
  const stones = await stonesOf(tabs);
  const keep = makeKeep(stones, keepHolders(stones).find((holder) => holder.type === 'Guest' && holder.made));
  const [row] = tabsOfKeep(keep)['Friends&Family'];
  assert.deepEqual([row.Code, row.Keep, row.Notes], [INVENTED_GUESTS_KEEP.code, 'Guest', INVENTED_GUESTS_KEEP.notes]);
  assert.equal(readKeepText(JSON.stringify(keep)).keep.stones.some((stone) => (stone.starredTabs ?? []).includes('Friends&Family')), true);
});

test('a column or a tab marked with @ reaches the Guest\'s keep as it reaches a Knight\'s', async () => {
  const tabs = withAGuestsKeep(inventedTabs());
  rowsOf(tabs, 'Tasks')[0][3] += '@';
  tabs.find((entry) => entry.tab === 'Shopping').tab = 'Shopping@';
  const stones = await stonesOf(tabs);
  const [champion] = keepHolders(stones);
  const keep = makeKeep(stones, keepHolders(stones).find((holder) => holder.type === 'Guest' && holder.made));
  const whole = tabsOfKeep(makeKeep(stones, champion));
  assert.deepEqual(tabsOfKeep(keep).Shopping, whole.Shopping);
  assert.deepEqual(tabsOfKeep(keep).Tasks, whole.Tasks.map((row) => ({ Description: row.Description })));
});

test('the row of the Guest\'s keep is nobody a knight looks after, by the fort\'s name or by its code', async () => {
  const tabs = withAGuestsKeep(inventedTabs());
  rowsOf(tabs, 'Friends&Family')[2][17] = 'FortKnight';
  const stones = await stonesOf(tabs);
  const knights = makeKeep(stones, keepHolders(stones).find((holder) => holder.person === 'JV'));
  assert.deepEqual(tabsOfKeep(knights)['Friends&Family'].map((row) => row.Code), ['JV', 'GF', 'CR']);
  assert.equal(JSON.stringify(knights).includes(INVENTED_GUESTS_KEEP.notes), false);
  rowsOf(tabs, 'Friends&Family')[2][17] = INVENTED_GUESTS_KEEP.code;
  const refused = await readSlab(buildSlabFile(tabs));
  assert.match(refused.reason, /^Cell R3 of the `Friends&Family` tab says `GS`; a `Responsibility` cell must be blank, or name the `Code` of a Royal or a Guest/);
});

test('the Guest\'s keep is called that, and its file says Guest where a code would be', async () => {
  const stones = await stonesOf(withAGuestsKeep(inventedTabs()));
  const keep = makeKeep(stones, keepHolders(stones).find((holder) => holder.type === 'Guest' && holder.made), 'Vale House');
  assert.equal(keepFileName(keep), 'Guest_Vale House.json');
  assert.equal(describeKeep(keep), 'the Guest’s keep');
  // A guest changes the row of the Guest's keep, on the stone that holds it, and nothing else.
  assert.deepEqual(['fort-knight', 'folk-knowledge', 'fix-knit'].map((stone) => hasRowsToChange(keep, stone)), [false, true, false]);
});

// ----- a fort's name, and the names of its files -----

test('a fort is named by its slab\'s file, whatever the case of the extension, and FortKnight when the file has no name', () => {
  assert.equal(fortNameOfSlab('Vale House.xlsx'), 'Vale House');
  assert.equal(fortNameOfSlab('Vale House.XLSX'), 'Vale House');
  assert.equal(fortNameOfSlab('  Vale House .xlsx '), 'Vale House');
  assert.equal(fortNameOfSlab('Vale.House.xlsx'), 'Vale.House');
  assert.equal(fortNameOfSlab('.xlsx'), 'FortKnight');
  assert.equal(fortNameOfSlab(''), 'FortKnight');
  assert.equal(fortNameOfSlab(undefined), 'FortKnight');
});

test('a keep\'s file is its code and its fort, and a slab\'s file is its fort', async () => {
  const stones = await stonesOf();
  const [champion, knight] = keepHolders(stones);
  assert.equal(makeKeep(stones, knight, 'Vale House').meta.fort, 'Vale House');
  assert.equal(keepFileName(makeKeep(stones, knight, 'Vale House')), 'JV_Vale House.json');
  assert.equal(keepFileName(makeKeep(stones, champion, 'Vale House')), 'RV_Vale House.json');
  assert.equal(keepFileName({ meta: { person: null, fort: 'Vale House' } }), 'Champion_Vale House.json');
  assert.equal(keepFileName({ meta: { person: 'J/V', fort: 'Vale: House?' } }), 'J-V_Vale- House-.json');
  assert.equal(slabFileName('Vale House'), 'Vale House.xlsx');
  assert.equal(slabFileName('Vale/House'), 'Vale-House.xlsx');
  assert.equal(keepFileName({ meta: { person: ' ', fort: 'Vale House' } }), 'Champion_Vale House.json');
  assert.throws(() => makeKeep(stones, knight, ' '), /needs the fort's name/);
});

test('the keeps of a slab are made for the fort its file names, and a page must say which', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Friends&Family')[1][17] = 'vale house';
  const made = await keepsOfSlab(buildSlabFile(tabs), 'Vale House');
  assert.equal(made.ok, true, made.reason);
  assert.deepEqual(made.holders.filter((holder) => holder.made).map((holder) => holder.keep.meta.fort), ['Vale House', 'Vale House', 'Vale House']);
  await assert.rejects(() => keepsOfSlab(buildSlabFile(tabs)), /needs the fort's name/);
  await assert.rejects(() => keepsOfSlab(buildSlabFile(tabs), '  '), /needs the fort's name/);
  const underAnotherName = await keepsOfSlab(buildSlabFile(tabs), 'Vale House (1)');
  assert.equal(underAnotherName.ok, false);
  assert.match(underAnotherName.reason, /Vale House \(1\)/);
});

// ----- where a keep's rows are in the slab, and which are the knight's to change -----

function stoneOfKeep(keep, key) {
  return keep.stones.find((stone) => stone.meta.stone === key);
}

test('a Knight\'s keep says which row of the slab each of its rows is, wherever other people\'s rows sit', async () => {
  const fortKnight = stoneOfKeep(await keepFor('JV'), 'fort-knight');
  // JV's tasks are the third and the sixth of seven, under the header row.
  assert.deepEqual(fortKnight.rowNumbers.Tasks, [4, 7]);
  assert.deepEqual(fortKnight.rowNumbers.Events, [2]);
  assert.deepEqual(fortKnight.formulas.Tasks, [[], []]);
  assert.deepEqual(fortKnight.fixed.Tasks, [false, false]);
  assert.deepEqual(stoneOfKeep(await keepFor('JV'), 'folk-knowledge').rowNumbers, { 'Friends&Family': [3] });

  // A blank line in the spreadsheet is no row, and the rows after it keep their own numbers.
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks').splice(3, 0, []);
  assert.deepEqual(stoneOfKeep(await keepFor('JV', tabs), 'fort-knight').rowNumbers.Tasks, [5, 8]);
});

test('a Knight\'s keep carries the knight\'s own rows as they were handed out', async () => {
  const keep = await keepFor('JV');
  const fortKnight = stoneOfKeep(keep, 'fort-knight');
  assert.deepEqual(Object.keys(fortKnight.handedOut), ['Events', 'Tasks']);
  assert.deepEqual(fortKnight.handedOut.Tasks, [
    { rowNumber: 4, cells: fortKnight.tabs.Tasks[0] },
    { rowNumber: 7, cells: fortKnight.tabs.Tasks[1] },
  ]);
  assert.notEqual(fortKnight.handedOut.Tasks[0].cells, fortKnight.tabs.Tasks[0], 'a copy, so a change to a row is not a change to what was handed out');
  assert.deepEqual(stoneOfKeep(keep, 'folk-knowledge').handedOut['Friends&Family'].map((row) => row.cells.Code), ['JV']);
  assert.equal(stoneOfKeep(keep, 'fix-knit').handedOut, undefined, 'the fortnight\'s days are nobody\'s own');
  const champions = await keepFor('RV');
  assert.equal(champions.stones.some((stone) => stone.handedOut !== undefined), false, 'a Champion holds the slab itself');
});

test('a row that travels only for its @ column is in the keep and is not the knight\'s to change', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks')[0][3] = 'Description@';
  const fortKnight = stoneOfKeep(await keepFor('JV', tabs), 'fort-knight');
  assert.equal(fortKnight.tabs.Tasks.length, 7);
  assert.deepEqual(fortKnight.rowNumbers.Tasks, [2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(fortKnight.handedOut.Tasks.map((row) => row.rowNumber), [4, 7]);
});

test('a knight is handed the rows of the royals and guests they are responsible for', async () => {
  const withResponsibility = (written) => {
    const tabs = inventedTabs();
    rowsOf(tabs, 'Friends&Family')[2][17] = written;
    rowsOf(tabs, 'Tasks').push([4, 'GF', 'Visits', 'Drive to the clinic'], [6, 'CR & AV', 'Visits', 'Make up the spare bed']);
    return tabs;
  };
  const codesAndTasks = async (written) => {
    const keep = await keepFor('JV', withResponsibility(written));
    return {
      codes: stoneOfKeep(keep, 'folk-knowledge').tabs['Friends&Family'].map((row) => row.Code),
      tasks: stoneOfKeep(keep, 'fort-knight').tabs.Tasks.map((row) => row.Description),
      handedOut: stoneOfKeep(keep, 'fort-knight').handedOut.Tasks.map((row) => row.rowNumber),
    };
  };
  assert.deepEqual(await codesAndTasks(null), { codes: ['JV'], tasks: ['Pack the library bag', 'Brush Biscuit'], handedOut: [4, 7] });
  assert.deepEqual(await codesAndTasks('gf'), {
    codes: ['JV', 'GF'], tasks: ['Pack the library bag', 'Brush Biscuit', 'Drive to the clinic'], handedOut: [4, 7, 9],
  });
  const everyone = {
    codes: ['JV', 'GF', 'CR'],
    tasks: ['Pack the library bag', 'Brush Biscuit', 'Drive to the clinic', 'Make up the spare bed'],
    handedOut: [4, 7, 9, 10],
  };
  assert.deepEqual(await codesAndTasks('GF & CR'), everyone);
  // The fort's name is every royal and every guest, and no knight, not the Champion, and nobody with no keep.
  assert.deepEqual(await codesAndTasks('FortKnight'), everyone);
});

test('the lists beside a keep\'s rows are filled out for a row added in the file, and read back', async () => {
  const keep = await keepFor('JV');
  const edited = JSON.parse(JSON.stringify(keep));
  const fortKnight = stoneOfKeep(edited, 'fort-knight');
  fortKnight.tabs.Tasks.push({ 'Day Key': 3, Category: 'JV', Subject: 'School', Description: 'Return the library books' });
  const read = readKeep(edited);
  assert.equal(read.ok, true, read.reason);
  const readStone = stoneOfKeep(read.keep, 'fort-knight');
  assert.deepEqual(readStone.rowNumbers.Tasks, [4, 7, null]);
  assert.deepEqual(readStone.formulas.Tasks, [[], [], []]);
  assert.deepEqual(readStone.fixed.Tasks, [false, false, false]);
  assert.deepEqual(readStone.handedOut, fortKnight.handedOut);
});

test('a row that travels for its @ column alone lists no formula of a cell it does not carry', async () => {
  const tabs = inventedTabs();
  const tasks = rowsOf(tabs, 'Tasks');
  tasks[0].push('Extra@');
  // AV's task: a formula in a column that stays behind, and a note that travels.
  tasks[4][3] = { formula: 'UPPER("water")', text: 'WATER' };
  tasks[4].push('for everyone');
  tasks[3][3] = { formula: 'LOWER("PACK")', text: 'pack' };
  const fortKnight = stoneOfKeep(await keepFor('JV', tabs), 'fort-knight');
  assert.deepEqual(fortKnight.tabs.Tasks.map((row) => Object.keys(row).length), [5, 1, 5]);
  assert.deepEqual(fortKnight.formulas.Tasks, [['Description'], [], []]);
  assert.deepEqual(fortKnight.fixed.Tasks, [true, true, false]);
});

test('a row is a knight\'s only when its cell names one of their people, whatever else the cell could be read as', async () => {
  const { codesOf, isOneOfTheirRows, knightsPeople } = await import('../src/lib/keeps/knights-rows.js');
  const peopleRows = [
    { Code: 'Family', Keep: 'Knight', Responsibility: null },
    { Code: 'A', Keep: 'Knight', Responsibility: 'Fort' },
    { Code: 'A & B', Keep: 'Knight', Responsibility: null },
    { Code: null, Keep: 'Royal', Responsibility: null },
    { Code: 'Gran', Keep: 'Royal', Responsibility: null },
    { Notes: 'a row that travels for its @ column alone' },
  ];
  const everyCode = codesOf(peopleRows);
  assert.deepEqual([...knightsPeople(peopleRows, 'A', 'Fort')], ['a', 'gran'], 'a royal with no code is nobody');
  assert.deepEqual([...knightsPeople(peopleRows, null, 'Fort')], [], 'the keep of a fort that lists nobody is nobody\'s');
  assert.deepEqual([...knightsPeople(peopleRows, ' ', 'Fort')], []);
  const family = knightsPeople(peopleRows, 'Family', 'Fort');
  assert.equal(isOneOfTheirRows('tasks', { Category: 'Friends & Family' }, family, everyCode), false, 'a category\'s own name is the fort\'s');
  assert.equal(isOneOfTheirRows('tasks', { Category: 'Family' }, family, everyCode), true);
  const justA = knightsPeople(peopleRows, 'A', 'Nowhere');
  assert.equal(isOneOfTheirRows('tasks', { Category: 'A & B' }, justA, everyCode), false, 'somebody\'s whole code is that one person');
  assert.equal(isOneOfTheirRows('tasks', { Category: 'A & Family' }, justA, everyCode), true);
  assert.equal(isOneOfTheirRows('tasks', { Category: null }, justA, everyCode), false);
  assert.equal(isOneOfTheirRows('tasks', { Category: 'B &' }, new Set(['']), everyCode), false);
  assert.equal(isOneOfTheirRows('people', { Code: null, Keep: 'Royal' }, new Set(['']), everyCode), false);
  assert.equal(isOneOfTheirRows('people', { Code: 'a', Keep: 'Knight' }, justA, everyCode), true);
  for (const type of ['plain', 'days', 'rooms', undefined]) assert.equal(isOneOfTheirRows(type, { Category: 'A', Code: 'A' }, justA, everyCode), false, 'only the tabs whose rows belong to people');
});

test('in a fort named as one of its royals is coded, a knight who names that royal is handed that royal alone', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Friends&Family')[1][17] = null;
  rowsOf(tabs, 'Friends&Family')[2][17] = 'GF';
  const stones = await stonesOf(tabs, 'GF');
  const keep = makeKeep(stones, keepHolders(stones)[1], 'GF');
  assert.deepEqual(stoneOfKeep(keep, 'folk-knowledge').tabs['Friends&Family'].map((row) => row.Code), ['JV', 'GF']);
});

// ----- what each keep holds -----

test('the Champion\'s fort is every stone whole', async () => {
  const stones = await stonesOf();
  const keep = makeKeep(stones, keepHolders(stones)[0]);
  assert.deepEqual(keep.meta, { format: 'fort-knight-keep', version: 10, type: 'Champion', person: 'RV', fort: 'FortKnight' });
  assert.deepEqual(keep.stones, stones);
});

test('a Knight\'s keep holds their own row, the rows that name them, and what every knight shares', async () => {
  const stones = await stonesOf();
  const tabs = tabsOfKeep(await keepFor('JV'));
  assert.deepEqual(Object.keys(tabs).sort(), ['Cleaning', 'Events', 'Friends&Family', 'Meals', 'Operations', 'Spirituality&Development', 'Tasks', 'Work']);
  // Of a tab that is the fort's, only the columns the site reads.
  assert.deepEqual(tabs.Meals, [{ Season: 'Winter' }, { Season: 'Summer' }]);
  assert.deepEqual(tabs.Cleaning.map((row) => Object.keys(row)), tabs.Cleaning.map(() => ['Room']));
  assert.deepEqual(headersOfKeep(await keepFor('JV')).Meals, ['Season']);
  // Of the seasons, only what dates the days: each one's name and the words for its start.
  assert.deepEqual(tabs['Spirituality&Development'], [
    { Season: 'Winter', 'Season Start On The Sunday...': 'On or after December 1' },
    { Season: 'Summer', 'Season Start On The Sunday...': 'On or after June 1' },
  ]);
  assert.deepEqual(tabs['Friends&Family'].map((row) => row.Code), ['JV']);
  assert.deepEqual(tabs.Tasks.map((row) => row.Description), ['Pack the library bag', 'Brush Biscuit']);
  assert.deepEqual(tabs.Events.map((row) => row["Description"]), ['Library story hour']);
  const whole = tabsOfKeep({ stones });
  for (const shared of ['Operations', 'Work']) assert.deepEqual(tabs[shared], whole[shared], shared);
});

/** The tabs a keep carries, each with its type and the headers it lists, in the keep's order. */
const carriedBy = (keep) => Object.fromEntries(Object.keys(tabsOfKeep(keep)).map((tab) => [tab, [typesOfKeep(keep)[tab], headersOfKeep(keep)[tab]]]));

test('a Knight\'s keep carries exactly these tabs and columns, whichever tabs the fort keeps its people and its days on', async () => {
  const SEASONS = ['Season', 'Season Start On The Sunday...'];
  assert.deepEqual(carriedBy(await keepFor('JV')), {
    Events: ['events', INVENTED_HEADERS.Events],
    Tasks: ['tasks', INVENTED_HEADERS.Tasks],
    Operations: ['days', INVENTED_HEADERS.Operations],
    Meals: ['kept-by-season', ['Season']],
    Cleaning: ['rooms', ['Room']],
    'Friends&Family': ['people', INVENTED_HEADERS['Friends&Family']],
    'Spirituality&Development': ['season-starts', SEASONS],
    Work: ['blocks', INVENTED_HEADERS.Work],
  });
  const moved = await keepFor('JV', inventedTabsMoved());
  assert.deepEqual(carriedBy(moved), {
    Events: ['events', INVENTED_HEADERS.Events],
    Tasks: ['tasks', INVENTED_HEADERS.Tasks],
    Operations: ['people', INVENTED_HEADERS['Friends&Family']],
    Meals: ['kept-by-season', ['Season']],
    Cleaning: ['rooms', ['Room']],
    'Spirituality&Development': ['season-starts', SEASONS],
    Health: ['days', INVENTED_HEADERS.Operations],
    Work: ['blocks', INVENTED_HEADERS.Work],
  });
  // The people, on whichever tab, are the knight's own row and nobody else's; the days are whole.
  assert.deepEqual(tabsOfKeep(moved).Operations.map((row) => row.Code), ['JV']);
  assert.deepEqual(rowsOfType(moved, 'people'), rowsOfType(await keepFor('JV'), 'people'));
  assert.deepEqual(rowsOfType(moved, 'days'), rowsOfType(await keepFor('JV'), 'days'));
  assert.equal(rowsOfType(moved, 'days').length, 14);
  assert.deepEqual(Object.keys(moved.stones.find((stone) => stone.meta.stone === 'fix-knit').handedOut), ['Operations']);
  assert.equal(moved.stones.find((stone) => stone.meta.stone === 'fun-knee').fortnight.startWeekday, 'Sunday');
  // The health reminders, which no type claims, went to `Friends&Family` and stay with the Champion.
  assert.equal(JSON.stringify(moved).includes('Pollen count high'), false);

  const bare = await keepFor('JV', inventedTabsWithoutBlocksOrRooms());
  assert.deepEqual(Object.keys(carriedBy(bare)).sort(), ['Events', 'Friends&Family', 'Meals', 'Operations', 'Spirituality&Development', 'Tasks']);
});

test('a keep says what a tab is only for a tab it carries', async () => {
  const keep = await keepFor('JV');
  assert.deepEqual(Object.keys(typesOfKeep(keep)).sort(), Object.keys(tabsOfKeep(keep)).sort());
  assert.deepEqual(rolesOfKeep(keep), { Meals: { season: 'Season' }, 'Spirituality&Development': { seasonStart: 'Season Start On The Sunday...', season: 'Season' } });
  for (const stone of keep.stones) assert.deepEqual(Object.keys(stone.types), Object.keys(stone.tabs), stone.meta.stone);
  assert.equal(typesOfKeep(keep).Shopping, undefined);
  assert.equal(typesOfKeep(keep).Health, undefined);
});

test('Shopping travels in a Knight\'s keep only when its fort marks it with @', async () => {
  assert.equal(tabsOfKeep(await keepFor('JV')).Shopping, undefined);
  const tabs = inventedTabs();
  tabs.find((entry) => entry.tab === 'Shopping').tab = 'Shopping@';
  const stones = await stonesOf(tabs);
  assert.deepEqual(tabsOfKeep(await keepFor('JV', tabs)).Shopping, tabsOfKeep({ stones }).Shopping);
});

test('the season-start tab carries its season, its start and its emoji, and no column of the fort\'s own', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Spirituality&Development')[0][1] = 'Season Start';
  rowsOf(tabs, 'Spirituality&Development')[0].push('Emoji');
  rowsOf(tabs, 'Spirituality&Development')[1].push('❄');
  const keep = await keepFor('JV', tabs);
  assert.deepEqual(headersOfKeep(keep)['Spirituality&Development'], ['Season', 'Season Start', 'Emoji']);
  assert.deepEqual(tabsOfKeep(keep)['Spirituality&Development'][0], { Season: 'Winter', 'Season Start': 'On or after December 1', Emoji: '❄' });
  assert.deepEqual(rolesOfKeep(keep)['Spirituality&Development'], { seasonStart: 'Season Start', season: 'Season' });
});

test('any tab with a Season column of its own travels as that column, and a mark never brings the people whole', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Health')[0].push('Season');
  rowsOf(tabs, 'Health')[1].push('Winter');
  const keep = await keepFor('JV', tabs);
  assert.deepEqual([typesOfKeep(keep).Health, headersOfKeep(keep).Health, tabsOfKeep(keep).Health[0]], ['kept-by-season', ['Season'], { Season: 'Winter' }]);

  // The reader refuses a people tab marked whole. Stones that say so all the same are not believed.
  const stones = await stonesOf();
  const marked = stones.map((stone) => (stone.meta.stone === 'folk-knowledge' ? { ...stone, sharedTabs: ['Friends&Family'] } : stone));
  const knights = makeKeep(marked, keepHolders(marked).find((holder) => holder.person === 'JV'));
  assert.deepEqual(tabsOfKeep(knights)['Friends&Family'].map((row) => row.Code), ['JV']);
});

test('nothing that is not a knight\'s own travels in their keep', async () => {
  const text = JSON.stringify(await keepFor('JV'));
  // Other people's rows, the fort's category rows, and the stones a knight is not given at all.
  for (const notTheirs of [
    'RV', 'AV', 'GF', 'CR', 'The dog', 'Prefers wool', 'Deep winter',
    'Water the tomatoes', 'Write to Grandma Fern', 'Choir practice', 'Boiler service', 'Recycling to the kerb', 'Shake out the mats',
    'Pollen count high', 'Leek and potato soup', 'Midwinter', 'Midsummer', 'Generosity', 'Garden journal', 'December to February', 'Celebrated Heritage', 'Bookshelves',
    'Cabbage', 'Roast with trimmings', 'Veg - Hero', 'Stove and counters', 'Bagua', 'fun-knee',
  ]) assert.equal(text.includes(notTheirs), false, notTheirs);
});

test('a column or a tab the fort marks with @ travels in every keep, with every row', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Meals')[0][1] = 'Veg - Hero@';
  rowsOf(tabs, 'Tasks')[0][3] = 'Description @';
  rowsOf(tabs, 'Friends&Family')[0][16] = 'Notes!@';
  tabs.find((entry) => entry.tab === 'Health').tab = 'Health@';
  tabs.find((entry) => entry.tab === 'Cleaning').tab = 'Cleaning!@';
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  // The mark is on the column, never part of its name.
  assert.deepEqual(slab.shared, { 'Friends&Family': ['Notes'], Meals: ['Veg - Hero'], Tasks: ['Description'] });
  assert.deepEqual(slab.sharedTabs, ['Cleaning', 'Health']);
  assert.deepEqual(slab.starredTabs, ['Cleaning']);
  assert.deepEqual(slab.starred['Friends&Family'], ['Notes']);
  assert.equal(slab.headers.Meals[1], 'Veg - Hero');

  const stones = chisel(slab);
  const whole = tabsOfKeep({ stones });
  const knights = makeKeep(stones, keepHolders(stones).find((holder) => holder.person === 'JV'));
  const kept = tabsOfKeep(knights);
  assert.deepEqual(kept.Health, whole.Health);
  assert.deepEqual(kept.Cleaning, whole.Cleaning);
  assert.deepEqual(kept.Meals, [{ Season: 'Winter', 'Veg - Hero': 'Cabbage' }, { Season: 'Summer', 'Veg - Hero': 'Tomato' }]);
  // On a tab whose rows belong to people, a marked column travels in everyone's rows, and the rest of a
  // row only where the row is the knight's own.
  assert.deepEqual(kept.Tasks.map((row) => row.Description), whole.Tasks.map((row) => row.Description));
  assert.deepEqual(kept.Tasks.filter((row) => Object.hasOwn(row, 'Category')).map((row) => row.Description), ['Pack the library bag', 'Brush Biscuit']);
  assert.deepEqual(kept['Friends&Family'].filter((row) => Object.hasOwn(row, 'Code')).map((row) => row.Code), ['JV']);
  // Another person's row with nothing in its marked column does not travel as an empty row.
  const notesWritten = whole['Friends&Family'].filter((row) => row.Notes !== null || row.Code === 'JV').length;
  assert.equal(kept['Friends&Family'].length, notesWritten);
  assert.equal(notesWritten < whole['Friends&Family'].length, true);
  assert.equal(JSON.stringify(knights).includes('RV'), false);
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
  rowsOf(tabs, 'Tasks')[3][1] = 'JV & a v';
  rowsOf(tabs, 'Events')[1][8] = 'AV&JV';
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  const junipers = tabsOfKeep(await keepFor('JV', tabs));
  const ashes = tabsOfKeep(await keepFor('AV', tabs));
  assert.equal(junipers.Tasks.some((row) => row.Category === 'JV & a v'), true);
  assert.equal(ashes.Tasks.some((row) => row.Category === 'JV & a v'), true);
  assert.equal(junipers.Events.some((row) => row.Category === 'AV&JV'), true);
  assert.equal(ashes.Events.some((row) => row.Category === 'AV&JV'), true);
  // A category whose own name has an & is still a category, and every joined part must be someone.
  const refusal = async (cell) => { const changed = inventedTabs(); rowsOf(changed, 'Tasks')[3][1] = cell; return (await readSlab(buildSlabFile(changed))).reason; };
  assert.equal(await refusal('Friends & Family'), undefined);
  for (const notPeople of ['JV & Nobody', 'JV &', 'JV & Meals']) {
    assert.match(await refusal(notPeople), /^Cell B4 of the `Tasks` tab must name one of the ten categories, or a `Code` from the `Friends&Family` tab, or several codes joined by `&`, and it says/, notPeople);
  }
});

test('a knight is matched by name whatever the letter case and spacing of the cell that names them', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks')[3][1] = 'j  V';
  assert.deepEqual(tabsOfKeep(await keepFor('JV', tabs)).Tasks.map((row) => row.Description), ['Pack the library bag', 'Brush Biscuit']);
});

test('a knight nothing names still gets a keep, with empty tabs where their rows would be', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks').splice(4, 1);
  const kept = tabsOfKeep(await keepFor('AV', tabs));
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
  const keep = await keepFor('JV');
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
    [withMeta({ version: 11 }), /newer version of this site/],
    [withMeta({ fort: undefined }), notAKeep],
    [withMeta({ fort: ' ' }), notAKeep],
    [withMeta({ fort: 7 }), notAKeep],
    [withMeta({ person: null }), notAKeep],
    [withMeta({ person: ' ' }), notAKeep],
    [withFixKnit({ rowNumbers: 'fourteen' }), notAKeep],
    [withFixKnit({ rowNumbers: { Operations: null } }), notAKeep],
    [withFixKnit({ formulas: { Operations: null } }), notAKeep],
    [withFixKnit({ fixed: { Operations: null } }), notAKeep],
    [withFixKnit({ rowNumbers: { Operations: [...fixKnit.rowNumbers.Operations, 99] } }), notAKeep],
    [withFixKnit({ rowNumbers: { Operations: [2, 2] } }), notAKeep],
    [withFixKnit({ rowNumbers: { Operations: [0] } }), notAKeep],
    [withFixKnit({ rowNumbers: { Operations: ['2'] } }), notAKeep],
    [withFixKnit({ formulas: { Operations: [null] } }), notAKeep],
    [withFixKnit({ formulas: { Operations: [[7]] } }), notAKeep],
    [withFixKnit({ fixed: { Operations: ['false'] } }), notAKeep],
    [withFixKnit({ handedOut: [] }), notAKeep],
    [withFixKnit({ handedOut: { Operations: [{ rowNumber: 2 }] } }), notAKeep],
    [withFixKnit({ handedOut: { Operations: [{ rowNumber: 2, cells: { Weekday: { nested: true } } }] } }), notAKeep],
    [withFixKnit({ handedOut: { Operations: [{ rowNumber: 2, cells: {} }, { rowNumber: 2, cells: {} }] } }), notAKeep],
    [withMeta({ version: 1, type: 'Champion', person: null }), /made before this site was last updated; upload your slab/],
    [withMeta({ version: 6, type: 'Champion', person: null }), /made before this site was last updated; upload your slab/],
    [withMeta({ version: 6, type: 'Knight', person: 'JV' }), /ask your fort’s Champion for a new one/],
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

test('a keep whose tabs do not say what they are, or say what a slab could not, is refused and nothing throws', async () => {
  const keep = await keepFor('JV');
  const fort = await keepFor('RV');
  /** `from` with `change` made to a copy of the stone that carries `tab`. */
  const changing = (tab, change, from = keep) => {
    const copy = JSON.parse(JSON.stringify(from));
    change(copy.stones.find((stone) => Object.hasOwn(stone.tabs, tab)), copy);
    return copy;
  };
  const days = tabsOfKeep(keep).Operations;
  const refused = {
    'a tab with no type': changing('Meals', (stone) => { delete stone.types.Meals; }),
    'a type this site does not know': changing('Meals', (stone) => { stone.types.Meals = 'ledger'; }),
    'a type that is not text': changing('Meals', (stone) => { stone.types.Meals = ['kept-by-season']; }),
    'types that are a list': changing('Meals', (stone) => { stone.types = ['kept-by-season']; }),
    'no types at all': changing('Meals', (stone) => { delete stone.types; }),
    'roles that are a list': changing('Meals', (stone) => { stone.roles = []; }),
    'no roles at all': changing('Meals', (stone) => { delete stone.roles; }),
    'a tab with no list of headers': changing('Meals', (stone) => { delete stone.headers.Meals; }),
    'no headers at all': changing('Meals', (stone) => { delete stone.headers; }),
    'Tasks as another type': changing('Tasks', (stone) => { stone.types.Tasks = 'plain'; }),
    'Events as the people': changing('Events', (stone) => { stone.types.Events = 'people'; }),
    'another tab as the tasks': changing('Meals', (stone) => { stone.types.Meals = 'tasks'; }),
    'two tabs of people': changing('Cleaning', (stone) => { stone.types.Cleaning = 'people'; }),
    'two tabs of days, in two stones': changing('Work', (stone) => { stone.types.Work = 'days'; }),
    'two season-start tabs': changing('Meals', (stone) => { stone.types.Meals = 'season-starts'; stone.roles.Meals = { season: 'Season', seasonStart: 'Season' }; }),
    'no days tab': changing('Operations', (stone) => { stone.types.Operations = 'plain'; }),
    'thirteen days': changing('Operations', (stone) => { for (const list of [stone.tabs, stone.rowNumbers, stone.formulas, stone.fixed]) list.Operations.pop(); }),
    'fifteen days': changing('Operations', (stone) => { stone.tabs.Operations.push({ 'Day Key': 15, Weekday: 'Sunday' }); }),
    'a day twice': changing('Operations', (stone) => { stone.tabs.Operations[13]['Day Key'] = 1; }),
    'a day with no key': changing('Operations', (stone) => { delete stone.tabs.Operations[3]['Day Key']; }),
    'a day keyed in text': changing('Operations', (stone) => { stone.tabs.Operations[3]['Day Key'] = '4'; }),
    'the days with no fortnight': changing('Operations', (stone) => { delete stone.fortnight; }),
    'the days starting on no weekday': changing('Operations', (stone) => { stone.fortnight = { startWeekday: 'Someday' }; }),
    'a fortnight on a stone without the days': changing('Meals', (stone) => { stone.fortnight = { startWeekday: 'Sunday' }; }),
    'a season-start tab with no roles': changing('Spirituality&Development', (stone) => { delete stone.roles['Spirituality&Development']; }),
    'a season-start tab with no start': changing('Spirituality&Development', (stone) => { delete stone.roles['Spirituality&Development'].seasonStart; }),
    'a season-start tab with no season': changing('Spirituality&Development', (stone) => { delete stone.roles['Spirituality&Development'].season; }),
    'a start column the tab does not list': changing('Spirituality&Development', (stone) => { stone.roles['Spirituality&Development'].seasonStart = 'Begins'; }),
    'one column as both': changing('Spirituality&Development', (stone) => { stone.roles['Spirituality&Development'].seasonStart = 'Season'; }),
    'a role that is not text': changing('Spirituality&Development', (stone) => { stone.roles['Spirituality&Development'].season = 7; }),
    'a tab kept by season with no season role': changing('Meals', (stone) => { stone.roles.Meals = {}; }),
    'a season column the tab does not list': changing('Meals', (stone) => { stone.roles.Meals.season = 'Quarter'; }),
    'the Champion\'s own, with two tabs of rooms': changing('Health', (stone) => { stone.types.Health = 'rooms'; }, fort),
  };
  assert.equal(days.length, 14);
  for (const [what, changed] of Object.entries(refused)) {
    assert.deepEqual(readKeep(changed), { ok: false, reason: 'That file is not a Fort Knight keep.' }, what);
    assert.equal(readKeepText(JSON.stringify(changed)).ok, false, what);
  }
  // What a file says of a tab it does not carry, or of a tab that has no such part, is left behind.
  const padded = readKeep(changing('Meals', (stone) => {
    stone.types.Shopping = 'people';
    stone.roles.Shopping = { season: 'Season' };
    stone.roles.Meals.seasonStart = 'Season';
  }));
  assert.equal(padded.ok, true, padded.reason);
  assert.deepEqual(typesOfKeep(padded.keep), typesOfKeep(keep));
  // A keep that reads comes out as the text it went in as, so a page can tell it is still what its slab makes.
  assert.equal(JSON.stringify(readKeep(JSON.parse(JSON.stringify(keep))).keep), JSON.stringify(keep));
  assert.deepEqual(rolesOfKeep(padded.keep), rolesOfKeep(keep));
});

test('a keep an update left behind still says whose it is', async () => {
  const fort = await keepFor('RV');
  const left = readKeep({ meta: { ...fort.meta, version: fort.meta.version - 1 }, stones: 'whatever the version before held' });
  assert.deepEqual([left.ok, left.bumped, left.type, left.person, left.fort], [false, true, 'Champion', 'RV', 'FortKnight']);
  assert.equal(readKeep({ meta: { ...fort.meta, version: 1, fort: 7 } }).fort, null);
});

test('a table takes its columns from the keep\'s list, then from the rows it is given', async () => {
  const { cellOf, headersOfKeep, headersOfRows } = await import('../src/lib/keeps/read-keep.js');
  const rows = [{ Season: 'Winter', Emoji: '🌱' }, { Season: 'Summer', Emoji: null, Notes: 'late' }];
  assert.deepEqual(headersOfRows(rows), ['Season', 'Emoji', 'Notes']);
  assert.deepEqual(headersOfRows(rows, ['2026', 'Emoji', 'Season']), ['2026', 'Emoji', 'Season', 'Notes']);
  assert.deepEqual(headersOfRows([]), []);
  assert.equal(cellOf(rows[0], 'constructor'), null);
  assert.equal(cellOf(rows[0], 'Emoji'), '🌱');

  const champions = await keepFor('RV');
  const knights = await keepFor('JV');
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
  const keep = await keepFor('RV');
  const later = {
    ...keep,
    stones: [
      ...keep.stones.map((stone) => (stone.meta.stone === 'fun-knee' ? { ...stone, tabs: { ...stone.tabs, Tasks: [{ Description: 'smuggled' }], Later: 'anything' } } : stone)),
      { meta: { stone: 'a-ninth-stone' }, tabs: { Anything: 'at all' } },
    ],
  };
  const result = readKeep(later);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.keep.stones, keep.stones);
});

// ----- a keep and its profile -----

test('saving a keep saves the profile it is saved onto, under the name it already had', async () => {
  const keep = await keepFor('RV');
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
  const keep = await keepFor('RV');
  localStorage.refuses = (key) => key.includes('fort-knight-keep');
  assert.throws(() => saveKeepToActiveProfile(keep), /quota/);
  assert.deepEqual(profileIds(loadSettings()), []);
  assert.deepEqual(keepProfileIds(), []);
});

test('a refused profile write takes the keep back out, or puts back the one that was there', async () => {
  const first = await keepFor('RV');
  const second = await keepFor('JV');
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
  const keep = await keepFor('RV');
  const fromId = saveKeepToActiveProfile(keep);
  const newId = renameProfileWithKeep(fromId, 'Stone Keeper');
  assert.equal(newId, 'stone-keeper');
  assert.deepEqual(profileIds(loadSettings()), ['stone-keeper']);
  assert.equal(loadSettings().activeWeightsId, 'stone-keeper');
  assert.deepEqual(keepProfileIds(), ['stone-keeper']);
  assert.deepEqual(readStoredKeep('stone-keeper'), { status: 'keep', keep });
});

test('a rename the browser refuses at either write leaves the profile and its keep where they were', async () => {
  const keep = await keepFor('RV');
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
  const keep = await keepFor('RV');
  const stranded = JSON.stringify(await keepFor('JV'));
  const fromId = saveKeepToActiveProfile(keep);
  localStorage.items.set(keepKey('stone-keeper'), stranded);
  assert.throws(() => renameProfileWithKeep(fromId, 'Stone Keeper'), /A keep is already saved on this device under the name stone-keeper/);
  assert.equal(storedKeepText('stone-keeper'), stranded);
  assert.deepEqual(profileIds(loadSettings()), [fromId]);
  assert.deepEqual(readStoredKeep(fromId), { status: 'keep', keep });
});

test('no new profile can take the name a stranded keep is stored under', async () => {
  const fromId = saveKeepToActiveProfile(await keepFor('RV'));
  const stranded = JSON.stringify(await keepFor('JV'));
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
  const first = await keepFor('RV');
  const shownProfileId = saveKeepToActiveProfile(first);
  // Another tab makes a second profile and switches to it while this tab's question is still open.
  const settings = loadSettings();
  switchProfile(settings, 'another-profile');
  saveSettings(settings);
  const knightsKeep = await keepFor('JV');
  announced.length = 0;
  assert.throws(() => saveKeepToActiveProfile(knightsKeep, shownProfileId), ProfileChanged);
  assert.deepEqual(keepProfileIds(), [shownProfileId]);
  assert.deepEqual(readStoredKeep(shownProfileId), { status: 'keep', keep: first });
  assert.deepEqual(announced, []);
});

test('a slab saved with a keep is refused on a profile another tab switched to in between', async () => {
  const keptOn = saveKeepToActiveProfile(await keepFor('RV'));
  const settings = loadSettings();
  switchProfile(settings, 'another-profile');
  saveSettings(settings);
  assert.throws(() => saveSlabToActiveProfile('FortKnight.xlsx', new Uint8Array([1, 2, 3]), keptOn), ProfileChanged);
  assert.equal(storedSlabText('another-profile'), null);
  assert.equal(storedSlabText(keptOn), null);
});

test('a rename of a profile another tab has already removed is refused', async () => {
  saveKeepToActiveProfile(await keepFor('RV'));
  localStorage.items.set(keepKey('gone-already'), '{}');
  assert.throws(() => renameProfileWithKeep('gone-already', 'Stone Keeper'), /no profile called gone-already any more/);
  assert.deepEqual(keepProfileIds().includes('stone-keeper'), false);
});

test('a rename to a name already taken touches nothing', async () => {
  const fromId = saveKeepToActiveProfile(await keepFor('RV'));
  assert.throws(() => renameProfileWithKeep(fromId, fromId), /already a profile/);
  assert.deepEqual(keepProfileIds(), [fromId]);
});

test('deleting a profile deletes its keep, and a refused delete deletes neither', async () => {
  const profileId = saveKeepToActiveProfile(await keepFor('RV'));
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
  saveKeepToActiveProfile(await keepFor('RV'));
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

  const newer = JSON.stringify({ ...(await keepFor('RV')), meta: { format: 'fort-knight-keep', version: 11, type: 'Champion', person: null, fort: 'FortKnight' } });
  localStorage.items.set(keepKey('ahead'), newer);
  const kept = readStoredKeep('ahead');
  assert.equal(kept.status, 'kept');
  assert.match(kept.reason, /newer version of this site.*nothing was deleted/);
  assert.equal(storedKeepText('ahead'), newer);
});

test('a keep an update left behind earns Bump in the Road, once, and is still saved', async () => {
  const profileId = loadSettings().activeWeightsId;
  const older = await keepFor('RV');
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

// ----- a file an update left behind, on a profile that holds its slab -----

/** The active profile holding `tabs` as its slab and `keep` as a file one version old. Returns the
 *  profile's id and the file's stored text. */
function profileLeftBehind(keep, tabs = inventedTabs()) {
  const profileId = loadSettings().activeWeightsId;
  if (tabs !== null) localStorage.setItem(slabKey(profileId), slabText('FortKnight.xlsx', buildSlabFile(tabs)));
  const text = JSON.stringify({ ...keep, meta: { ...keep.meta, version: keep.meta.version - 1 } });
  localStorage.setItem(keepKey(profileId), text);
  return { profileId, text };
}

test('a Champion\'s file an update left behind is made again from the profile\'s slab, and the page says so once', async () => {
  const fort = await keepFor('RV');
  const { profileId, text } = profileLeftBehind(fort);
  assert.equal(readActiveKeep().status, 'kept');
  const stored = await readActiveKeepRemade();
  assert.equal(stored.status, 'keep');
  assert.deepEqual(stored.keep, readKeep(JSON.parse(JSON.stringify(fort))).keep);
  assert.match(stored.remadeNote, /^This site was updated since the fort on this profile was made, so the fort was made again/);
  assert.notEqual(storedKeepText(profileId), text);
  assert.deepEqual(announced.map((event) => event.type), ['beinsiculous:fort-knight-keep-changed']);
  const again = await readActiveKeepRemade();
  assert.deepEqual([again.status, again.remadeNote], ['keep', null]);
  assert.equal(announced.length, 1);
});

test('a fort of another name than the profile\'s slab is never made again from it, though both Champions share a code', async () => {
  const fort = await keepFor('RV');
  const { profileId, text } = profileLeftBehind({ ...fort, meta: { ...fort.meta, fort: 'Home Fort' } });
  const stored = await readActiveKeepRemade();
  assert.deepEqual([stored.status, stored.remadeNote], ['kept', null]);
  assert.equal(storedKeepText(profileId), text);
  assert.deepEqual(announced, []);
});

test('a Champion who has changed their code in the slab still has their fort made again', async () => {
  const fort = await keepFor('RV');
  const tabs = inventedTabs();
  for (const tab of ['Friends&Family', 'Events', 'Tasks']) {
    for (const row of rowsOf(tabs, tab).slice(1)) row.forEach((cell, index) => { if (typeof cell === 'string') row[index] = cell.replace(/\bRV\b/g, 'RW'); });
  }
  profileLeftBehind(fort, tabs);
  const stored = await readActiveKeepRemade();
  assert.equal(stored.status, 'keep', stored.reason);
  assert.equal(stored.keep.meta.person, 'RW');
});

test('a file an update left behind stays as it is when it is a Knight\'s, when no slab is saved, and when the slab no longer reads', async () => {
  const knights = profileLeftBehind(await keepFor('JV'));
  const knight = await readActiveKeepRemade();
  assert.deepEqual([knight.status, knight.remadeNote, knight.bumped], ['kept', null, true]);
  assert.match(knight.reason, /^That keep was made before this site was last updated; ask your fort’s Champion for a new one\. It is still saved here; nothing was deleted\.$/);
  assert.equal(storedKeepText(knights.profileId), knights.text);

  localStorage.removeItem(slabKey(knights.profileId));
  const withoutASlab = profileLeftBehind(await keepFor('RV'), null);
  const unmade = await readActiveKeepRemade();
  assert.deepEqual([unmade.status, unmade.remadeNote], ['kept', null]);
  assert.match(unmade.reason, /upload your slab to make a new one\. It is still saved here; nothing was deleted\.$/);
  assert.equal(storedKeepText(withoutASlab.profileId), withoutASlab.text);

  // A slab that read when it was saved and has no days by today's rules.
  const noDays = inventedTabs();
  rowsOf(noDays, 'Operations').length = 1;
  const unreadable = profileLeftBehind(await keepFor('RV'), noDays);
  const left = await readActiveKeepRemade();
  assert.deepEqual([left.status, left.remadeNote], ['kept', null]);
  assert.match(left.reason, /nothing was deleted\. The slab saved on this profile no longer reads, so the fort was not made again from it\. The `Operations` tab has no row for day 1/);
  assert.equal(storedKeepText(unreadable.profileId), unreadable.text);
  assert.deepEqual(announced, []);
});

test('a browser that will not store the fort made again leaves the file, and says why', async () => {
  const { profileId, text } = profileLeftBehind(await keepFor('RV'));
  // Only the new file is refused: what was there goes back.
  let refusals = 0;
  localStorage.refuses = (key) => key === keepKey(profileId) && (refusals += 1) === 1;
  const stored = await readActiveKeepRemade();
  assert.deepEqual([stored.status, stored.remadeNote], ['kept', null]);
  assert.match(stored.reason, /This browser would not store that/);
  assert.equal(storedKeepText(profileId), text);
});

test('a keep that reads earns nothing for being read', async () => {
  localStorage.setItem(keepKey(loadSettings().activeWeightsId), JSON.stringify(await keepFor('RV')));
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
  const champions = await keepFor('RV', tabs);
  const knights = await keepFor('JV', tabs);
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
    const keep = JSON.parse(JSON.stringify(await keepFor('RV', inventedTabsWithStars())));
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
