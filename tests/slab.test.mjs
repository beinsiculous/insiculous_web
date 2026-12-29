// The slab reader: one accepted slab, one test for each thing a real export does that a naive reader
// gets wrong, and one for each refusal. The slab is an invented household's, built in memory
// (tests/slab_fixture.mjs says why none is committed).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROW_NUMBER, readSlab } from '../src/lib/slab/read-slab.js';
import { ROW_FORMULAS, ROW_IS_FIXED } from '../src/lib/slab/row-facts.js';
import { decodeEntities } from '../src/lib/slab/xml.js';
import { SLAB_TABS } from '../src/lib/slab/contract.js';
import { INVENTED_HEADERS, buildSlabFile, inventedTabs, inventedTabsMoved, inventedTabsWithoutBlocksOrRooms, rowsOf, INVENTED_STARRED_HEADERS, inventedTabsWithStars, withAGuestsKeep } from './slab_fixture.mjs';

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

test('the invented slab is accepted, tab by tab and keyed by its own headers', async () => {
  const result = await read(inventedTabs());
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(Object.keys(result.tabs), SLAB_TABS.map((contract) => contract.tab));
  assert.equal(result.tabs.Tasks.length, 7);
  assert.deepEqual(result.tabs.Work[0], { [ROW_NUMBER]: 2, [ROW_FORMULAS]: [], [ROW_IS_FIXED]: false, Block: 'Early', Timeframe: '6:00 AM - 12:00 PM' });
  assert.deepEqual(Object.keys(result.tabs.Meals[0]), INVENTED_HEADERS.Meals);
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
  assert.equal(result.tabs.Tasks[0].Description, 'Shake & sweep');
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

test('a tab or a column whose name starts with 000 is not read, so it reaches no stone and no keep', async () => {
  const { chisel } = await import('../src/lib/slab/chisel.js');
  const { keepHolders, makeKeep } = await import('../src/lib/keeps/make-keep.js');
  const tabs = inventedTabs();
  // A formula error where nothing is read refuses nothing.
  tabs.push({ tab: '000 Scratch', rows: [['anything'], ['kept to the slab'], [{ error: '#N/A' }]] });
  const cleaning = rowsOf(tabs, 'Cleaning');
  cleaning[0].push('000 Private note@', '!000 Marked off the screen too');
  for (const row of cleaning.slice(1)) {
    row[cleaning[0].length - 2] = 'kept to the slab';
    row[cleaning[0].length - 1] = 'kept to the slab!';
  }
  cleaning[1][cleaning[0].length - 2] = { error: '#DIV/0!' };
  const slab = await read(tabs);
  assert.equal(slab.ok, true);
  assert.equal(slab.headers.Cleaning.some((header) => header.startsWith('000')), false);
  assert.equal('shared' in slab && 'Cleaning' in slab.shared, false, 'the mark for every keep does not bring it back');
  const stones = chisel(slab);
  assert.equal(JSON.stringify(stones).includes('kept to the slab'), false);
  const made = keepHolders(stones).filter((holder) => ['Champion', 'Knight'].includes(holder.type));
  assert.deepEqual([...new Set(made.map((holder) => holder.type))].sort(), ['Champion', 'Knight']);
  for (const holder of made) assert.equal(JSON.stringify(makeKeep(stones, holder)).includes('kept to the slab'), false, holder.type);

  const hidden = inventedTabs();
  hidden.find((entry) => entry.tab === 'Health').tab = '000Health';
  assert.equal((await read(hidden)).reason, 'The slab has a tab named `000Health`. A tab whose name starts with `000` is not read, and a slab needs its `Health` tab: remove the `000`.');
  const required = inventedTabs();
  rowsOf(required, 'Tasks')[0][rowsOf(required, 'Tasks')[0].indexOf('Subject')] = '000Subject';
  assert.match((await read(required)).reason, /^The `Tasks` tab has no `Subject` column\./);
  // A column kept to the slab makes its tab no type either.
  const untyped = inventedTabs();
  rowsOf(untyped, 'Operations')[0][rowsOf(untyped, 'Operations')[0].indexOf('Weekday')] = '000Weekday';
  assert.match((await read(untyped)).reason, /^No tab of the slab is the days tab\./);
});

test('a rules row under the headers says in words what the marks say', async () => {
  const { chisel } = await import('../src/lib/slab/chisel.js');
  const marked = inventedTabs();
  const worded = inventedTabs();
  for (const [tabs, asMarks] of [[marked, true], [worded, false]]) {
    const cleaning = rowsOf(tabs, 'Cleaning');
    const first = cleaning[0].length;
    // The 000 column is the fort's own in both, and what it holds beside the rules is not looked at.
    cleaning[0].push(...(asMarks ? ['000 Private', 'Supplies!', 'Notes@', 'Both!@'] : ['Private', 'Supplies', 'Notes', 'Both']), '000 Scratch');
    for (const row of cleaning.slice(1)) row.splice(first, 0, 'kept to the slab', 'bleach', 'weekly', 'both', 'kept to the slab');
    if (!asMarks) {
      const rules = cleaning[0].map(() => null);
      rules.splice(first, 5, 'Slab only', ' off  SCREEN ', 'Every keep', 'Every keep and off screen', { error: '#DIV/0!' });
      cleaning.splice(1, 0, rules);
    }
  }
  const [fromMarks, fromWords] = [await read(marked), await read(worded)];
  assert.equal(fromWords.ok, true, fromWords.reason);
  assert.deepEqual(fromWords.headers.Cleaning, fromMarks.headers.Cleaning);
  assert.deepEqual(fromWords.starred.Cleaning, fromMarks.starred.Cleaning);
  assert.deepEqual(fromWords.shared.Cleaning, fromMarks.shared.Cleaning);
  // Through JSON, which drops the row numbers: the rules row moves every row down one.
  assert.deepEqual(JSON.parse(JSON.stringify(fromWords.tabs.Cleaning)), JSON.parse(JSON.stringify(fromMarks.tabs.Cleaning)));
  assert.equal(JSON.stringify(chisel(fromWords)).includes('kept to the slab'), false);

  const withARulesRow = async (change) => {
    const tabs = inventedTabs();
    const rooms = rowsOf(tabs, 'Cleaning');
    rooms[0].push('Notes');
    const rules = rooms[0].map(() => null);
    change(rules, rooms);
    rooms.splice(1, 0, rules);
    return read(tabs);
  };
  // A slip in a rules row refuses the slab: read as a row, it would drop every rule of the tab.
  assert.equal(
    (await withARulesRow((rules) => { rules[3] = 'Slab only'; rules[0] = 'Off-screen'; })).reason,
    'Row 2 of the `Cleaning` tab is a rules row, and cell A2 is not one of its rules. A rules row says `Slab only`, `Off screen`, `Every keep` or `Off screen and every keep` under a column and nothing else.',
  );
  assert.equal((await withARulesRow((rules) => { rules[5] = 'Every keep'; })).reason, 'Cell F2 of the `Cleaning` tab is a rule for a column with no header; write a header in cell F1 or clear the cell.');
  assert.match((await withARulesRow((rules, rooms) => { rules[rooms[0].indexOf('Room')] = 'Off screen'; })).reason, /^The rules row of the `Cleaning` tab keeps the `Room` column off the screen, which it cannot be/);
  // A header that is a formula error refuses nothing in a column the rules row keeps to the slab.
  assert.equal((await withARulesRow((rules, rooms) => { rules[3] = 'Slab only'; rooms[0][3] = { error: '#REF!' }; })).ok, true);
  // No rule's word in the row: it is a row of the fort's own, whatever it says.
  const ordinary = await withARulesRow((rules, rooms) => { rules[rooms[0].indexOf('Room')] = 'Constructor'; });
  assert.equal(ordinary.ok, true, ordinary.reason);
  assert.equal(ordinary.tabs.Cleaning[0].Room, 'Constructor');
});

test('a header with spaces at either end is the header, and text cells are trimmed', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Work')[0][1] = 'Timeframe ';
  rowsOf(tabs, 'Work')[1][0] = '  Early ';
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.tabs.Work[0], { [ROW_NUMBER]: 2, [ROW_FORMULAS]: [], [ROW_IS_FIXED]: false, Block: 'Early', Timeframe: '6:00 AM - 12:00 PM' });
});

