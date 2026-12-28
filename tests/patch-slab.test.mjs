// Changing a slab: every kind of edit is read back through the slab's reader with every other cell as it
// was, and the sheet's own text is looked at where the reader forgives what a spreadsheet program does
// not. The slab is an invented household's, built in memory (tests/slab_fixture.mjs says why).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { patchSlab, withRecalculation } from '../src/lib/slab/patch-slab.js';
import { ROW_NUMBER, readSlab, sheetOfTab } from '../src/lib/slab/read-slab.js';
import { checksumOf, writeZip } from '../src/lib/slab/write-zip.js';
import { openWorkbook, readWorkbook } from '../src/lib/slab/xlsx.js';
import { openZip } from '../src/lib/slab/zip.js';
import { buildSlabFile, inventedTabs, rowsOf } from './slab_fixture.mjs';

const DATE_AND_TIME_FORMAT = 'yyyy-mm-dd h:mm';

/** The invented slab after `edits`, read back: `before` and `after` as readSlab gives them. */
async function patched(tabs, edits, options) {
  const bytes = buildSlabFile(tabs, options);
  const result = await patchSlab(bytes, edits);
  assert.equal(result.ok, true, result.reason);
  const before = await readSlab(bytes);
  const after = await readSlab(result.bytes);
  assert.equal(after.ok, true, after.reason);
  return { bytes, before, after, result };
}

async function refusal(tabs, edits, options) {
  const result = await patchSlab(buildSlabFile(tabs, options), edits);
  assert.equal(result.ok, false, 'the patch should have been refused');
  return result;
}

/** Every cell of a slab readSlab read, as `tab!row!header` to its value. */
function cellsOf(slab) {
  const cells = new Map();
  for (const [tab, rows] of Object.entries(slab.tabs)) {
    for (const row of rows) {
      for (const [header, value] of Object.entries(row)) cells.set(`${tab}!${row[ROW_NUMBER]}!${header}`, value);
    }
  }
  return cells;
}

/** The cells that differ between two readings, each `tab!row!header`, sorted. */
function differences(before, after) {
  const first = cellsOf(before);
  const second = cellsOf(after);
  return [...new Set([...first.keys(), ...second.keys()])].filter((key) => first.get(key) !== second.get(key)).sort();
}

function rowAt(slab, tab, rowNumber) {
  return slab.tabs[tab].find((row) => row[ROW_NUMBER] === rowNumber);
}

async function sheetText(bytes, tab) {
  const workbook = await openWorkbook(bytes);
  return workbook.readText(sheetOfTab(workbook.sheets, tab).path);
}

/** The elements of row `rowNumber` in a sheet's text, every one the sheet has. */
function rowElements(xml, rowNumber) {
  return xml.match(new RegExp(`<(?:x:)?row r="${rowNumber}"[^>]*?(?:/>|>.*?</(?:x:)?row>)`, 'g')) ?? [];
}

function cellReferences(rowXml) {
  return [...rowXml.matchAll(/<(?:x:)?c r="([A-Z]+\d+)"/g)].map((match) => match[1]);
}

// ----- the three edits -----

test('a cell set is the only cell that differs, and text keeps the characters XML escapes', async () => {
  const { before, after } = await patched(inventedTabs(), [{ kind: 'set', tab: 'Tasks', rowNumber: 2, header: 'Description', value: '  Shake <the> mats & "rugs"  ' }]);
  assert.deepEqual(differences(before, after), ['Tasks!2!Description']);
  assert.equal(rowAt(after, 'Tasks', 2).Description, 'Shake <the> mats & "rugs"');
});

test('a removed row is emptied where it is, and the rows after it keep their numbers', async () => {
  const tabs = inventedTabs();
  const tasks = rowsOf(tabs, 'Tasks');
  tasks[0].push('000 Private');
  tasks[3].push('kept to the slab');
  const { bytes, before, after, result } = await patched(tabs, [{ kind: 'remove', tab: 'Tasks', rowNumber: 4 }]);
  assert.equal(rowAt(after, 'Tasks', 4), undefined);
  assert.deepEqual(after.tabs.Tasks.map((row) => row[ROW_NUMBER]), [2, 3, 5, 6, 7, 8]);
  assert.deepEqual(differences(before, after).map((key) => key.split('!').slice(0, 2).join('!')).filter((key, index, keys) => keys.indexOf(key) === index), ['Tasks!4']);
  const sheet = (await readWorkbook(result.bytes)).sheets.find((candidate) => candidate.name === 'Tasks');
  assert.deepEqual([...sheet.rows.find((row) => row.number === 4).cells], [[5, 'kept to the slab']], 'the cell its fort keeps to the slab stays');
  assert.equal((await readWorkbook(bytes)).sheets.find((candidate) => candidate.name === 'Tasks').rows.length, sheet.rows.length);
});

