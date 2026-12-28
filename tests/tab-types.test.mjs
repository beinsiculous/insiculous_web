// A tab's type from its columns: the one rule the slab reader, the stones and the keeps all go by.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SlabRefusal } from '../src/lib/slab/refusal.js';
import { FIXED_TYPE_OF_TAB, REQUIRED_TYPES, TAB_TYPES, isSeasonStartHeader, rhythmIn, rhythmNameOf, typeClaimedBy, typeOfEmptyTab, typeOfTab } from '../src/lib/slab/tab-types.js';

const cellOf = (header) => `<${header}>`;
const typed = (tab, headers) => typeOfTab(tab, headers, cellOf);
const refusal = (tab, headers) => {
  try {
    typed(tab, headers);
  } catch (error) {
    assert.ok(error instanceof SlabRefusal, String(error));
    return error.message;
  }
  return assert.fail(`${tab} with ${headers.join(', ')} should have been refused`);
};

test('each trigger makes a tab its type, on any tab but the two fixed ones', () => {
  const cases = [
    [['Code', 'Keep', 'Responsibility', 'Shirt'], 'people', 'Code'],
    [['Day Key', 'Weekday'], 'days', 'Weekday'],
    [['Block', 'Timeframe', 'Emoji'], 'blocks', 'Block'],
    [['Area', 'Room'], 'rooms', 'Room'],
    [['Conditions', 'Reminder'], 'plain', null],
    [[], 'plain', null],
  ];
  for (const tab of ['Health', 'Operations', 'Shopping']) {
    for (const [headers, type, claim] of cases) assert.deepEqual(typed(tab, headers), { type, roles: {}, claim }, `${tab}: ${headers.join(', ')}`);
  }
  assert.deepEqual(typed('Health', ['Season', 'Veg - Hero']), { type: 'kept-by-season', roles: { season: 'Season' }, claim: 'Season' });
  assert.deepEqual(typed('Meals', ['Season', 'Season Start On The Sunday...', 'Emoji']), { type: 'season-starts', roles: { seasonStart: 'Season Start On The Sunday...', season: 'Season' }, claim: 'Season Start On The Sunday...' });
});

test('Events and Tasks are their types by name, and a trigger column on them claims nothing', () => {
  assert.deepEqual(FIXED_TYPE_OF_TAB, { Events: 'events', Tasks: 'tasks' });
  assert.deepEqual(typed('Events', ['Day Key', 'Category', 'Code', 'Weekday', 'Room', 'Block', 'Season', 'Season Start', 'code']), { type: 'events', roles: {}, claim: null });
  assert.deepEqual(typed('Tasks', ['Day Key', 'Category', 'Subject', 'Description']), { type: 'tasks', roles: {}, claim: null });
  assert.equal(refusal('Tasks', ['Day Key', 'Category', 'Description']), 'The `Tasks` tab has no `Subject` column. It needs columns headed `Day Key`, `Category`, `Subject` and `Description`, in any order; every other column is yours.');
  assert.deepEqual([typeOfEmptyTab('Events'), typeOfEmptyTab('Tasks'), typeOfEmptyTab('Work')], ['events', 'tasks', 'plain']);
});

test('a Season column makes a tab kept by season only when no other type claims the tab', () => {
  assert.equal(typed('Health', ['Season']).type, 'kept-by-season');
  assert.equal(typed('Health', ['Code', 'Keep', 'Responsibility', 'Season']).type, 'people');
  assert.equal(typed('Health', ['Room', 'Season']).type, 'rooms');
  // Only the header that is exactly Season: one that starts with the word is the fort's own.
  assert.equal(typed('Health', ['Season Notes', 'Seasonal Advice', "Season's Best"]).type, 'plain');
  // On the season-start tab the two columns are one claim.
  assert.equal(typed('Health', ['Season Start', 'Season']).type, 'season-starts');
});

test('the season-start column is the header that starts with the words Season Start', () => {
  for (const header of ['Season Start', 'Season Start On The Sunday...', 'season start', '  Season   Start  rule ', 'SEASON START (first Sunday)']) assert.equal(isSeasonStartHeader(header), true, header);
  for (const header of ['Season', 'Season Starter', 'Season Starts', 'SeasonStart', 'The Season Start', 'Start']) assert.equal(isSeasonStartHeader(header), false, header);
});

test('a type is refused without the columns it needs, saying which column made the tab that type', () => {
  assert.equal(refusal('Operations', ['Code', 'Keep']), 'The `Operations` tab has a `Code` column, which makes it the people tab, and no `Responsibility` column. It needs columns headed `Code`, `Keep` and `Responsibility`, in any order; every other column is yours.');
  assert.equal(refusal('Health', ['Weekday']), 'The `Health` tab has a `Weekday` column, which makes it the days tab, and no `Day Key` column. It needs columns headed `Weekday` and `Day Key`, in any order; every other column is yours.');
  assert.equal(refusal('Meals', ['Season Start']), 'The `Meals` tab has a `Season Start` column, which makes it the season-start tab, and no `Season` column. It needs a column headed `Season` and one whose header starts with `Season Start`; every other column is yours.');
});

