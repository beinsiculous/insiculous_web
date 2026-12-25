// The slab reader: one accepted slab, one test for each thing a real export does that a naive reader
// gets wrong, and one for each refusal. The slab is an invented household's, built in memory
// (tests/slab_fixture.mjs says why none is committed).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSlab } from '../src/lib/slab/read-slab.js';
import { decodeEntities } from '../src/lib/slab/xml.js';
import { SLAB_TABS } from '../src/lib/slab/contract.js';
import { buildSlabFile, inventedTabs, rowsOf, INVENTED_STARRED_HEADERS, inventedTabsWithStars } from './slab_fixture.mjs';

async function read(tabs, options) {
  return readSlab(buildSlabFile(tabs, options));
}

/** The refusal for the invented slab after `change` has altered it. */
async function refusalAfter(change, options) {
  const tabs = inventedTabs();
  change(tabs);
  const result = await read(tabs, options);
  assert.equal(result.ok, false, 'the slab should have been refused');
  return result.reason;
}

test('the invented slab is accepted, tab by tab and keyed by the contract headers', async () => {
  const result = await read(inventedTabs());
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(Object.keys(result.tabs), SLAB_TABS.map((contract) => contract.tab));
  assert.equal(result.tabs.Tasks.length, 7);
  assert.deepEqual(result.tabs.Work[0], { rowNumber: 2, Block: 'Early', Timeframe: '6:00 AM - 12:00 PM' });
  assert.deepEqual(Object.keys(result.tabs.Meals[0]), ['rowNumber', ...SLAB_TABS.find((contract) => contract.tab === 'Meals').headers]);
});

test('a blank cell does not slide the cells after it into the wrong column', async () => {
  const result = await read(inventedTabs());
  const juniper = result.tabs['Friends&Family'][1];
  assert.equal(juniper.Pants, null);
  assert.equal(juniper.Shoe, 7);
  assert.equal(juniper['Physical Coloring'], 'Cool summer');
  assert.equal(juniper.Notes, null);
});

test('times arrive as HH:MM, dates as ISO dates, and day keys as whole numbers', async () => {
  const result = await read(inventedTabs());
  const storyHour = result.tabs.Events[0];
  assert.equal(storyHour['Day Key'], 3);
  assert.equal(storyHour['Estimated Start'], '10:00');
  assert.equal(storyHour['Travel/Prep Complete'], '09:30');
  assert.equal(result.tabs['Friends&Family'][0]['Date Verified'], '2026-11-02');
});

test('a workbook on the 1904 date system reads the same dates', async () => {
  const result = await read(inventedTabs(), { date1904: true });
  assert.equal(result.tabs['Friends&Family'][0]['Date Verified'], '2026-11-02');
});

for (const [name, options] of [
  ['stored, not deflated', { compression: 'stored' }],
  ['written as a stream, with sizes after the data', { streamed: true }],
  ['a local header longer than the central directory says', { localExtraBytes: 4 }],
  ['inline strings', { strings: 'inline' }],
  ['sheet files that do not follow tab order', { reversedSheetFiles: true }],
  ['sheet paths given from the archive root', { absoluteTargets: true }],
  ['part paths that step through "./"', { dotTargets: true }],
  ['its strings and styles parts named in another letter case', { sharedStringsFile: 'SharedStrings.xml', stylesFile: 'Styles.xml' }],
  ['a conditional time format, which has a bare > in an attribute', { timeFormatCode: '[>0]h:mm' }],
  ['an elapsed time format', { timeFormatCode: '[h]:mm' }],
  ['blank cells written as elements that hold nothing', { emptyElementBlanks: true }],
  ['an archive comment that contains the end-record signature', { archiveComment: Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.from(' exported for the fort')]) }],
  ['prefixed tags', { tagPrefix: 'x' }],
  ['prefixed tags with inline strings', { tagPrefix: 'x', strings: 'inline' }],
  ['rows that carry formatting and no value', { formattedBlankRows: 40 }],
]) {
  test(`a file with ${name} reads the same as a plain one`, async () => {
    const plain = await read(inventedTabs());
    const result = await read(inventedTabs(), options);
    assert.equal(result.ok, true, result.reason);
    assert.deepEqual(result.tabs, plain.tabs);
  });
}

test('a string split into runs is joined, and its phonetic guide left out', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Health')[1][1] = { runs: ['Water bottles ', 'before leaving'], phonetic: 'mizu' };
  const result = await read(tabs);
  assert.equal(result.tabs.Health[0].Reminder, 'Water bottles before leaving');
});