test('names are matched whatever their letter case or spacing, and written back one way', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Tasks')[3][1] = 'j  v';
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
  rowsOf(tabs, 'Events').length = 1;
  rowsOf(tabs, 'Tasks').length = 0;
  rowsOf(tabs, 'Work').length = 1;
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual([result.tabs.Health, result.tabs.Shopping, result.tabs.Events, result.tabs.Tasks, result.tabs.Work], [[], [], [], [], []]);
  // A tab with no header row has no columns to take a type from, and the two fixed tabs keep theirs.
  assert.deepEqual([result.types.Shopping, result.types.Events, result.types.Tasks, result.types.Work], ['plain', 'events', 'tasks', 'blocks']);
});

test('a fort hands out one Guest keep at most: a second row named Guest is refused, and none is fine', async () => {
  const tabs = withAGuestsKeep(inventedTabs());
  assert.equal((await read(tabs)).ok, true);
  const people = rowsOf(tabs, 'Friends&Family');
  const second = [...people.at(-1)];
  second[0] = 'G2';
  second[2] = 'G2';
  second[18] = ' guest ';
  people.push(second);
  assert.equal((await read(tabs)).reason, 'The `Friends&Family` tab has 2 rows whose `Name` and `Keep` cells both say Guest, rows 8 and 9; a fort hands out one Guest keep, so keep one of them. Every other guest goes by their own name.');
  // Under another name the second row is a guest the fort received.
  second[18] = 'Cousin Rae';
  assert.equal((await read(tabs)).ok, true);
  assert.equal(await refusalAfter((changed) => { rowsOf(changed, 'Friends&Family')[0].push('name'); }), 'Cell S1 of the `Friends&Family` tab must say `Name` exactly: the site reads that column by its header.');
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
  ['a required header renamed', (tabs) => { rowsOf(tabs, 'Friends&Family')[0][3] = 'Keeps'; }, 'The `Friends&Family` tab has a `Code` column, which makes it the people tab, and no `Keep` column. It needs columns headed `Code`, `Keep` and `Responsibility`, in any order; every other column is yours.'],
  ['a required header left blank', (tabs) => { rowsOf(tabs, 'Tasks')[0][3] = null; }, 'The `Tasks` tab has no `Description` column. It needs columns headed `Day Key`, `Category`, `Subject` and `Description`, in any order; every other column is yours.'],
  ['a required header in another letter case', (tabs) => { rowsOf(tabs, 'Meals')[0][0] = 'season'; }, 'Cell A1 of the `Meals` tab must say `Season` exactly: the site reads that column by its header.'],
  ['a required header misspelled under a mark', (tabs) => { rowsOf(tabs, 'Tasks')[0][2] = 'Subjects!'; }, 'The `Tasks` tab has no `Subject` column. It needs columns headed `Day Key`, `Category`, `Subject` and `Description`, in any order; every other column is yours.'],
  ['a cell in a column with no header', (tabs) => { rowsOf(tabs, 'Health')[2][2] = 'a stray note'; }, 'Cell C3 of the `Health` tab is in a column with no header; write a header in cell C1 or clear the cell.'],
  ['two columns under one header', (tabs) => { rowsOf(tabs, 'Health')[0][1] = ' conditions'; }, 'The `Health` tab has two columns headed `conditions`, in cells A1 and B1; give each column its own header.'],
  ['a mark with no header', (tabs) => { rowsOf(tabs, 'Health')[0][1] = '!'; }, 'Cell B1 of the `Health` tab is a mark with no header; write the column\'s name before the `!`.'],
  ['a lone header of the fort\'s own on a tab that needs another', (tabs) => { rowsOf(tabs, 'Events').splice(0, Infinity, ['Description']); }, 'The `Events` tab has no `Day Key` column. It needs columns headed `Day Key` and `Category`, in any order; every other column is yours.'],
  ['a lone header carrying the old mark', (tabs) => { rowsOf(tabs, 'Meals').splice(0, Infinity, ['Season*']); }, 'Cell A1 of the `Meals` tab says `Season*`. The mark that keeps a column off the screen is now `!`: write `Season!`.'],
  ['a lone cell that is not in A1', (tabs) => { rowsOf(tabs, 'Work').splice(0, Infinity, [null, 'Block']); }, 'The `Work` tab has a `Block` column, which makes it the blocks tab, and no `Timeframe` column. It needs columns headed `Block` and `Timeframe`, in any order; every other column is yours.'],
  ['a tab that points at a category slab', (tabs) => { rowsOf(tabs, 'Meals').splice(0, Infinity, ['MealsSlab.xlsx']); }, 'The `Meals` tab points at a category slab (MealsSlab.xlsx), and category slabs are not accepted yet; put that category\'s rows on the tab itself.'],
  ['a formula error', (tabs) => { rowsOf(tabs, 'Shopping')[1][0] = { error: '#REF!' }; }, 'Cell A2 of the `Shopping` tab holds a formula error (#REF!); correct the cell and upload again.'],
  ['a day key out of range', (tabs) => { rowsOf(tabs, 'Tasks')[2][0] = 15; }, 'Cell A3 of the `Tasks` tab must be a day key, a whole number from 1 to 14, and it says `15`.'],
  ['an old-style day key', (tabs) => { rowsOf(tabs, 'Events')[1][0] = 'sun-a'; }, 'Cell A2 of the `Events` tab must be a day key, a whole number from 1 to 14, and it says `sun-a`.'],
  ['a blank day key', (tabs) => { rowsOf(tabs, 'Tasks')[4][0] = null; }, 'Cell A5 of the `Tasks` tab must be a day key, a whole number from 1 to 14, and it is blank.'],
  ['a day missing from Operations', (tabs) => { rowsOf(tabs, 'Operations').splice(9, 1); }, 'The `Operations` tab has no row for day 9; it needs days 1 to 14, once each.'],
  ['the same task twice on one day', (tabs) => { const rows = rowsOf(tabs, 'Tasks'); rows.push([...rows.at(-1)]); }, 'Rows 8 and 9 of the `Tasks` tab are the same task on day 13; a day holds a task once, so change one of them or remove it.'],
  ['a day twice in Operations', (tabs) => { rowsOf(tabs, 'Operations')[9][0] = 8; }, 'The `Operations` tab has day 8 twice, in rows 9 and 10.'],
  ['a weekday not written in full', (tabs) => { rowsOf(tabs, 'Operations')[3][1] = 'Tue'; }, 'Cell B4 of the `Operations` tab must be a weekday written in full, such as Sunday, and it says `Tue`.'],
  ['weekdays that do not run on', (tabs) => { rowsOf(tabs, 'Operations')[3][1] = 'Friday'; }, 'Cell B4 of the `Operations` tab says Friday for day 3; counting on from day 1, a Sunday, it must be Tuesday.'],
  ['a blank Name', (tabs) => { rowsOf(tabs, 'Friends&Family')[6][0] = null; }, 'Cell A7 of the `Friends&Family` tab is blank; every row needs a `Code`.'],
  ['a Code of four characters', (tabs) => { rowsOf(tabs, 'Friends&Family')[6][0] = 'BISC'; }, 'Cell A7 of the `Friends&Family` tab says `BISC`; a `Code` is one to 3 characters.'],
  ['a Name twice', (tabs) => { rowsOf(tabs, 'Friends&Family')[6][0] = 'av'; }, 'The `Friends&Family` tab names `av` twice, in rows 4 and 7; each `Code` must be different.'],
  ['a Keep cell that is not a keep type', (tabs) => { rowsOf(tabs, 'Friends&Family')[1][3] = 'Commander'; }, 'Cell D2 of the `Friends&Family` tab says `Commander`; a `Keep` cell must be Champion, Knight, Royal or Guest, or blank.'],
  ['no Champion', (tabs) => { rowsOf(tabs, 'Friends&Family')[1][3] = 'Knight'; }, 'The `Friends&Family` tab names no Champion; exactly one row\'s `Keep` cell must say Champion.'],
  ['two Champions', (tabs) => { rowsOf(tabs, 'Friends&Family')[2][3] = 'Champion'; }, 'The `Friends&Family` tab names 2 Champions, in rows 2 and 3; exactly one row\'s `Keep` cell must say Champion.'],
  ['a Category that is neither a category nor a person', (tabs) => { rowsOf(tabs, 'Tasks')[1][1] = 'Gardening'; }, 'Cell B2 of the `Tasks` tab must name one of the ten categories, or a `Code` from the `Friends&Family` tab, or several codes joined by `&`, and it says `Gardening`.'],
  ['a blank Category', (tabs) => { rowsOf(tabs, 'Events')[2][8] = null; }, 'Cell I3 of the `Events` tab must name one of the ten categories, or a `Code` from the `Friends&Family` tab, or several codes joined by `&`, and it is blank.'],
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

test('a column that is not required is the fort\'s own: added, renamed, moved or removed', async () => {
  const tabs = inventedTabs();
  // A new column in B, which moves a required one along.
  for (const [index, row] of rowsOf(tabs, 'Spirituality&Development').entries()) row.splice(1, 0, index === 0 ? 'Emoji' : '🌱');
  rowsOf(tabs, 'Cleaning')[0][1] = 'Feng Shui';
  for (const row of rowsOf(tabs, 'Tasks')) row.reverse();
  for (const row of rowsOf(tabs, 'Friends&Family')) row.splice(4, 13);
  rowsOf(tabs, 'Shopping').splice(0, Infinity, [42]);
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  const [season] = result.tabs['Spirituality&Development'];
  assert.deepEqual(Object.keys(season), ['Season', 'Emoji', ...INVENTED_HEADERS['Spirituality&Development'].slice(1)]);
  assert.equal(season.Emoji, '🌱');
  assert.equal(season['Season Start On The Sunday...'], rowsOf(inventedTabs(), 'Spirituality&Development')[1][1]);
  assert.deepEqual(Object.keys(result.tabs.Cleaning[0]), ['Area', 'Feng Shui', 'Room']);
  assert.deepEqual(Object.keys(result.tabs.Tasks[0]), ['Description', 'Subject', 'Category', 'Day Key']);
  assert.equal(result.tabs.Tasks[0]['Day Key'], 1);
  assert.deepEqual(Object.keys(result.tabs['Friends&Family'][0]), ['Code', 'Date Verified', 'Initials', 'Keep', 'Responsibility']);
  assert.deepEqual(result.tabs.Shopping, []);
});

test('a tab\'s headers are listed in the slab\'s order, which a row\'s keys cannot carry', async () => {
  const tabs = inventedTabs();
  for (const [index, row] of rowsOf(tabs, 'Shopping').entries()) row.push(index === 0 ? 2027 : 'a', index === 0 ? '2026' : 'b');
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.headers.Shopping, ['Points', 'Requirements', '2027', '2026']);
  assert.equal(result.tabs.Shopping[0]['2027'], 'a');
  assert.deepEqual(result.headers.Meals, INVENTED_HEADERS.Meals);
  assert.deepEqual(Object.keys(result.headers), SLAB_TABS.map((contract) => contract.tab));
});

test('a column the site reads only when it is there may be left out, but not misspelled', async () => {
  const tabs = inventedTabs();
  for (const row of rowsOf(tabs, 'Operations')) row.length = 2;
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.headers.Operations, ['Day Key', 'Weekday']);
  assert.equal(result.headers['Spirituality&Development'].includes('Emoji'), false);

  assert.equal(await refusalAfter((changed) => { rowsOf(changed, 'Operations')[0][3] = 'day type'; }), 'Cell D1 of the `Operations` tab must say `Day Type` exactly: the site reads that column by its header.');
  assert.equal(await refusalAfter((changed) => { rowsOf(changed, 'Work')[0].push('emoji'); }), 'Cell C1 of the `Work` tab must say `Emoji` exactly: the site reads that column by its header.');
});