test('two and three rows added in one patch are given rows counting up, tab by tab', async () => {
  const { before, after, result } = await patched(inventedTabs(), [
    { kind: 'append', tab: 'Tasks', cells: { 'Day Key': 3, Category: 'Meals', Subject: 'Shopping', Description: 'Write the list' } },
    { kind: 'append', tab: 'Events', cells: { 'Day Key': 4, Description: 'Dentist', Category: 'Operations' } },
    { kind: 'append', tab: 'Tasks', cells: { 'Day Key': 4, Category: 'JV', Subject: 'School', Description: 'Reading log' } },
    { kind: 'append', tab: 'Events', cells: { 'Day Key': 5, Description: 'Vet', Category: 'Operations' } },
    { kind: 'append', tab: 'Tasks', cells: { 'Day Key': 5, Category: 'Cleaning', Subject: 'Hall', Description: 'Sweep' } },
  ]);
  assert.deepEqual(result.appended, [9, 5, 10, 6, 11]);
  assert.deepEqual(after.tabs.Tasks.slice(-3).map((row) => [row[ROW_NUMBER], row.Description]), [[9, 'Write the list'], [10, 'Reading log'], [11, 'Sweep']]);
  assert.deepEqual(after.tabs.Events.slice(-2).map((row) => [row[ROW_NUMBER], row.Description]), [[5, 'Dentist'], [6, 'Vet']]);
  assert.equal(differences(before, after).every((key) => /^(Tasks!(9|10|11)|Events!(5|6))!/.test(key)), true);
});

// ----- where an added row goes -----

test('a row is added into the formatted rows that hold nothing, and no row is written twice', async () => {
  const { after, result } = await patched(inventedTabs(), [
    { kind: 'append', tab: 'Shopping', cells: { Points: 5, Requirements: 'Asked for twice' } },
    { kind: 'append', tab: 'Shopping', cells: { Requirements: 'A gift' } },
  ], { formattedBlankRows: 3 });
  assert.deepEqual(result.appended, [5, 6]);
  assert.deepEqual(after.tabs.Shopping.slice(-2).map((row) => [row.Points, row.Requirements]), [[5, 'Asked for twice'], [null, 'A gift']]);
  const xml = await sheetText(result.bytes, 'Shopping');
  for (const rowNumber of [5, 6, 7]) assert.equal(rowElements(xml, rowNumber).length, 1, `row ${rowNumber} is there once`);
  assert.deepEqual(cellReferences(rowElements(xml, 5)[0]), ['A5', 'B5'], 'the formatted cells are replaced where they are');
  assert.deepEqual(cellReferences(rowElements(xml, 6)[0]), ['A6', 'B6']);
});

test('a row written as one empty tag is opened before a cell goes into it', async () => {
  const { after, result } = await patched(inventedTabs(), [{ kind: 'append', tab: 'Shopping', cells: { Points: 4, Requirements: 'Borrowed first' } }], { emptyRows: 2 });
  assert.deepEqual(result.appended, [5]);
  assert.equal(rowAt(after, 'Shopping', 5).Requirements, 'Borrowed first');
  const xml = await sheetText(result.bytes, 'Shopping');
  assert.match(rowElements(xml, 5)[0], /^<row r="5" s="0" customFormat="1"><c r="A5">.*<\/row>$/);
  assert.equal(rowElements(xml, 6)[0], '<row r="6" s="0" customFormat="1"/>');
});