test('a formula cell reads as its cached text, and an ampersand as itself', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks')[1][3] = { formula: 'CONCAT("Shake"," & sweep")', text: 'Shake & sweep' };
  const result = await read(tabs);
  assert.equal(result.tabs.Tasks[0].Task, 'Shake & sweep');
});

test('a number format with an escaped quote in it is still a number', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Friends&Family')[1][11] = { number: 32, formatCode: '0\\" "inches"' };
  const result = await read(tabs);
  assert.equal(result.tabs['Friends&Family'][0].Waist, 32);
});

test('a date and time a few seconds before midnight rounds into the next day, date included', async () => {
  const tabs = inventedTabs();
  const secondOfNovember = (Date.UTC(2026, 10, 2) - Date.UTC(1899, 11, 30)) / 86_400_000;
  rowsOf(tabs, 'Health')[1][1] = { number: secondOfNovember + (23 * 3600 + 59 * 60 + 45) / 86_400, formatCode: 'yyyy-mm-dd h:mm' };
  rowsOf(tabs, 'Health')[2][1] = { number: 1e300, formatCode: 'yyyy-mm-dd' };
  const result = await read(tabs);
  assert.equal(result.tabs.Health[0].Reminder, '2026-11-03T00:00');
  assert.equal(result.tabs.Health[1].Reminder, 1e300, 'a number no date can be made of stays a number');
});

test('a character reference past the end of Unicode is left as written', () => {
  assert.equal(decodeEntities('a &#x110000; b &#99999999; c &#65; &amp;'), 'a &#x110000; b &#99999999; c A &');
});

test('a tab with a bare > in its name is named in the refusal', async () => {
  const tabs = inventedTabs();
  tabs.push({ tab: 'Notes -> Later', rows: [['scratch']] });
  const result = await read(tabs);
  assert.equal(result.reason, 'The slab has a tab named `Notes -> Later`; a Fort Knight slab has its ten category tabs and no other.');
});

test('a header with spaces at either end is the header, and text cells are trimmed', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Work')[0][1] = 'Timeframe ';
  rowsOf(tabs, 'Work')[1][0] = '  Early ';
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.tabs.Work[0], { rowNumber: 2, Block: 'Early', Timeframe: '6:00 AM - 12:00 PM' });
});

test('names are matched whatever their letter case or spacing, and written back one way', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks')[3][1] = 'juniper  vale';
  rowsOf(tabs, 'Tasks')[1][1] = 'friends&family';
  rowsOf(tabs, 'Friends&Family')[2][3] = 'knight';
  rowsOf(tabs, 'Operations')[1][1] = 'sunday';
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.tabs['Friends&Family'][1].Keep, 'Knight');
  assert.equal(result.tabs.Operations[0].Weekday, 'Sunday');
});

test('an empty tab is accepted as empty, with or without its header row', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Health').length = 1;
  rowsOf(tabs, 'Shopping').length = 0;
  rowsOf(tabs, 'Operations').length = 0;
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual([result.tabs.Health, result.tabs.Shopping, result.tabs.Operations], [[], [], []]);
});

test('a fortnight may start on any weekday', async () => {
  const tabs = inventedTabs();
  const weekdays = ['Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday'];
  rowsOf(tabs, 'Operations').slice(1).forEach((row, index) => { row[1] = weekdays[index % 7]; });
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.tabs.Operations[0].Weekday, 'Wednesday');
});

test('a file that is not a spreadsheet is refused in one sentence', async () => {
  const notASpreadsheet = 'That file is not a readable .xlsx spreadsheet.';
  assert.deepEqual(await readSlab(new TextEncoder().encode('%PDF-1.7 not a zip at all, but long enough')), { ok: false, reason: notASpreadsheet });
  assert.deepEqual(await readSlab(new Uint8Array(4)), { ok: false, reason: notASpreadsheet });
  const truncated = buildSlabFile(inventedTabs()).slice(0, 900);
  assert.deepEqual(await readSlab(truncated), { ok: false, reason: notASpreadsheet });
});