test('a refusal names the cell where a moved column now is', async () => {
  const reason = await refusalAfter((tabs) => {
    for (const row of rowsOf(tabs, 'Tasks')) row.reverse();
    rowsOf(tabs, 'Tasks')[2][3] = 15;
  });
  assert.equal(reason, 'Cell D3 of the `Tasks` tab must be a day key, a whole number from 1 to 14, and it says `15`.');
});

test('a header may be any text a cell holds, and never reaches a row\'s prototype', async () => {
  const tabs = inventedTabs();
  for (const [index, row] of rowsOf(tabs, 'Health').entries()) row.push(index === 0 ? '__proto__' : 'a note', index === 0 ? 'rowNumber' : 7);
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  const [row] = result.tabs.Health;
  assert.deepEqual(Object.keys(row), ['Conditions', 'Reminder', '__proto__', 'rowNumber']);
  assert.equal(Object.getOwnPropertyDescriptor(row, '__proto__').value, 'a note');
  assert.equal(row.rowNumber, 7);
  assert.equal(row[ROW_NUMBER], 2);
});

test('a column the site reads cannot be starred', async () => {
  for (const [tab, column, header] of [['Operations', 1, 'Weekday'], ['Friends&Family', 0, 'Code'], ['Tasks', 1, 'Category'], ['Cleaning', 2, 'Room']]) {
    const tabs = inventedTabs();
    rowsOf(tabs, tab)[0][column] = `${header}!`;
    const result = await read(tabs);
    assert.equal(result.ok, false, header);
    assert.match(result.reason, new RegExp(`of the \`${tab}\` tab marks the \`${header}\` column with \`!\`, which cannot be kept off the screen`));
  }
});