test('a row added after a cell was set past the last row goes under that one', async () => {
  const { after, result } = await patched(inventedTabs(), [
    { kind: 'set', tab: 'Tasks', rowNumber: 9, header: 'Description', value: 'First' },
    { kind: 'set', tab: 'Tasks', rowNumber: 9, header: 'Day Key', value: 3 },
    { kind: 'set', tab: 'Tasks', rowNumber: 9, header: 'Category', value: 'Meals' },
    { kind: 'append', tab: 'Tasks', cells: { 'Day Key': 3, Category: 'Meals', Subject: 'Shopping', Description: 'Second' } },
  ]);
  assert.deepEqual(result.appended, [10]);
  assert.deepEqual(after.tabs.Tasks.slice(-2).map((row) => row.Description), ['First', 'Second']);
});

test('a row is added under a rules row, and under a row with only a cell kept to the slab', async () => {
  const underRules = inventedTabs();
  rowsOf(underRules, 'Shopping').length = 1;
  rowsOf(underRules, 'Shopping').push([null, 'Every keep']);
  assert.deepEqual((await patched(underRules, [{ kind: 'append', tab: 'Shopping', cells: { Requirements: 'First of all' } }])).result.appended, [3]);

  const underAPrivateCell = inventedTabs();
  const tasks = rowsOf(underAPrivateCell, 'Tasks');
  tasks[0].push('000 Private');
  tasks.push([null, null, null, null, 'a note to self']);
  const { after, result } = await patched(underAPrivateCell, [{ kind: 'append', tab: 'Tasks', cells: { 'Day Key': 1, Category: 'Meals', Subject: 'Lunch', Description: 'Soup' } }]);
  assert.deepEqual(result.appended, [10]);
  assert.equal(rowAt(after, 'Tasks', 10).Description, 'Soup');
});

// ----- formulas -----

test('a formula is never written over, and a row that holds one is not removed', async () => {
  const tabs = inventedTabs();
  const tasks = rowsOf(tabs, 'Tasks');
  tasks[0].push('000 Count');
  tasks[1][3] = { formula: 'UPPER("mats")', text: 'MATS' };
  tasks[2].push({ formula: 'LEN(D3)', text: '19' });
  const overAFormula = await refusal(tabs, [
    { kind: 'set', tab: 'Tasks', rowNumber: 3, header: 'Description', value: 'fine' },
    { kind: 'set', tab: 'Tasks', rowNumber: 2, header: 'Description', value: 'not fine' },
  ]);
  assert.equal(overAFormula.reason, 'Cell D2 of the `Tasks` tab holds a formula, which is changed in the spreadsheet and not here.');
  assert.equal(overAFormula.editIndex, 1);
  const removal = await refusal(tabs, [{ kind: 'remove', tab: 'Tasks', rowNumber: 3 }]);
  assert.equal(removal.reason, 'Row 3 of the `Tasks` tab holds a formula, so it is removed in the spreadsheet and not here.', 'a formula in a column kept to the slab holds the row too');
});

test('every cell one formula fills is a formula cell', async () => {
  const tabs = inventedTabs();
  const shopping = rowsOf(tabs, 'Shopping');
  shopping[0].push('Double');
  shopping[1].push({ arrayFormula: 'A2:A3*2', fills: 'C2:C3', number: 6 });
  shopping[2].push(4);
  assert.match((await refusal(tabs, [{ kind: 'set', tab: 'Shopping', rowNumber: 3, header: 'Double', value: 9 }])).reason, /^Cell C3 .* holds a formula/);
  assert.match((await refusal(tabs, [{ kind: 'remove', tab: 'Shopping', rowNumber: 3 }])).reason, /^Row 3 .* holds a formula/);
  const { after } = await patched(tabs, [{ kind: 'set', tab: 'Shopping', rowNumber: 3, header: 'Requirements', value: 'Still wanted' }]);
  assert.equal(rowAt(after, 'Shopping', 3).Requirements, 'Still wanted');
});