test('two claims on one tab are refused, and so are two season-start columns', () => {
  assert.equal(refusal('Health', ['Room', 'Block', 'Timeframe']), 'The `Health` tab has a `Block` column, which makes it the blocks tab, and a `Room` column, which makes it the rooms tab. A tab holds one or the other: move one to another tab.');
  assert.equal(refusal('Health', ['Season', 'Season Start', 'Season Start Notes']), 'The `Health` tab has two columns that say when a season starts, in cells <Season Start> and <Season Start Notes>; keep one.');
});

test('a header the type reads is refused in another letter case or spacing, and one the type does not read is the fort’s own', () => {
  assert.equal(refusal('Health', ['code', 'Keep', 'Responsibility']), 'Cell <code> of the `Health` tab must say `Code` exactly: the site reads that column by its header.');
  assert.equal(refusal('Health', ['Code', 'keep', 'Responsibility']), 'Cell <keep> of the `Health` tab must say `Keep` exactly: the site reads that column by its header.');
  assert.equal(refusal('Health', ['Day Key', 'Weekday', 'Day type']), 'Cell <Day type> of the `Health` tab must say `Day Type` exactly: the site reads that column by its header.');
  assert.equal(refusal('Health', ['season']), 'Cell <season> of the `Health` tab must say `Season` exactly: the site reads that column by its header.');
  // `keep` and `emoji` mean nothing to a rooms tab, and `season` nothing to a people tab.
  assert.equal(typed('Health', ['Room', 'keep', 'emoji']).type, 'rooms');
  assert.equal(typed('Health', ['Code', 'Keep', 'Responsibility', 'season']).type, 'people');
});

test('the table holds together: every type that must be there is on one tab, and no mark is barred from a column a type does not have', () => {
  for (const type of REQUIRED_TYPES) assert.equal(TAB_TYPES[type].isOnOneTab, true, type);
  for (const [type, { required, readWhenPresent, cannotBeMarked, trigger }] of Object.entries(TAB_TYPES)) {
    for (const header of cannotBeMarked) assert.ok([...required, ...readWhenPresent].includes(header), `${type}: ${header}`);
    if (trigger !== null) assert.ok(required.includes(trigger), type);
  }
});

test('two claims are said before a spelling is, so no fort is told to respell a column into a clash', () => {
  assert.equal(refusal('Health', ['Code', 'Keep', 'Responsibility', 'room']), 'The `Health` tab has a `Code` column, which makes it the people tab, and a `room` column, which makes it the rooms tab. A tab holds one or the other: move one to another tab.');
  assert.equal(refusal('Health', ['Season', 'room']), 'Cell <room> of the `Health` tab must say `Room` exactly: the site reads that column by its header.');
});

test('the type a tab’s columns point at is told without asking whether the tab would read', () => {
  assert.equal(typeClaimedBy('Tasks', ['Day Key', 'Category', 'Description']), 'tasks');
  assert.equal(typeClaimedBy('Health', ['code', 'Keep']), 'people');
  assert.equal(typeClaimedBy('Health', ['Weekday', 'day type']), 'days');
  assert.equal(typeClaimedBy('Health', ['season']), 'kept-by-season');
  assert.equal(typeClaimedBy('Health', ['Notes']), 'plain');
});

test('without a way to name a cell, a refusal names the header and is still a refusal', () => {
  assert.throws(() => typeOfTab('Health', ['code', 'Keep', 'Responsibility']), (error) => error instanceof SlabRefusal && error.message === 'Cell headed `code` of the `Health` tab must say `Code` exactly: the site reads that column by its header.');
});

test('a page finds a rhythm column without ever refusing one', () => {
  assert.deepEqual(rhythmIn(['Day Key', 'Weekday', '/MEAL/TASK/']), { header: '/MEAL/TASK/', names: ['MEAL', 'TASK'] });
  assert.deepEqual(rhythmIn(['/ Meal  Prep / Task /']), { header: '/ Meal  Prep / Task /', names: ['Meal Prep', 'Task'] });
  for (const headers of [['Day Key', 'Weekday'], ['MEAL/TASK'], ['/MEAL/'], ['/MEAL/TASK'], ['/A/B/C/'], ['/A/a/'], ['/A/B/', '/C/D/']]) assert.equal(rhythmIn(headers), null, headers.join(', '));
  const rhythm = rhythmIn(['/Meal Prep/Task/']);
  assert.deepEqual(['meal  prep', ' TASK ', 'MealPrep', null, 7].map((cell) => rhythmNameOf(rhythm, cell)), ['Meal Prep', 'Task', null, null, null]);
});

test('a rhythm column claims nothing: only the days tab is held to its shape', () => {
  assert.deepEqual(typed('Health', ['Day Key', 'Weekday', '/MEAL/TASK/']), { type: 'days', roles: {}, claim: 'Weekday' });
  assert.deepEqual(typed('Health', ['Reminder', '/MEAL/']), { type: 'plain', roles: {}, claim: null });
  assert.match(refusal('Health', ['Day Key', 'Weekday', '/MEAL/']), /^Cell <\/MEAL\/> of the `Health` tab says `\/MEAL\/`;/);
});