test('a starred header alone on a tab is a one-column tab, not a category slab', async () => {
  const tabs = inventedTabs();
  const health = rowsOf(tabs, 'Health');
  health.length = 1;
  health[0] = [`${health[0][0]}!`];
  rowsOf(tabs, 'Meals').splice(0, Infinity, ['Season!']);
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.starred, { Health: ['Conditions'], Meals: ['Season'] });
});

test('a file name alone on a tab with no required column still points at a category slab', async () => {
  const reason = await refusalAfter((tabs) => { rowsOf(tabs, 'Health').splice(0, Infinity, ['HealthSlab.xlsx']); });
  assert.match(reason, /^The `Health` tab points at a category slab \(HealthSlab\.xlsx\)/);
});

test('a header or a tab marked with the asterisk the site read before is refused, and told the mark', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Friends&Family')[0][4] = 'Shirt*';
  const result = await read(tabs);
  assert.equal(result.ok, false);
  assert.match(result.reason, /^Cell E1 of the `Friends&Family` tab says `Shirt\*`\. The mark that keeps a column off the screen is now `!`: write `Shirt!`\.$/);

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

// ----- who looks after whom -----

test('a slab with no Responsibility column is refused', async () => {
  const tabs = inventedTabs();
  for (const row of rowsOf(tabs, 'Friends&Family')) row.splice(17, 1);
  assert.match((await read(tabs)).reason, /^The `Friends&Family` tab has a `Code` column, which makes it the people tab, and no `Responsibility` column\./);
});

test('a Responsibility cell names royals and guests by code, or says the fort\'s name, and nothing else', async () => {
  const withResponsibility = (written) => {
    const tabs = inventedTabs();
    rowsOf(tabs, 'Friends&Family')[2][17] = written;
    return tabs;
  };
  for (const accepted of ['GF', 'c r', 'GF & CR', 'fort knight', null]) {
    const result = await read(withResponsibility(accepted));
    assert.equal(result.ok, true, result.reason);
  }
  const mustBe = /Cell R3 of the `Friends&Family` tab says `.+`; a `Responsibility` cell must be blank, or name the `Code` of a Royal or a Guest, or several joined by `&`, or say the fort's name, which is the slab's file name: `FortKnight`\.$/;
  // Nobody of that code, a knight, the Champion, someone given no keep, and another fort's name.
  for (const refused of ['Uncle Moss', 'AV', 'RV', 'BI', 'GF & AV', 'Vale House']) {
    assert.match((await read(withResponsibility(refused))).reason, mustBe, refused);
  }
});

test('a fort whose slab has a name of its own is read under that name', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Friends&Family')[1][17] = 'Vale House';
  const underItsName = await readSlab(buildSlabFile(tabs), 'Vale House');
  assert.equal(underItsName.ok, true, underItsName.reason);
  const underTheDefault = await readSlab(buildSlabFile(tabs));
  assert.equal(underTheDefault.ok, false);
  assert.match(underTheDefault.reason, /the slab's file name: `FortKnight`/);
});

// ----- formulas -----

test('a row says which of its cells hold a formula, with a stored result or none, and whether any column of it does', async () => {
  const tabs = inventedTabs();
  const shopping = rowsOf(tabs, 'Shopping');
  shopping[0].push('Total', '000 Working');
  shopping[1].push({ formula: 'A2*2', text: '6' }, null);
  shopping[2].push({ formula: 'IF(A3="","",A3)', text: '' }, null);
  shopping[3].push(null, { formula: 'A4+1', text: '2' });
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  const [withAResult, withNone, inASlabOnlyColumn] = result.tabs.Shopping;
  assert.deepEqual(withAResult[ROW_FORMULAS], ['Total']);
  assert.equal(withAResult[ROW_IS_FIXED], true);
  assert.deepEqual(withNone[ROW_FORMULAS], ['Total']);
  assert.equal(withNone.Total, null);
  assert.equal(withNone[ROW_IS_FIXED], true);
  assert.deepEqual(inASlabOnlyColumn[ROW_FORMULAS], []);
  assert.equal(inASlabOnlyColumn[ROW_IS_FIXED], true);
  assert.deepEqual(result.tabs.Work[0][ROW_FORMULAS], []);
  assert.equal(result.tabs.Work[0][ROW_IS_FIXED], false);
});

test('one formula that fills a range makes a formula cell of every cell it fills', async () => {
  const tabs = inventedTabs();
  const shopping = rowsOf(tabs, 'Shopping');
  shopping[0].push('Double');
  shopping[1].push({ arrayFormula: 'A2:A3*2', fills: 'C2:C3', number: 6 });
  shopping[2].push(4);
  shopping[3].push(2);
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.tabs.Shopping.map((row) => row[ROW_FORMULAS]), [['Double'], ['Double'], []]);
  assert.deepEqual(result.tabs.Shopping.map((row) => row[ROW_IS_FIXED]), [true, true, false]);
});