test('a data table and a pinned range are formulas too, and a range that cannot be read locks the sheet', async () => {
  const withRange = (fills, formulaType) => {
    const tabs = inventedTabs();
    const shopping = rowsOf(tabs, 'Shopping');
    shopping[0].push('Double');
    shopping[1].push({ arrayFormula: 'A2:A3*2', fills, number: 6, formulaType });
    shopping[2].push(4);
    return tabs;
  };
  const setDouble = [{ kind: 'set', tab: 'Shopping', rowNumber: 3, header: 'Double', value: 9 }];
  assert.match((await refusal(withRange('C2:C3', 'dataTable'), setDouble)).reason, /holds a formula/);
  assert.match((await refusal(withRange('$C$2:$C$3'), setDouble)).reason, /holds a formula/);
  assert.match((await refusal(withRange('Sheet1!C2:C3'), [{ kind: 'remove', tab: 'Shopping', rowNumber: 4 }])).reason, /holds a formula/);
  const read = await readSlab(buildSlabFile(withRange('$C$2:$C$3')));
  assert.deepEqual(read.tabs.Shopping.map((row) => row.Double), [6, 4, null]);
});

test('a file with a formula anywhere is told to calculate again, and one with none is not', async () => {
  const withAFormula = inventedTabs();
  withAFormula.push({ tab: '000 Sums', rows: [['Total'], [{ formula: 'SUM(1,2)', text: '3' }]] });
  const edits = [{ kind: 'set', tab: 'Work', rowNumber: 2, header: 'Block', value: 'Dawn' }];
  const told = await patched(withAFormula, edits, { sheetsExtras: true });
  const workbookOf = async (bytes) => new TextDecoder().decode(await openZip(bytes).read('xl/workbook.xml'));
  assert.match(await workbookOf(told.result.bytes), /<\/sheets><calcPr fullCalcOnLoad="1"\/><extLst>/);
  const untold = await patched(inventedTabs(), edits, { sheetsExtras: true });
  assert.equal(await workbookOf(untold.result.bytes), await workbookOf(untold.bytes));
});

test('the calculation element goes where the format puts it, and one already there is kept', () => {
  assert.equal(withRecalculation('<workbook><sheets/></workbook>'), '<workbook><sheets/><calcPr fullCalcOnLoad="1"/></workbook>');
  assert.equal(withRecalculation('<x:workbook><x:sheets/><x:definedNames/><x:pivotCaches/><x:extLst/></x:workbook>'), '<x:workbook><x:sheets/><x:definedNames/><x:calcPr fullCalcOnLoad="1"/><x:pivotCaches/><x:extLst/></x:workbook>');
  assert.equal(withRecalculation('<workbook><sheets/><calcPr calcId="191029"/><extLst/></workbook>'), '<workbook><sheets/><calcPr fullCalcOnLoad="1" calcId="191029"/><extLst/></workbook>');
  assert.equal(withRecalculation("<workbook><calcPr calcId='1' fullCalcOnLoad='0'/></workbook>"), '<workbook><calcPr calcId=\'1\' fullCalcOnLoad="1"/></workbook>');
});

// ----- the sheet's own text -----

test('a cell written between two cells goes in column order', async () => {
  const { before, after, result } = await patched(inventedTabs(), [{ kind: 'set', tab: 'Friends&Family', rowNumber: 3, header: 'Pants', value: '30' }]);
  assert.deepEqual(differences(before, after), ['Friends&Family!3!Pants']);
  const references = cellReferences(rowElements(await sheetText(result.bytes, 'Friends&Family'), 3)[0]);
  assert.deepEqual(references.slice(0, 7), ['A3', 'B3', 'C3', 'D3', 'E3', 'F3', 'G3']);
});

test('in a row whose cells do not say their column, a cell emptied moves no other', async () => {
  const { before, after, result } = await patched(inventedTabs(), [
    { kind: 'set', tab: 'Tasks', rowNumber: 2, header: 'Subject', value: null },
    { kind: 'set', tab: 'Tasks', rowNumber: 3, header: 'Subject', value: 'Batch' },
  ], { cellsWithoutReferences: true });
  assert.deepEqual(differences(before, after), ['Tasks!2!Subject', 'Tasks!3!Subject']);
  assert.equal(rowAt(after, 'Tasks', 2).Description, 'Shake out the mats');
  assert.deepEqual(cellReferences(rowElements(await sheetText(result.bytes, 'Tasks'), 2)[0]), ['A2', 'B2', 'D2']);
});