const REFUSALS = [
  ['a missing tab', (tabs) => tabs.splice(2, 1), 'The slab has no `Health` tab; a Fort Knight slab has ten tabs, one for each category.'],
  ['an extra tab', (tabs) => tabs.push({ tab: 'FortKnight', rows: [['Category']] }), 'The slab has a tab named `FortKnight`; a Fort Knight slab has its ten category tabs and no other.'],
  ['a header that differs', (tabs) => { rowsOf(tabs, 'Cleaning')[0][1] = 'Feng Shui'; }, 'Cell B1 of the `Cleaning` tab must be the header `Bagua`, and it says `Feng Shui`.'],
  ['a missing header', (tabs) => { rowsOf(tabs, 'Tasks')[0][3] = null; }, 'Cell D1 of the `Tasks` tab must be the header `Task`, and it is blank.'],
  ['a cell outside the columns', (tabs) => { rowsOf(tabs, 'Health')[2][2] = 'a stray note'; }, 'Cell C3 of the `Health` tab is outside its 2 columns; move or clear it.'],
  ['a lone cell that is not in A1', (tabs) => { rowsOf(tabs, 'Work').splice(0, Infinity, [null, 'Timeframe']); }, 'Cell A1 of the `Work` tab must be the header `Block`, and it is blank.'],
  ['a lone stray number', (tabs) => { rowsOf(tabs, 'Shopping').splice(0, Infinity, [42]); }, 'Cell A1 of the `Shopping` tab must be the header `Points`, and it says `42`.'],
  ['a tab that points at a category slab', (tabs) => { rowsOf(tabs, 'Meals').splice(0, Infinity, ['MealsSlab.xlsx']); }, 'The `Meals` tab points at a category slab (MealsSlab.xlsx), and category slabs are not accepted yet; put that category\'s rows on the tab itself.'],
  ['a formula error', (tabs) => { rowsOf(tabs, 'Shopping')[1][0] = { error: '#REF!' }; }, 'Cell A2 of the `Shopping` tab holds a formula error (#REF!); correct the cell and upload again.'],
  ['a day key out of range', (tabs) => { rowsOf(tabs, 'Tasks')[2][0] = 15; }, 'Cell A3 of the `Tasks` tab must be a day key, a whole number from 1 to 14, and it says `15`.'],
  ['an old-style day key', (tabs) => { rowsOf(tabs, 'Events')[1][0] = 'sun-a'; }, 'Cell A2 of the `Events` tab must be a day key, a whole number from 1 to 14, and it says `sun-a`.'],
  ['a blank day key', (tabs) => { rowsOf(tabs, 'Tasks')[4][0] = null; }, 'Cell A5 of the `Tasks` tab must be a day key, a whole number from 1 to 14, and it is blank.'],
  ['a day missing from Operations', (tabs) => { rowsOf(tabs, 'Operations').splice(9, 1); }, 'The `Operations` tab has no row for day 9; it needs days 1 to 14, once each.'],
  ['a day twice in Operations', (tabs) => { rowsOf(tabs, 'Operations')[9][0] = 8; }, 'The `Operations` tab has day 8 twice, in rows 9 and 10.'],
  ['a weekday not written in full', (tabs) => { rowsOf(tabs, 'Operations')[3][1] = 'Tue'; }, 'Cell B4 of the `Operations` tab must be a weekday written in full, such as Sunday, and it says `Tue`.'],
  ['weekdays that do not run on', (tabs) => { rowsOf(tabs, 'Operations')[3][1] = 'Friday'; }, 'Cell B4 of the `Operations` tab says Friday for day 3; counting on from day 1, a Sunday, it must be Tuesday.'],
  ['a blank Recipient', (tabs) => { rowsOf(tabs, 'Friends&Family')[6][0] = null; }, 'Cell A7 of the `Friends&Family` tab is blank; every row needs a `Recipient`.'],
  ['a Recipient twice', (tabs) => { rowsOf(tabs, 'Friends&Family')[6][0] = 'ASH VALE'; }, 'The `Friends&Family` tab names `ASH VALE` twice, in rows 4 and 7; each `Recipient` must be different.'],
  ['a Keep cell that is not a keep type', (tabs) => { rowsOf(tabs, 'Friends&Family')[1][3] = 'Commander'; }, 'Cell D2 of the `Friends&Family` tab says `Commander`; a `Keep` cell must be Champion, Knight, Royal or Guest, or blank.'],
  ['no Champion', (tabs) => { rowsOf(tabs, 'Friends&Family')[1][3] = 'Knight'; }, 'The `Friends&Family` tab names no Champion; exactly one row\'s `Keep` cell must say Champion.'],
  ['two Champions', (tabs) => { rowsOf(tabs, 'Friends&Family')[2][3] = 'Champion'; }, 'The `Friends&Family` tab names 2 Champions, in rows 2 and 3; exactly one row\'s `Keep` cell must say Champion.'],
  ['a Category that is neither a category nor a person', (tabs) => { rowsOf(tabs, 'Tasks')[1][1] = 'Gardening'; }, 'Cell B2 of the `Tasks` tab must name one of the ten categories or a `Recipient` from the `Friends&Family` tab, and it says `Gardening`.'],
  ['a blank Category', (tabs) => { rowsOf(tabs, 'Events')[2][8] = null; }, 'Cell I3 of the `Events` tab must name one of the ten categories or a `Recipient` from the `Friends&Family` tab, and it is blank.'],
  ['a room spelled two ways', (tabs) => { rowsOf(tabs, 'Operations')[2][4] = 'kitchen'; }, 'The same room is written two ways: `Kitchen` in row 3 of the `Cleaning` tab and `kitchen` in row 3 of the `Operations` tab; use one spelling.'],
  ['an inspection of a room Cleaning does not list', (tabs) => { rowsOf(tabs, 'Operations')[2][4] = 'Scullery'; }, 'Row 3 of the `Operations` tab inspects `Scullery`, which is not a `Room` on the `Cleaning` tab; use the room\'s name from that tab.'],
  ['more blocks than a day has', (tabs) => { for (let block = 4; block <= 25; block += 1) rowsOf(tabs, 'Work').push([`Block ${block}`, 'later']); }, 'The `Work` tab has 25 blocks; a day has from 1 to 24.'],
];