test('in a fort named as one of its royals is coded, a Responsibility cell names that royal', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Friends&Family')[1][17] = null;
  rowsOf(tabs, 'Friends&Family')[2][17] = 'GF';
  const result = await readSlab(buildSlabFile(tabs), 'GF');
  assert.equal(result.ok, true, result.reason);
});

// ----- a tab's type comes from its columns -----

/** The refusal for `tabs` after `change` has altered them. */
async function refusalOf(tabs, change = () => {}) {
  change(tabs);
  const result = await read(tabs);
  assert.equal(result.ok, false, 'the slab should have been refused');
  return result.reason;
}

const headersOf = (tabs, tab) => rowsOf(tabs, tab)[0];
const rename = (tabs, tab, from, to) => { headersOf(tabs, tab)[headersOf(tabs, tab).indexOf(from)] = to; };

test('each tab says its type, and the season-start tab which column says when a season starts', async () => {
  const result = await read(inventedTabs());
  assert.deepEqual(result.types, {
    Cleaning: 'rooms', 'Friends&Family': 'people', Health: 'plain', Meals: 'kept-by-season', Operations: 'days',
    'Spirituality&Development': 'season-starts', Work: 'blocks', Events: 'events', Shopping: 'plain', Tasks: 'tasks',
  });
  assert.deepEqual(result.roles, { Meals: { season: 'Season' }, 'Spirituality&Development': { seasonStart: 'Season Start On The Sunday...', season: 'Season' } });
});

test('a fort keeps its people on Operations and its days on Health, and reads the same', async () => {
  const usual = await read(inventedTabs());
  const moved = await read(inventedTabsMoved());
  assert.equal(moved.ok, true, moved.reason);
  assert.deepEqual([moved.types.Operations, moved.types.Health, moved.types['Friends&Family']], ['people', 'days', 'plain']);
  assert.deepEqual(moved.tabs.Operations, usual.tabs['Friends&Family']);
  assert.deepEqual(moved.tabs.Health, usual.tabs.Operations);
  assert.deepEqual(moved.tabs.Tasks, usual.tabs.Tasks);
});

test('a refusal names the tab the type was found on', async () => {
  assert.equal(await refusalOf(inventedTabsMoved(), (tabs) => { rowsOf(tabs, 'Operations')[1][3] = 'Knight'; }),
    'The `Operations` tab names no Champion; exactly one row\'s `Keep` cell must say Champion.');
  assert.equal(await refusalOf(inventedTabsMoved(), (tabs) => { rowsOf(tabs, 'Health').splice(9, 1); }),
    'The `Health` tab has no row for day 9; it needs days 1 to 14, once each.');
  assert.equal(await refusalOf(inventedTabsMoved(), (tabs) => { rowsOf(tabs, 'Tasks')[1][1] = 'Gardening'; }),
    'Cell B2 of the `Tasks` tab must name one of the ten categories, or a `Code` from the `Operations` tab, or several codes joined by `&`, and it says `Gardening`.');
  assert.equal(await refusalOf(inventedTabsMoved(), (tabs) => { rowsOf(tabs, 'Health')[2][4] = 'Scullery'; }),
    'Row 3 of the `Health` tab inspects `Scullery`, which is not a `Room` on the `Cleaning` tab; use the room\'s name from that tab.');
  assert.match(await refusalOf(inventedTabsMoved(), (tabs) => { rowsOf(tabs, 'Operations')[2][17] = 'Nobody'; }), /^Cell R3 of the `Operations` tab says `Nobody`; a `Responsibility` cell must be blank/);
});