test('in a row where only some cells say their column, no cell is told its column twice', async () => {
  const { before, after, result } = await patched(inventedTabs(), [{ kind: 'set', tab: 'Tasks', rowNumber: 2, header: 'Subject', value: null }], { cellsWithoutReferences: 'some' });
  assert.deepEqual(differences(before, after), ['Tasks!2!Subject']);
  const row = rowElements(await sheetText(result.bytes, 'Tasks'), 2)[0];
  assert.deepEqual(cellReferences(row), ['A2', 'B2', 'D2']);
  assert.equal(/r="[A-Z]+2" r=/.test(row), false);
});

test('a cell that is written loses its link, and the last link takes its element with it', async () => {
  const edits = [{ kind: 'set', tab: 'Events', rowNumber: 2, header: 'Link', value: 'https://example.org/moved' }, { kind: 'remove', tab: 'Events', rowNumber: 3 }];
  const some = await patched(inventedTabs(), edits, { sheetsExtras: true, linkedCells: ['J2', 'A3', 'J4', 'A2:J2'] });
  assert.match(await sheetText(some.result.bytes, 'Events'), /<hyperlinks><hyperlink ref="J4" r:id="rId3"\/><hyperlink ref="A2:J2" r:id="rId4"\/><\/hyperlinks><drawing r:id="rId5"\/>/);
  assert.equal(rowAt(some.after, 'Events', 2).Link, 'https://example.org/moved');
  const all = await patched(inventedTabs(), edits, { sheetsExtras: true, linkedCells: ['J2', 'A3'] });
  assert.match(await sheetText(all.result.bytes, 'Events'), /<\/dataValidations><drawing r:id="rId3"\/>/);
  assert.match(await sheetText(all.result.bytes, 'Tasks'), /<hyperlinks><hyperlink ref="J2"/, 'a sheet no edit names is as it was');
});

test('a sheet that prefixes its tags is written with its own prefix', async () => {
  const { after, result } = await patched(inventedTabs(), [
    { kind: 'set', tab: 'Work', rowNumber: 2, header: 'Block', value: 'Dawn' },
    { kind: 'append', tab: 'Work', cells: { Block: 'Night', Timeframe: '10:00 PM - 6:00 AM' } },
  ], { tagPrefix: 'x' });
  assert.deepEqual(after.tabs.Work.map((row) => row.Block), ['Dawn', 'Midday', 'Late', 'Night']);
  const xml = await sheetText(result.bytes, 'Work');
  assert.equal(/<(c|row|v|is|t)[\s>]/.test(xml), false, 'no tag is written without the prefix');
  assert.match(xml, /<x:row r="5"><x:c r="A5" t="inlineStr"><x:is><x:t xml:space="preserve">Night<\/x:t><\/x:is><\/x:c>/);
});

test('a tab and a header are named without their marks', async () => {
  const tabs = inventedTabs();
  tabs.find((entry) => entry.tab === 'Meals').tab = 'Meals!';
  rowsOf(tabs, 'Friends&Family')[0][4] = 'Shirt!@';
  const { after } = await patched(tabs, [
    { kind: 'set', tab: 'Meals', rowNumber: 2, header: 'Desserts', value: 'Crumble' },
    { kind: 'set', tab: 'Friends&Family', rowNumber: 2, header: 'Shirt', value: 'L' },
  ]);
  assert.equal(after.tabs.Meals[0].Desserts, 'Crumble');
  assert.equal(after.tabs['Friends&Family'][0].Shirt, 'L');
});

// ----- a cell keeps its kind -----

/** The invented slab with a cell of every kind on the `Health` tab, in row 2. */
function tabsOfEveryKind() {
  const tabs = inventedTabs();
  const health = rowsOf(tabs, 'Health');
  health[0].push('Count', 'Done', 'Since', 'At', 'Checked', 'Written', 'Next', 'Free');
  health[1].push(3, true, { date: '2026-03-01' }, { time: '07:30' }, { number: 46000.5, formatCode: DATE_AND_TIME_FORMAT }, '2026-03-01', { blankWithFormat: 'mmm d' }, null);
  return tabs;
}

const setHealth = (header, value) => ({ kind: 'set', tab: 'Health', rowNumber: 2, header, value });

