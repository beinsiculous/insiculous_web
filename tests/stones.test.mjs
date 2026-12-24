// The chisel: ten tabs in, eight stones out, every row in exactly one of them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chisel } from '../src/lib/slab/chisel.js';
import { SLAB_TABS, STONES } from '../src/lib/slab/contract.js';
import { readSlab } from '../src/lib/slab/read-slab.js';
import { buildSlabFile, inventedTabs, rowsOf } from './slab_fixture.mjs';

async function stonesOf(tabs) {
  const slab = await readSlab(buildSlabFile(tabs));
  assert.equal(slab.ok, true, slab.reason);
  return { slab, stones: chisel(slab.tabs) };
}

test('every tab is cut into exactly one stone, and every row with it', async () => {
  const { slab, stones } = await stonesOf(inventedTabs());
  assert.deepEqual(stones.map((stone) => stone.meta.stone), STONES.map((stone) => stone.key));
  const cutTabs = stones.flatMap((stone) => Object.keys(stone.tabs));
  assert.deepEqual([...cutTabs].sort(), SLAB_TABS.map((contract) => contract.tab).sort());
  for (const stone of stones) {
    for (const [tab, rows] of Object.entries(stone.tabs)) {
      const headers = SLAB_TABS.find((contract) => contract.tab === tab).headers;
      assert.equal(rows.length, slab.tabs[tab].length, tab);
      rows.forEach((row, index) => {
        assert.deepEqual(Object.keys(row), headers, `${tab} row ${index + 1} is keyed by its headers alone`);
        for (const header of headers) assert.equal(row[header], slab.tabs[tab][index][header]);
      });
    }
  }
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
});

test('any other empty tab is cut as an empty tab', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Health').length = 0;
  const { stones } = await stonesOf(tabs);
  assert.deepEqual(stones.find((stone) => stone.meta.stone === 'fun-knee').tabs, { Health: [] });
});