test('a slab needs its people, its days and its season starts, each with the rows it must have', async () => {
  assert.equal(await refusalOf(inventedTabs(), (tabs) => rename(tabs, 'Friends&Family', 'Code', 'Initial')),
    'No tab of the slab is the people tab. One tab, any but `Events` and `Tasks`, needs columns headed `Code`, `Keep` and `Responsibility`, in any order.');
  assert.equal(await refusalOf(inventedTabs(), (tabs) => { rowsOf(tabs, 'Operations').length = 0; }),
    'No tab of the slab is the days tab. One tab, any but `Events` and `Tasks`, needs columns headed `Weekday` and `Day Key`, in any order.');
  assert.equal(await refusalOf(inventedTabs(), (tabs) => rename(tabs, 'Spirituality&Development', 'Season Start On The Sunday...', 'Begins')),
    'No tab of the slab is the season-start tab. One tab, any but `Events` and `Tasks`, needs a column headed `Season` and one whose header starts with `Season Start`.');
  // The headers alone are not enough: no default days, no unnamed Champion, no default seasons.
  assert.equal(await refusalOf(inventedTabs(), (tabs) => { rowsOf(tabs, 'Operations').length = 1; }), 'The `Operations` tab has no row for day 1; it needs days 1 to 14, once each.');
  assert.equal(await refusalOf(inventedTabs(), (tabs) => { rowsOf(tabs, 'Friends&Family').length = 1; }), 'The `Friends&Family` tab names no Champion; exactly one row\'s `Keep` cell must say Champion.');
  assert.equal(await refusalOf(inventedTabs(), (tabs) => { rowsOf(tabs, 'Spirituality&Development').length = 1; }),
    'The `Spirituality&Development` tab is the season-start tab and has no rows; it needs one season at least, and where it starts.');
});

test('one tab holds one type, and one type is on one tab', async () => {
  assert.equal(await refusalOf(inventedTabs(), (tabs) => { headersOf(tabs, 'Friends&Family').push('Weekday'); }),
    'The `Friends&Family` tab has a `Code` column, which makes it the people tab, and a `Weekday` column, which makes it the days tab. A tab holds one or the other: move one to another tab.');
  // A column of the fort's own that happens to be headed as a trigger claims its tab like any other.
  assert.equal(await refusalOf(inventedTabs(), (tabs) => { headersOf(tabs, 'Shopping').push('Code', 'Keep', 'Responsibility'); }),
    '`Code` on the `Friends&Family` tab and `Code` on the `Shopping` tab each make their tab the people tab, and a slab has one. Keep those columns on one tab.');
  assert.equal(await refusalOf(inventedTabs(), (tabs) => { headersOf(tabs, 'Meals').push('Season Start'); }),
    '`Season Start` on the `Meals` tab and `Season Start On The Sunday...` on the `Spirituality&Development` tab each make their tab the season-start tab, and a slab has one. Keep those columns on one tab.');
  assert.equal(await refusalOf(inventedTabs(), (tabs) => { headersOf(tabs, 'Spirituality&Development').push('Season Start Notes'); }),
    'The `Spirituality&Development` tab has two columns that say when a season starts, in cells B1 and G1; keep one.');
});

test('a trigger column on Events or Tasks is the fort’s own, and so is a Season on a tab another type claims', async () => {
  const tabs = inventedTabs();
  headersOf(tabs, 'Events').push('Room', 'Block', 'Season');
  headersOf(tabs, 'Tasks').push('Weekday');
  headersOf(tabs, 'Friends&Family').push('Season');
  headersOf(tabs, 'Health').push('Season Notes', 'Seasonal Advice');
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual([result.types.Events, result.types.Tasks, result.types['Friends&Family'], result.types.Health], ['events', 'tasks', 'people', 'plain']);
});

test('the season-start column is found whatever follows its first words, however they are spaced', async () => {
  for (const header of ['Season Start', 'season  start on the first Sunday', 'Season Start On The Sunday...']) {
    const tabs = inventedTabs();
    rename(tabs, 'Spirituality&Development', 'Season Start On The Sunday...', header);
    const result = await read(tabs);
    assert.equal(result.ok, true, result.reason);
    assert.deepEqual(result.roles['Spirituality&Development'], { seasonStart: header.trim(), season: 'Season' });
  }
  // The words must be whole: a header that only begins like them is the fort's own.
  assert.match(await refusalOf(inventedTabs(), (tabs) => rename(tabs, 'Spirituality&Development', 'Season Start On The Sunday...', 'Season Starter')), /^No tab of the slab is the season-start tab\./);
});

test('a header the site reads is refused when it is spelled in another letter case or spacing, on whichever tab it is', async () => {
  assert.equal(await refusalOf(inventedTabsMoved(), (tabs) => rename(tabs, 'Health', 'Weekday', 'Week day')), 'Cell B1 of the `Health` tab must say `Weekday` exactly: the site reads that column by its header.');
  assert.equal(await refusalOf(inventedTabsMoved(), (tabs) => rename(tabs, 'Health', 'Day Type', 'day type')), 'Cell D1 of the `Health` tab must say `Day Type` exactly: the site reads that column by its header.');
  assert.equal(await refusalOf(inventedTabsMoved(), (tabs) => rename(tabs, 'Operations', 'Code', 'code')), 'Cell A1 of the `Operations` tab must say `Code` exactly: the site reads that column by its header.');
  assert.equal(await refusalOf(inventedTabs(), (tabs) => { headersOf(tabs, 'Health').push('room'); }), 'Cell C1 of the `Health` tab must say `Room` exactly: the site reads that column by its header.');
});

