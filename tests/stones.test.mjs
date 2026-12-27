// The chisel: ten tabs in, eight stones out, every row in exactly one of them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chisel } from '../src/lib/slab/chisel.js';
import { SLAB_TABS, STONES } from '../src/lib/slab/contract.js';
import { readSlab } from '../src/lib/slab/read-slab.js';
import { buildSlabFile, INVENTED_HEADERS, INVENTED_STARRED_CELL, INVENTED_STARRED_HEADERS, inventedTabs, inventedTabsWithStars, rowsOf } from './slab_fixture.mjs';

async function stonesOf(tabs) {
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  return { slab, stones: chisel(slab) };
}

test('every tab is cut into exactly one stone, and every row with it', async () => {
  const { slab, stones } = await stonesOf(inventedTabs());
  assert.deepEqual(stones.map((stone) => stone.meta.stone), STONES.map((stone) => stone.key));
  const cutTabs = stones.flatMap((stone) => Object.keys(stone.tabs));
  assert.deepEqual([...cutTabs].sort(), SLAB_TABS.map((contract) => contract.tab).sort());
  for (const stone of stones) {
    for (const [tab, rows] of Object.entries(stone.tabs)) {
      const headers = INVENTED_HEADERS[tab];
      assert.equal(rows.length, slab.tabs[tab].length, tab);
      rows.forEach((row, index) => {
        assert.deepEqual(Object.keys(row), headers, `${tab} row ${index + 1} is keyed by its headers alone`);
        for (const header of headers) assert.equal(row[header], slab.tabs[tab][index][header]);
      });
    }
  }
});

test('a stone lists each of its tabs\' headers in the slab\'s order, an empty tab\'s too', async () => {
  const tabs = inventedTabs();
  for (const [index, row] of rowsOf(tabs, 'Shopping').entries()) row.push(index === 0 ? '2027' : 'a', index === 0 ? '2026' : 'b');
  rowsOf(tabs, 'Health').length = 1;
  rowsOf(tabs, 'Cleaning').length = 0;
  const { stones } = await stonesOf(tabs);
  const headersOf = (key) => stones.find((stone) => stone.meta.stone === key).headers;
  assert.deepEqual(headersOf('fort-knight'), { Shopping: ['Points', 'Requirements', '2027', '2026'], Events: INVENTED_HEADERS.Events, Tasks: INVENTED_HEADERS.Tasks });
  assert.deepEqual(headersOf('fun-knee'), { Health: INVENTED_HEADERS.Health });
  assert.deepEqual(headersOf('fresh-keep'), { Cleaning: [] });
});

test('the Fort Knight stone takes Shopping, Events and Tasks, and a task stays a task', async () => {
  const { stones } = await stonesOf(inventedTabs());
  const fortKnight = stones.find((stone) => stone.meta.stone === 'fort-knight');
  assert.deepEqual(fortKnight.meta.categories, ['Shopping', 'Events', 'Tasks']);
  assert.equal(fortKnight.tabs.Tasks.filter((task) => task.Category === 'Cleaning').length, 1);
  const freshKeep = stones.find((stone) => stone.meta.stone === 'fresh-keep');
  assert.deepEqual(Object.keys(freshKeep.tabs), ['Cleaning']);
});

test('the Fix Knit stone carries the weekday the fort starts its fortnight on', async () => {
  const tabs = inventedTabs();
  const weekdays = ['Thursday', 'Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'];
  rowsOf(tabs, 'Operations').slice(1).forEach((row, index) => { row[1] = weekdays[index % 7]; });
  // Day 1 is found by its key, not by being the first row.
  rowsOf(tabs, 'Operations').push(rowsOf(tabs, 'Operations').splice(1, 1)[0]);
  const { stones } = await stonesOf(tabs);
  assert.deepEqual(stones.find((stone) => stone.meta.stone === 'fix-knit').fortnight, { startWeekday: 'Thursday', operationsAreDefault: false });
  assert.equal(stones.filter((stone) => stone.fortnight).length, 1);
});