test('each kind of cell takes its own kind and is read back as it was typed', async () => {
  for (const date1904 of [false, true]) {
    const { before, after, result } = await patched(tabsOfEveryKind(), [
      setHealth('Count', '12.5'), setHealth('Done', false), setHealth('Since', '2027-02-28'), setHealth('At', '18:45'),
      setHealth('Checked', '2027-01-02T08:30'), setHealth('Written', '2027-04-05'), setHealth('Next', '2027-06-07'), setHealth('Free', '12'),
      setHealth('Reminder', '007'),
    ], { date1904 });
    const row = rowAt(after, 'Health', 2);
    assert.deepEqual(
      [row.Count, row.Done, row.Since, row.At, row.Checked, row.Written, row.Next, row.Free, row.Reminder],
      [12.5, false, '2027-02-28', '18:45', '2027-01-02T08:30', '2027-04-05', '2027-06-07', 12, '007'],
    );
    assert.equal(differences(before, after).every((key) => key.startsWith('Health!2!')), true);
    const cells = rowElements(await sheetText(result.bytes, 'Health'), 2)[0];
    assert.match(cells, /<c r="E2" s="\d+"><v>\d+<\/v><\/c>/, 'a date is the spreadsheet\'s number under the cell\'s own format');
    assert.match(cells, /<c r="H2" t="inlineStr">/, 'a date stored as text stays text');
    assert.match(cells, /<c r="I2" s="\d+"><v>\d+<\/v><\/c>/, 'a blank cell formatted for a date takes a date');
  }
});

test('a value of another kind is refused by a cell that has a kind, in one sentence', async () => {
  const reasonOf = async (header, value) => (await refusal(tabsOfEveryKind(), [setHealth(header, value)])).reason;
  assert.equal(await reasonOf('Count', 'three'), 'Cell C2 of the `Health` tab holds a number, and takes a number.');
  assert.equal(await reasonOf('Done', 'yes'), 'Cell D2 of the `Health` tab is a checkbox, and takes true or false.');
  assert.equal(await reasonOf('Since', '2027-02-30'), 'Cell E2 of the `Health` tab holds a date, and takes a date written as 2026-12-31.');
  assert.equal(await reasonOf('At', '25:00'), 'Cell F2 of the `Health` tab holds a time, and takes a time written as 14:30.');
  assert.equal(await reasonOf('Checked', '2027-01-02'), 'Cell G2 of the `Health` tab holds a date and a time, and takes them written as 2026-12-31T14:30.');
});

test('nothing typed empties a cell whatever its kind, and it is read back blank', async () => {
  const { after, result } = await patched(tabsOfEveryKind(), [setHealth('Count', ''), setHealth('Done', null), setHealth('Since', '   '), setHealth('Written', '')]);
  const row = rowAt(after, 'Health', 2);
  assert.deepEqual([row.Count, row.Done, row.Since, row.Written], [null, null, null, null]);
  const cells = rowElements(await sheetText(result.bytes, 'Health'), 2)[0];
  assert.match(cells, /<c r="E2" s="\d+"\/>/, 'an emptied cell keeps its formatting');
  assert.equal(cells.includes('r="C2"'), false, 'and one that had none is gone');
});

test('a cell with no kind takes a plain number as a number and the rest as text', async () => {
  const { after } = await patched(tabsOfEveryKind(), [setHealth('Free', '012')]);
  assert.equal(rowAt(after, 'Health', 2).Free, '012');
  const mixed = await patched(tabsOfEveryKind(), [setHealth('Next', 'soon'), setHealth('Free', true)]);
  assert.equal(rowAt(mixed.after, 'Health', 2).Next, 'soon', 'text under a date\'s format is text');
  assert.equal(rowAt(mixed.after, 'Health', 2).Free, true);
  const number = await patched(tabsOfEveryKind(), [setHealth('Next', '41')]);
  assert.equal(rowAt(number.after, 'Health', 2).Next, 41, 'a number typed into a blank cell formatted for a date is a number');
  assert.match(await sheetText(number.result.bytes, 'Health'), /<c r="I2"><v>41<\/v><\/c>/, 'without the date\'s format, under which it would be read back as a date');
});