test('which columns a mark may keep off the screen goes by the tab’s type', async () => {
  const tabs = inventedTabsMoved();
  rename(tabs, 'Work', 'Block', 'Block!');
  rename(tabs, 'Tasks', 'Subject', 'Subject!');
  rename(tabs, 'Health', 'Day Type', 'Day Type!');
  headersOf(tabs, 'Work').push('Emoji!');
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual([result.starred.Work, result.starred.Tasks, result.starred.Health], [['Block', 'Emoji'], ['Subject'], ['Day Type']]);

  assert.equal(await refusalOf(inventedTabsMoved(), (moved) => rename(moved, 'Health', '7:30 AM Inspection', '7:30 AM Inspection!')),
    'Cell E1 of the `Health` tab marks the `7:30 AM Inspection` column with `!`, which cannot be kept off the screen: the site reads that column to build the fortnight and the keeps. Remove the mark.');
  assert.equal(await refusalOf(inventedTabsMoved(), (moved) => rename(moved, 'Operations', 'Keep', 'Keep!')),
    'Cell D1 of the `Operations` tab marks the `Keep` column with `!`, which cannot be kept off the screen: the site reads that column to build the fortnight and the keeps. Remove the mark.');
  // The former mark is told what to write by the type too: a people tab's Code takes no mark at all.
  assert.equal(await refusalOf(inventedTabsMoved(), (moved) => rename(moved, 'Operations', 'Code', 'Code*')),
    'Cell A1 of the `Operations` tab says `Code*`. Remove the `*`: the site reads that column, so it cannot be kept off the screen.');
  // And it is told so even when the tab would be refused for something else besides.
  assert.equal(await refusalOf(inventedTabs(), (tabs) => { rename(tabs, 'Tasks', 'Day Key', 'Day Key*'); rename(tabs, 'Tasks', 'Subject', 'Topic'); }),
    'Cell A1 of the `Tasks` tab says `Day Key*`. Remove the `*`: the site reads that column, so it cannot be kept off the screen.');
  assert.equal(await refusalOf(inventedTabsMoved(), (moved) => { rename(moved, 'Health', 'Weekday', 'Weekday*'); rename(moved, 'Health', 'Day Type', 'day type'); }),
    'Cell B1 of the `Health` tab says `Weekday*`. Remove the `*`: the site reads that column, so it cannot be kept off the screen.');
  assert.equal(await refusalOf(inventedTabsMoved(), (moved) => rename(moved, 'Operations', 'Shirt', 'Shirt*')),
    'Cell E1 of the `Operations` tab says `Shirt*`. The mark that keeps a column off the screen is now `!`: write `Shirt!`.');
});

test('the people tab is never given whole to every keep, and a column of it still may be', async () => {
  for (const moved of [false, true]) {
    const peopleTab = moved ? 'Operations' : 'Friends&Family';
    const whole = moved ? inventedTabsMoved() : inventedTabs();
    whole.find((entry) => entry.tab === peopleTab).tab = `${peopleTab}@`;
    assert.equal(await refusalOf(whole), `The \`${peopleTab}@\` tab is marked with \`@\`, which gives a whole tab to every keep, and it lists the fort's people. Remove the \`@\` from the tab's name; a column of it may still be marked.`);

    const byMark = moved ? inventedTabsMoved() : inventedTabs();
    rename(byMark, peopleTab, 'Notes', 'Notes@');
    const marked = await read(byMark);
    assert.equal(marked.ok, true, marked.reason);
    assert.deepEqual(marked.shared[peopleTab], ['Notes']);

    const byRule = moved ? inventedTabsMoved() : inventedTabs();
    const rules = headersOf(byRule, peopleTab).map((header) => (header === 'Notes' ? 'Every keep' : null));
    rowsOf(byRule, peopleTab).splice(1, 0, rules);
    const ruled = await read(byRule);
    assert.equal(ruled.ok, true, ruled.reason);
    assert.deepEqual(ruled.shared[peopleTab], ['Notes']);
  }
  // Any other tab may still be marked whole.
  const days = inventedTabs();
  days.find((entry) => entry.tab === 'Shopping').tab = 'Shopping@';
  assert.deepEqual((await read(days)).sharedTabs, ['Shopping']);
});

test('a fort with no blocks and no rooms reads, and its inspections are held to each other’s spelling', async () => {
  const result = await read(inventedTabsWithoutBlocksOrRooms());
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual([result.types.Work, result.types.Cleaning], ['plain', 'plain']);
  const anyRoom = inventedTabsWithoutBlocksOrRooms();
  rowsOf(anyRoom, 'Operations')[2][4] = 'Scullery';
  assert.equal((await read(anyRoom)).ok, true);
  assert.equal(await refusalOf(inventedTabsWithoutBlocksOrRooms(), (tabs) => { rowsOf(tabs, 'Operations')[2][4] = 'kitchen'; }),
    'The same room is written two ways: `kitchen` in row 3 of the `Operations` tab and `Kitchen` in row 7 of the `Operations` tab; use one spelling.');
});

test('a day key typed as text on Events or Tasks comes out a number, wherever the days are', async () => {
  const tabs = inventedTabsMoved();
  rowsOf(tabs, 'Tasks')[1][0] = '1';
  rowsOf(tabs, 'Events')[1][0] = '3';
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual([result.tabs.Tasks[0]['Day Key'], result.tabs.Events[0]['Day Key']], [1, 3]);
});

const RHYTHM_COLUMN = INVENTED_HEADERS.Operations.indexOf('/MEAL/TASK/');
const rhythmCells = (tabs, tab = 'Operations') => rowsOf(tabs, tab).slice(1).map((row) => row[RHYTHM_COLUMN]);