for (const [name, change, reason] of REFUSALS) {
  test(`refused: ${name}`, async () => {
    assert.equal(await refusalAfter(change), reason);
  });
}

test('an inspection room is not checked against an empty Cleaning tab', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Cleaning').length = 1;
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
});

test('an archive that inflates past the limit is refused, whatever size it declares', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Health').push(['Storm warning', 'x'.repeat(70 * 1024 * 1024)]);
  const result = await read(tabs);
  assert.deepEqual(result, { ok: false, reason: 'That spreadsheet is too large to read here.' });
});

test('a starred header is the same header, and the slab says which columns are starred', async () => {
  const plain = await read(inventedTabs());
  const result = await read(inventedTabsWithStars());
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.starred, { 'Friends&Family': [...INVENTED_STARRED_HEADERS] });
  assert.deepEqual(plain.starred, {});
  assert.deepEqual(Object.keys(result.tabs['Friends&Family'][0]), Object.keys(plain.tabs['Friends&Family'][0]));
});

test('a star may sit anywhere in a header, and any tab may have one', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Events')[0][9] = '! Link';
  rowsOf(tabs, 'Health')[0][0] = `${rowsOf(tabs, 'Health')[0][0]} !`;
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(Object.keys(result.starred).sort(), ['Events', 'Health']);
  assert.deepEqual(result.starred.Events, ['Link']);
});

test('a star does not excuse a header that is otherwise wrong', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Friends&Family')[0][4] = 'Shirts!';
  const result = await read(tabs);
  assert.equal(result.ok, false);
  assert.match(result.reason, /must be the header `Shirt`, and it says `Shirts!`/);
});

test('a column the site reads cannot be starred', async () => {
  for (const [tab, column, header] of [['Operations', 1, 'Weekday'], ['Friends&Family', 0, 'Recipient'], ['Tasks', 1, 'Category'], ['Cleaning', 2, 'Room']]) {
    const tabs = inventedTabs();
    rowsOf(tabs, tab)[0][column] = `${header}!`;
    const result = await read(tabs);
    assert.equal(result.ok, false, header);
    assert.match(result.reason, new RegExp(`of the \`${tab}\` tab marks the \`${header}\` column with \`!\`, which cannot be kept off the screen`));
  }
});

test('a starred first header alone on a tab is a damaged header row, not a category slab', async () => {
  const tabs = inventedTabs();
  const health = rowsOf(tabs, 'Health');
  health.length = 1;
  health[0] = [`${health[0][0]}!`];
  const result = await read(tabs);
  assert.equal(result.ok, false);
  assert.match(result.reason, /Cell B1 of the `Health` tab must be the header/);
});

test('a header or a tab marked with the asterisk the site read before is refused, and told the mark', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Friends&Family')[0][4] = 'Shirt*';
  const result = await read(tabs);
  assert.equal(result.ok, false);
  assert.match(result.reason, /it says `Shirt\*`\. The mark that keeps a column off the screen is now `!`: write `Shirt!`\./);

  const protectedHeader = inventedTabs();
  rowsOf(protectedHeader, 'Operations')[0][1] = 'Weekday*';
  assert.match((await read(protectedHeader)).reason, /Remove the `\*`: the site reads that column/);

  const formerTab = inventedTabs();
  formerTab.find((entry) => entry.tab === 'Shopping').tab = 'Shopping*';
  assert.match((await read(formerTab)).reason, /a tab named `Shopping\*`\. The mark that keeps a tab off the screen is now `!`: name it `Shopping!`\./);

  const marked = inventedTabs();
  marked.find((entry) => entry.tab === 'Shopping').tab = 'Shopping!';
  const read2 = await read(marked);
  assert.equal(read2.ok, true, read2.reason);
  assert.deepEqual(read2.starredTabs, ['Shopping']);
});