test('an added row takes each column\'s usual kind and formatting from the row above', async () => {
  const { after, result } = await patched(inventedTabs(), [
    { kind: 'append', tab: 'Events', cells: { 'Day Key': '4', Description: 'Dentist', 'Estimated Start': '09:15', 'Estimated End': 'late morning', Category: 'Operations' } },
  ]);
  const row = rowAt(after, 'Events', 5);
  assert.deepEqual([row['Day Key'], row.Description, row['Estimated Start'], row['Estimated End']], [4, 'Dentist', '09:15', 'late morning']);
  const cells = rowElements(await sheetText(result.bytes, 'Events'), 5)[0];
  assert.match(cells, /<c r="C5" s="\d+"><v>0\.38541/, 'a time is a time, formatted as the column is');
  assert.match(cells, /<c r="D5" t="inlineStr">/, 'and what is no time is text, without the time\'s format');
});

test('a cell that holds nothing has no kind of its own, whatever type its empty element carries', async () => {
  // The fixture writes a blank as an empty element typed as text or as a checkbox, by turns.
  const { after, result } = await patched(inventedTabs(), [
    { kind: 'set', tab: 'Events', rowNumber: 3, header: 'Travel/Prep Complete', value: '13:30' },
    { kind: 'set', tab: 'Events', rowNumber: 3, header: 'Time Start', value: '14:05' },
    { kind: 'set', tab: 'Friends&Family', rowNumber: 3, header: 'Pants', value: '30' },
    { kind: 'set', tab: 'Friends&Family', rowNumber: 3, header: 'Waist', value: '30' },
    { kind: 'set', tab: 'Friends&Family', rowNumber: 3, header: 'Bust', value: '30' },
  ], { emptyElementBlanks: true });
  const event = rowAt(after, 'Events', 3);
  assert.deepEqual([event['Travel/Prep Complete'], event['Time Start']], ['13:30', '14:05']);
  const person = rowAt(after, 'Friends&Family', 3);
  assert.deepEqual([person.Pants, person.Waist, person.Bust], ['30', 30, 30], 'text under text, a number under numbers, and a number where the column holds nothing');
  assert.match(rowElements(await sheetText(result.bytes, 'Events'), 3)[0], /<c r="F3" s="\d+"><v>0\.5625<\/v><\/c>/);
});

test('a date typed into a blank cell with a plain format takes the format of the column\'s dates', async () => {
  const tabs = inventedTabs();
  const health = rowsOf(tabs, 'Health');
  health[0].push('Since', 'At');
  health[1].push({ date: '2026-03-01' }, { time: '07:30' });
  health[2].push({ blankWithFormat: '0.00' }, { blankWithFormat: '0.00' });
  const { after, result } = await patched(tabs, [
    { kind: 'set', tab: 'Health', rowNumber: 3, header: 'Since', value: '2027-06-07' },
    { kind: 'set', tab: 'Health', rowNumber: 3, header: 'At', value: '09:15' },
  ]);
  assert.deepEqual([rowAt(after, 'Health', 3).Since, rowAt(after, 'Health', 3).At], ['2027-06-07', '09:15']);
  const styleOf = (xml, reference) => new RegExp(`<c r="${reference}" s="(\\d+)"`).exec(xml)[1];
  const xml = await sheetText(result.bytes, 'Health');
  assert.equal(styleOf(xml, 'C3'), styleOf(xml, 'C2'));
  assert.equal(styleOf(xml, 'D3'), styleOf(xml, 'D2'));
});

test('a run of digits too long to be a number is text, and a number cell refuses it', async () => {
  const digits = `1${'0'.repeat(309)}`;
  assert.equal(rowAt((await patched(tabsOfEveryKind(), [setHealth('Free', digits)])).after, 'Health', 2).Free, digits);
  assert.match((await refusal(tabsOfEveryKind(), [setHealth('Count', digits)])).reason, /takes a number/);
});

test('characters XML cannot hold are dropped from what is typed', async () => {
  const { after } = await patched(inventedTabs(), [{ kind: 'set', tab: 'Work', rowNumber: 2, header: 'Block', value: `Da${String.fromCharCode(1)}wn${String.fromCharCode(0xfffe)}${String.fromCharCode(0xd800)}` }]);
  assert.equal(rowAt(after, 'Work', 2).Block, 'Dawn');
});

// ----- what a patch refuses -----