test('a rhythm column gives the days two names that take turns, read as its header spells them', async () => {
  const tabs = inventedTabs();
  rename(tabs, 'Operations', '/MEAL/TASK/', '/ Meal  Prep /Task/');
  for (const row of rowsOf(tabs, 'Operations').slice(1)) row[RHYTHM_COLUMN] = row[RHYTHM_COLUMN] === 'MEAL' ? ' meal prep' : 'TASK';
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.tabs.Operations.map((row) => row['/ Meal  Prep /Task/']), Array.from({ length: 14 }, (_, index) => (index % 2 === 0 ? 'Task' : 'Meal Prep')));
  // Either name may have day 1, and the tab the days are on makes no difference.
  const moved = inventedTabsMoved();
  for (const row of rowsOf(moved, 'Health').slice(1)) row[RHYTHM_COLUMN] = row[RHYTHM_COLUMN] === 'MEAL' ? 'TASK' : 'MEAL';
  const swapped = await read(moved);
  assert.equal(swapped.ok, true, swapped.reason);
  assert.equal(swapped.tabs.Health.find((row) => row['Day Key'] === 1)['/MEAL/TASK/'], 'MEAL');
});

test('a rhythm column is the fort’s to leave out, and the old header is a column of its own', async () => {
  for (const header of ['MEAL/TASK', 'Kind']) {
    const tabs = inventedTabs();
    rename(tabs, 'Operations', '/MEAL/TASK/', header);
    rowsOf(tabs, 'Operations')[3][RHYTHM_COLUMN] = 'anything';
    const result = await read(tabs);
    assert.equal(result.ok, true, result.reason);
    assert.equal(result.tabs.Operations[2][header], 'anything');
  }
  // On a tab that is not the days, a header that starts with a slash is the fort's own too.
  const tabs = inventedTabs();
  headersOf(tabs, 'Health').push('/A/');
  assert.equal((await read(tabs)).ok, true);
});

test('a rhythm header that is not two different names is refused, and so is a second one', async () => {
  for (const header of ['/MEAL/', '/MEAL/TASK', '/MEAL/TASK/REST/', '/MEAL//', '/Meal/ MEAL /', '/']) {
    assert.equal(
      await refusalAfter((tabs) => rename(tabs, 'Operations', '/MEAL/TASK/', header)),
      `Cell C1 of the \`Operations\` tab says \`${header}\`; on the days tab a header that starts with \`/\` names the two kinds of day between slashes, two different ones, as \`/MEAL/TASK/\` does.`,
      header,
    );
  }
  assert.equal(
    await refusalAfter((tabs) => rename(tabs, 'Operations', 'Day Type', '/Focus/Prep/')),
    'The `Operations` tab has two columns whose headers start with `/`, in cells C1 and D1; the days take turns one way, so keep one.',
  );
});

test('a rhythm cell that is neither name, or breaks the turn, is refused by its cell', async () => {
  assert.equal(await refusalAfter((tabs) => { rowsOf(tabs, 'Operations')[5][RHYTHM_COLUMN] = null; }), 'Cell C6 of the `Operations` tab must say `MEAL` or `TASK`, the two its header `/MEAL/TASK/` names, and it is blank.');
  assert.equal(await refusalAfter((tabs) => { rowsOf(tabs, 'Operations')[1][RHYTHM_COLUMN] = 'Rest'; }), 'Cell C2 of the `Operations` tab must say `MEAL` or `TASK`, the two its header `/MEAL/TASK/` names, and it says `Rest`.');
  assert.equal(await refusalAfter((tabs) => { rowsOf(tabs, 'Operations')[4][RHYTHM_COLUMN] = 'task'; }), 'Cell C5 of the `Operations` tab says TASK for day 4; the days take turns from day 1, which is TASK, so it must be MEAL.');
});

test('a rhythm column kept off the screen is still held to its turns, and a cell may show itself', async () => {
  const tabs = inventedTabs();
  rename(tabs, 'Operations', '/MEAL/TASK/', '/MEAL/TASK/!');
  rowsOf(tabs, 'Operations')[2][RHYTHM_COLUMN] = 'meal!';
  const result = await read(tabs);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.starred.Operations, ['/MEAL/TASK/']);
  assert.deepEqual(result.tabs.Operations.slice(0, 3).map((row) => row['/MEAL/TASK/']), ['TASK', 'MEAL!', 'TASK']);
  assert.equal(
    await refusalAfter((changed) => { rename(changed, 'Operations', '/MEAL/TASK/', '/MEAL/TASK/!'); rowsOf(changed, 'Operations')[2][RHYTHM_COLUMN] = 'TASK!'; }),
    'Cell C3 of the `Operations` tab says TASK for day 2; the days take turns from day 1, which is TASK, so it must be MEAL.',
  );
  assert.equal(rhythmCells(inventedTabs()).length, 14);
});

test('two tasks the screen tells apart only by a cell shown from a hidden column are two tasks', async () => {
  const withAHiddenColumn = (first, second) => {
    const tabs = inventedTabs();
    const rows = rowsOf(tabs, 'Tasks');
    rows[0].push('Where!');
    for (const row of rows.slice(1)) row.push(null);
    rows.push([...rows.at(-1)]);
    rows.at(-2)[rows[0].length - 1] = first;
    rows.at(-1)[rows[0].length - 1] = second;
    return read(tabs);
  };
  const shownApart = await withAHiddenColumn('Kitchen!', 'Bathroom!');
  assert.equal(shownApart.ok, true, shownApart.reason);
  const hiddenApart = await withAHiddenColumn('Kitchen', 'Bathroom');
  assert.match(hiddenApart.reason, /Rows 8 and 9 of the `Tasks` tab are the same task on day 13/);
  const shownTheSame = await withAHiddenColumn('Kitchen!', 'Kitchen !');
  assert.match(shownTheSame.reason, /Rows 8 and 9 of the `Tasks` tab are the same task on day 13/);
});