test('an empty Operations tab becomes fourteen unmarked days from Sunday, and says it is a default', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Operations').length = 1;
  const { stones } = await stonesOf(tabs);
  const fixKnit = stones.find((stone) => stone.meta.stone === 'fix-knit');
  assert.deepEqual(fixKnit.fortnight, { startWeekday: 'Sunday', operationsAreDefault: true });
  assert.equal(fixKnit.tabs.Operations.length, 14);
  assert.deepEqual(fixKnit.tabs.Operations[8], { 'Day Key': 9, Weekday: 'Monday', 'MEAL/TASK': null, 'Day Type': null, '7:30 AM Inspection': null });
  assert.deepEqual(fixKnit.headers.Operations, INVENTED_HEADERS.Operations);

  // With no header row either, the default days carry the required columns.
  rowsOf(tabs, 'Operations').length = 0;
  const bare = (await stonesOf(tabs)).stones.find((stone) => stone.meta.stone === 'fix-knit');
  assert.deepEqual(bare.headers.Operations, ['Day Key', 'Weekday']);
  assert.deepEqual(Object.keys(bare.tabs.Operations[0]), bare.headers.Operations);
});

test('any other empty tab is cut as an empty tab', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Health').length = 0;
  const { stones } = await stonesOf(tabs);
  assert.deepEqual(stones.find((stone) => stone.meta.stone === 'fun-knee').tabs, { Health: [] });
});

test('a stone lists the columns its fort starred, and keeps every cell as written', async () => {
  const { stones } = await stonesOf(inventedTabsWithStars());
  const folkKnowledge = stones.find((stone) => stone.meta.stone === 'folk-knowledge');
  assert.deepEqual(folkKnowledge.starred, { 'Friends&Family': [...INVENTED_STARRED_HEADERS] });
  const row = folkKnowledge.tabs['Friends&Family'].find((entry) => entry.Code === INVENTED_STARRED_CELL.person);
  assert.equal(row[INVENTED_STARRED_CELL.header], INVENTED_STARRED_CELL.written);
  assert.equal(Object.keys(row).some((header) => header.includes('!')), false);
  for (const stone of stones) if (stone !== folkKnowledge) assert.equal(Object.hasOwn(stone, 'starred'), false, stone.meta.stone);
});

test('a slab with no star cuts stones with no starred list', async () => {
  const { stones } = await stonesOf(inventedTabs());
  assert.equal(stones.some((stone) => Object.hasOwn(stone, 'starred')), false);
});

test('a stone lists, beside each tab\'s rows, where each is in the slab, its formula cells and whether it can be removed', async () => {
  const tabs = inventedTabs();
  const shopping = rowsOf(tabs, 'Shopping');
  shopping[0].push('Total');
  shopping[2].push({ formula: 'A3*2', text: '4' });
  shopping.splice(2, 0, []);
  const { stones } = await stonesOf(tabs);
  const fortKnight = stones.find((stone) => stone.meta.stone === 'fort-knight');
  assert.deepEqual(fortKnight.rowNumbers, { Shopping: [2, 4, 5], Events: [2, 3, 4], Tasks: [2, 3, 4, 5, 6, 7, 8] });
  assert.deepEqual(fortKnight.formulas.Shopping, [[], ['Total'], []]);
  assert.deepEqual(fortKnight.fixed.Shopping, [false, true, false]);
  for (const stone of stones) {
    for (const [tab, rows] of Object.entries(stone.tabs)) {
      for (const list of ['rowNumbers', 'formulas', 'fixed']) assert.equal(stone[list][tab].length, rows.length, `${tab} ${list}`);
      for (const row of rows) assert.deepEqual(Object.getOwnPropertySymbols(row), [], 'a row is its headers and nothing else');
    }
  }
});

test('the default days of an empty Operations tab are in no row of the slab', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Operations').length = 1;
  const { stones } = await stonesOf(tabs);
  const fixKnit = stones.find((stone) => stone.meta.stone === 'fix-knit');
  assert.deepEqual(fixKnit.rowNumbers.Operations, Array(14).fill(null));
  assert.deepEqual(fixKnit.formulas.Operations, Array(14).fill([]));
  assert.deepEqual(fixKnit.fixed.Operations, Array(14).fill(false));
});