test('an edit the slab has no place for is refused, and nothing is changed', async () => {
  const empty = inventedTabs();
  rowsOf(empty, 'Health').length = 0;
  assert.equal((await refusal(empty, [{ kind: 'append', tab: 'Health', cells: { Conditions: 'Frost' } }])).reason, 'The `Health` tab has no headers yet; set the tab up in the spreadsheet first.');
  const reasonOf = async (edit) => (await refusal(inventedTabs(), [edit])).reason;
  assert.equal(await reasonOf({ kind: 'set', tab: 'Work', rowNumber: 2, header: 'Colour', value: 'Blue' }), 'The `Work` tab has no `Colour` column.');
  assert.equal(await reasonOf({ kind: 'set', tab: 'Chores', rowNumber: 2, header: 'Block', value: 'Dawn' }), 'The slab has no `Chores` tab.');
  const withNotes = inventedTabs();
  withNotes.push({ tab: 'Notes', rows: [['Item'], ['Milk']] });
  assert.equal((await refusal(withNotes, [{ kind: 'set', tab: 'Notes', rowNumber: 2, header: 'Item', value: 'Tea' }])).reason, 'The slab has no `Notes` tab.', 'a sheet that is none of the ten is no tab');
  assert.equal(await reasonOf({ kind: 'set', tab: 'Work', rowNumber: 1, header: 'Block', value: 'Dawn' }), 'Row 1 of the `Work` tab is not one of its rows.');
  assert.equal(await reasonOf({ kind: 'remove', tab: 'Work', rowNumber: 0 }), 'Row 0 of the `Work` tab is not one of its rows.');
  assert.equal(await reasonOf({ kind: 'append', tab: 'Work', cells: { Block: ' ' } }), 'A row added to the `Work` tab needs something in it.');
  await assert.rejects(() => patchSlab(buildSlabFile(inventedTabs()), [{ kind: 'rename', tab: 'Work' }]), /does not know the edit/);
});

test('a column kept to the slab cannot be written by its header', async () => {
  const tabs = inventedTabs();
  rowsOf(tabs, 'Work')[0].push('000 Private');
  assert.equal((await refusal(tabs, [{ kind: 'set', tab: 'Work', rowNumber: 2, header: '000 Private', value: 'x' }])).reason, 'The `Work` tab has no `000 Private` column.');
});

// ----- the archive -----

test('every entry a patch does not change goes back byte for byte, under the name it had', async () => {
  const bytes = buildSlabFile(inventedTabs(), { streamed: true, localExtraBytes: 7, mixedCaseParts: true, sheetsExtras: true });
  const result = await patchSlab(bytes, [{ kind: 'set', tab: 'Work', rowNumber: 2, header: 'Block', value: 'Dawn' }]);
  assert.equal(result.ok, true, result.reason);
  const before = openZip(bytes).entries();
  const after = openZip(result.bytes).entries();
  assert.deepEqual(after.map((entry) => entry.name), before.map((entry) => entry.name));
  assert.equal(before.some((entry) => entry.name.startsWith('xl/Worksheets/Sheet')), true);
  const changed = [];
  for (const [index, entry] of before.entries()) {
    if (Buffer.compare(Buffer.from(entry.compressedBytes), Buffer.from(after[index].compressedBytes)) !== 0) changed.push(entry.name);
    else assert.equal(after[index].checksum, entry.checksum);
    assert.equal(after[index].flags & 0x0008, 0, 'the sizes are in the header, not after the data');
    assert.equal(after[index].flags & 0x0800, 0x0800);
  }
  assert.deepEqual(changed, ['xl/Worksheets/Sheet7.xml'], 'the Work tab\'s sheet and no other');
  assert.equal((await readSlab(result.bytes)).ok, true);
});

test('a written archive is read back, and its checksum is the one a zip keeps', async () => {
  const text = new TextEncoder().encode('a part of a spreadsheet, '.repeat(40));
  assert.equal(checksumOf(text), crc32(text));
  const archive = openZip(await writeZip([{ name: 'xl/One.xml', content: text }, { name: 'two.xml', content: new Uint8Array() }]));
  assert.deepEqual(archive.entries().map((entry) => [entry.name, entry.uncompressedSize, entry.checksum]), [['xl/One.xml', text.byteLength, crc32(text)], ['two.xml', 0, 0]]);
  assert.deepEqual(await archive.read('xl/one.xml'), text);
  assert.equal(archive.entries()[0].compressedBytes.byteLength < text.byteLength, true, 'a new entry is deflated');
});
