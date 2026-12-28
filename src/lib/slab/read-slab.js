// Reading a Fort Knight slab: the bytes of an .xlsx in, its ten tabs as plain rows out, or one sentence
// saying why not.
//
// Everything happens in the visitor's browser. Nothing here makes a request, and the working set's
// docs/fort-knight.md holds the rule that nothing may: a slab is a household's schedule.
//
// A refusal is one plain sentence naming the tab and the cell, because the person reading it is a
// Champion with a spreadsheet open, not a developer. The reader refuses rather than repairs: a slab it
// quietly corrected would produce a keep that disagrees with the spreadsheet the fort is looking at.
//
// A tab's columns are the fort's own, but for the ones the contract requires: those must be there under
// their exact headers, in any column. What comes out is keyed by each header's name, trimmed and without
// its mark, so a stray space after a header in the spreadsheet does not reach a stone.
import { DAYS_IN_A_FORTNIGHT, FORMER_OFF_SCREEN_MARK, INSPECTION_HEADER, KEEP_TYPES, KEEP_TYPES_LOOKED_AFTER, MOST_BLOCKS_IN_A_DAY, MOST_CHARACTERS_IN_A_CODE, OFF_SCREEN_MARK, RULES_ROW_WORDS, SHARED_MARK, SLAB_ONLY_PREFIX, SLAB_TABS, WEEKDAYS, HEADERS_THE_SITE_READS } from "./contract.js";
import { cellName } from "./cell-names.js";
import { DEFAULT_FORT_NAME } from "./fort-name.js";
import { normalizeName, peopleNamed } from "./normalize.js";
import { ROW_FORMULAS, ROW_IS_FIXED, ROW_NUMBER } from "./row-facts.js";
import { SlabRefusal } from "./refusal.js";
import { FormulaError, readWorkbook } from "./xlsx.js";

export { ROW_NUMBER };

function quoted(names) {
  return names.map((name) => `\`${name}\``).join(", ");
}

/** A sheet's rows with every text cell trimmed and every cell left blank by that dropped. */
function trimmedRows(sheet) {
  const rows = [];
  for (const row of sheet.rows) {
    const cells = new Map();
    for (const [column, value] of row.cells) {
      const trimmed = typeof value === "string" ? value.trim() : value;
      if (trimmed !== "") cells.set(column, trimmed);
    }
    if (cells.size > 0) rows.push({ number: row.number, cells, formulaColumns: row.formulaColumns ?? new Set() });
  }
  return rows;
}

/** Whether a tab's name or a header says the fort keeps it to the slab. */
function isSlabOnly(written) {
  return String(written).trimStart().startsWith(SLAB_ONLY_PREFIX);
}

/** `text` without the marks for every keep that end it, and whether it had any. */
function withoutSharedMarks(text) {
  let name = text.trimEnd();
  while (name.endsWith(SHARED_MARK)) name = name.slice(0, -SHARED_MARK.length).trimEnd();
  return { name, isShared: name !== text.trimEnd() };
}

/** A header's name: a fort marks a header to keep that column off the screen, and the mark is on the
 *  column, never part of its name. */
function withoutStars(header) {
  return header.replaceAll(OFF_SCREEN_MARK, "").trim();
}

function listed(names) {
  const said = names.map((name) => `\`${name}\``);
  return said.length < 2 ? said.join("") : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`;
}

/** Refuse a header that carries the mark the site read before this one. Left alone it would be a
 *  column of that very name, shown on the screen its fort meant to keep it off. */
function refuseTheFormerMark(tab, cellAt, written) {
  // The mark for every keep may follow it: `Shirt*@` still carries the former mark.
  const marked = withoutSharedMarks(written).name;
  const isMarked = marked.endsWith(FORMER_OFF_SCREEN_MARK) || marked.startsWith(FORMER_OFF_SCREEN_MARK);
  if (!isMarked) return;
  const name = marked.replaceAll(FORMER_OFF_SCREEN_MARK, "").trim();
  const sharedMark = marked === written.trimEnd() ? "" : SHARED_MARK;
  const readByTheSite = (HEADERS_THE_SITE_READS[tab] ?? []).map(normalizeName);
  throw new SlabRefusal(
    readByTheSite.includes(normalizeName(name))
      ? `Cell ${cellAt} of the \`${tab}\` tab says \`${written}\`. Remove the \`${FORMER_OFF_SCREEN_MARK}\`: the site reads that column, so it cannot be kept off the screen.`
      : `Cell ${cellAt} of the \`${tab}\` tab says \`${written}\`. The mark that keeps a column off the screen is now \`${OFF_SCREEN_MARK}\`: write \`${name}${OFF_SCREEN_MARK}${sharedMark}\`.`,
  );
}

/** Whether a header keeps its column to the slab. The mark that keeps a column off the screen may stand
 *  before the name, as it may after it. */
function isSlabOnlyHeader(value) {
  return !(value instanceof FormulaError) && (isSlabOnly(value) || isSlabOnly(withoutStars(String(value))));
}

function ruleOfCell(value) {
  if (typeof value !== "string") return undefined;
  const words = value.trim().replace(/\s+/g, " ").toLowerCase();
  // hasOwn: a cell is the fort's own text, and `constructor` is text too.
  return Object.hasOwn(RULES_ROW_WORDS, words) ? RULES_ROW_WORDS[words] : undefined;
}

/** What a tab's rules row says, as a map from column to rule, or an empty map when the row under the
 *  headers is not one. The very next row is a rules row when any cell of it is one of the rules' words.
 *  Then every cell of it must be, and stand under a header, or the slab is refused: a rules row with a
 *  slip in it, read as a row of the fort's own, would drop every rule the tab has without a word. A
 *  cell in a column the header keeps to the slab is not looked at. */
function rulesOfRow(tab, headerRow, row) {
  const ruleOf = new Map();
  if (row === undefined || row.number !== headerRow.number + 1) return ruleOf;
  const read = [...row.cells].filter(([column]) => !isSlabOnlyHeader(headerRow.cells.get(column) ?? ""));
  if (!read.some(([, value]) => ruleOfCell(value) !== undefined)) return ruleOf;
  for (const [column, value] of read) {
    const rule = ruleOfCell(value);
    const cellAt = cellName(column, row.number);
    if (rule === undefined) {
      throw new SlabRefusal(`Row ${row.number} of the \`${tab}\` tab is a rules row, and cell ${cellAt} is not one of its rules. A rules row says \`Slab only\`, \`Off screen\`, \`Every keep\` or \`Off screen and every keep\` under a column and nothing else.`);
    }
    if (!headerRow.cells.has(column)) {
      throw new SlabRefusal(`Cell ${cellAt} of the \`${tab}\` tab is a rule for a column with no header; write a header in cell ${cellName(column, headerRow.number)} or clear the cell.`);
    }
    ruleOf.set(column, rule);
  }
  return ruleOf;
}

/** The columns of a tab from its header row, as a map from each header's name to its column, in the
 *  slab's order. A header is whatever the fort wrote, but for the required ones, which must be there
 *  exactly. Every header the fort starred is added to `starredHeaders`, by its name, and every header
 *  it marked for every keep to `sharedHeaders`. A column the fort keeps to the slab is left out, and added to `slabOnlyColumns`.
 *  `ruleOf` maps a column to what the tab's rules row says of it, which counts as a mark on its header does. */
function readHeaders(contract, headerRow, starredHeaders, sharedHeaders, slabOnlyColumns, ruleOf) {
  const { tab } = contract;
  const columnOf = new Map();
  const cellOfName = new Map();
  for (const [column, value] of [...headerRow.cells].sort(([first], [second]) => first - second)) {
    const rule = ruleOf.get(column) ?? {};
    if (rule.slabOnly || isSlabOnlyHeader(value)) {
      slabOnlyColumns.add(column);
      continue;
    }
    if (value instanceof FormulaError) throw value.refusal();
    const written = String(value);
    const cellAt = cellName(column, headerRow.number);
    refuseTheFormerMark(tab, cellAt, written);
    const unstarred = withoutStars(written);
    const marked = withoutSharedMarks(unstarred);
    const { name } = marked;
    const isShared = marked.isShared || rule.everyKeep === true;
    if (name === "") {
      throw new SlabRefusal(`Cell ${cellAt} of the \`${tab}\` tab is a mark with no header; write the column's name before the \`${marked.isShared ? SHARED_MARK : OFF_SCREEN_MARK}\`.`);
    }
    if (isShared) sharedHeaders.push(name);
    const earlier = cellOfName.get(normalizeName(name));
    if (earlier !== undefined) {
      throw new SlabRefusal(`The \`${tab}\` tab has two columns headed \`${name}\`, in cells ${earlier} and ${cellAt}; give each column its own header.`);
    }
    cellOfName.set(normalizeName(name), cellAt);
    if (unstarred !== written || rule.offScreen) {
      if ((HEADERS_THE_SITE_READS[tab] ?? []).includes(name)) {
        throw new SlabRefusal(unstarred === written
          ? `The rules row of the \`${tab}\` tab keeps the \`${name}\` column off the screen, which it cannot be: the site reads that column to build the fortnight and the keeps. Clear the cell under ${cellAt}.`
          : `Cell ${cellAt} of the \`${tab}\` tab marks the \`${name}\` column with \`${OFF_SCREEN_MARK}\`, which cannot be kept off the screen: the site reads that column to build the fortnight and the keeps. Remove the mark.`,
        );
      }
      starredHeaders.push(name);
    }
    columnOf.set(name, column);
  }
  for (const header of [...contract.required, ...contract.readWhenPresent]) {
    if (columnOf.has(header)) continue;
    // A header that is the site's but for its letter case or spacing would be read as a column of the
    // fort's own, and the page would quietly do without what it says.
    const almost = cellOfName.get(normalizeName(header));
    if (almost === undefined && !contract.required.includes(header)) continue;
    throw new SlabRefusal(
      almost !== undefined
        ? `Cell ${almost} of the \`${tab}\` tab must say \`${header}\` exactly: the site reads that column by its header.`
        : `The \`${tab}\` tab has no \`${header}\` column. It needs ${contract.required.length === 1 ? `a column headed ${listed(contract.required)}` : `columns headed ${listed(contract.required)}, in any order`}; every other column is yours.`,
    );
  }
  return columnOf;
}

/** One tab as `{ rows, columnOf }`. `rows` are its data rows, each an object keyed by the tab's headers
 *  in the slab's order, with null for a blank cell, and carrying its spreadsheet row number under
 *  ROW_NUMBER for the checks that follow. `columnOf` maps each header to its column. */
function readTab(contract, sheet, starredHeaders, sharedHeaders) {
  const rows = trimmedRows(sheet);
  if (rows.length === 0) return { rows: [], columnOf: new Map(), headerRowNumber: null, rulesRowNumber: null };
  const [headerRow, ...dataRows] = rows;

  // A category that outgrew its tab leaves one cell behind: the file name of its own slab, in A1. That
  // is looked for before the headers are, or the person would be told a column is missing. A lone cell
  // is told from a header by being a file's name, since a header may now be any text.
  const onlyCell = rows.length === 1 && headerRow.number === 1 && headerRow.cells.size === 1 ? headerRow.cells.get(1) : undefined;
  if (typeof onlyCell === "string" && /\.xlsx$/i.test(onlyCell)) {
    throw new SlabRefusal(
      `The \`${contract.tab}\` tab points at a category slab (${onlyCell}), and category slabs are not accepted yet; put that category's rows on the tab itself.`,
    );
  }

  const ruleOf = rulesOfRow(contract.tab, headerRow, dataRows[0]);
  if (ruleOf.size > 0) dataRows.shift();
  const slabOnlyColumns = new Set();
  const columnOf = readHeaders(contract, headerRow, starredHeaders, sharedHeaders, slabOnlyColumns, ruleOf);
  const headedColumns = new Set(columnOf.values());
  // A row written only in the columns kept to the slab is no row of the tab.
  const readRows = dataRows.filter((row) => [...row.cells.keys()].some((column) => !slabOnlyColumns.has(column)));
  for (const row of readRows) {
    for (const [column, value] of row.cells) {
      if (slabOnlyColumns.has(column)) continue;
      if (value instanceof FormulaError) throw value.refusal();
      if (!headedColumns.has(column)) {
        throw new SlabRefusal(
          `Cell ${cellName(column, row.number)} of the \`${contract.tab}\` tab is in a column with no header; write a header in cell ${cellName(column, headerRow.number)} or clear the cell.`,
        );
      }
    }
  }

  return {
    columnOf,
    headerRowNumber: headerRow.number,
    rulesRowNumber: ruleOf.size > 0 ? headerRow.number + 1 : null,
    rows: readRows.map((row) => {
      // fromEntries and not assignment: a header is the fort's own text, and `__proto__` is text too.
      const record = Object.fromEntries([...columnOf].map(([header, column]) => [header, row.cells.get(column) ?? null]));
      record[ROW_NUMBER] = row.number;
      record[ROW_FORMULAS] = [...columnOf].filter(([, column]) => row.formulaColumns.has(column)).map(([header]) => header);
      record[ROW_IS_FIXED] = row.formulaColumns.size > 0;
      return record;
    }),
  };
}

/** Turn every `Day Key` of a tab into a whole number from 1 to 14, or refuse the cell. */
function checkDayKeys(contract, { rows, columnOf }) {
  const column = columnOf.get("Day Key");
  for (const row of rows) {
    const written = row["Day Key"];
    const dayNumber = typeof written === "string" && /^\d+$/.test(written) ? Number(written) : written;
    if (!Number.isInteger(dayNumber) || dayNumber < 1 || dayNumber > DAYS_IN_A_FORTNIGHT) {
      throw new SlabRefusal(
        `Cell ${cellName(column, row[ROW_NUMBER])} of the \`${contract.tab}\` tab must be a day key, a whole number from 1 to ${DAYS_IN_A_FORTNIGHT}${written === null ? ", and it is blank" : `, and it says \`${written}\``}.`,
      );
    }
    row["Day Key"] = dayNumber;
  }
}

/** A tab with any rows must lay out the whole fortnight: days 1 to 14 once each, in any row order, with
 *  full weekday names that run on from day 1. Only a completely empty tab gets a default. */
function checkOperations({ rows, columnOf }) {
  if (rows.length === 0) return;
  const weekdayColumn = columnOf.get("Weekday");
  const rowOfDay = new Map();
  for (const row of rows) {
    if (rowOfDay.has(row["Day Key"])) {
      throw new SlabRefusal(`The \`Operations\` tab has day ${row["Day Key"]} twice, in rows ${rowOfDay.get(row["Day Key"])[ROW_NUMBER]} and ${row[ROW_NUMBER]}.`);
    }
    rowOfDay.set(row["Day Key"], row);
    const weekday = WEEKDAYS.find((name) => normalizeName(name) === normalizeName(row.Weekday));
    if (!weekday) {
      throw new SlabRefusal(
        `Cell ${cellName(weekdayColumn, row[ROW_NUMBER])} of the \`Operations\` tab must be a weekday written in full, such as Sunday${row.Weekday === null ? ", and it is blank" : `, and it says \`${row.Weekday}\``}.`,
      );
    }
    row.Weekday = weekday;
  }
  for (let dayNumber = 1; dayNumber <= DAYS_IN_A_FORTNIGHT; dayNumber += 1) {
    if (!rowOfDay.has(dayNumber)) {
      throw new SlabRefusal(`The \`Operations\` tab has no row for day ${dayNumber}; it needs days 1 to ${DAYS_IN_A_FORTNIGHT}, once each.`);
    }
  }
  const startIndex = WEEKDAYS.indexOf(rowOfDay.get(1).Weekday);
  for (let dayNumber = 2; dayNumber <= DAYS_IN_A_FORTNIGHT; dayNumber += 1) {
    const row = rowOfDay.get(dayNumber);
    const expected = WEEKDAYS[(startIndex + dayNumber - 1) % WEEKDAYS.length];
    if (row.Weekday !== expected) {
      throw new SlabRefusal(
        `Cell ${cellName(weekdayColumn, row[ROW_NUMBER])} of the \`Operations\` tab says ${row.Weekday} for day ${dayNumber}; counting on from day 1, a ${rowOfDay.get(1).Weekday}, it must be ${expected}.`,
      );
    }
  }
}

/** The people of the fort by normalized `Code`, after checking the rows that name them. */
function checkPeople({ rows, columnOf }) {
  const codeColumn = columnOf.get("Code");
  const keepColumn = columnOf.get("Keep");
  const people = new Map();
  const champions = [];
  for (const row of rows) {
    if (row.Code === null) {
      throw new SlabRefusal(`Cell ${cellName(codeColumn, row[ROW_NUMBER])} of the \`Friends&Family\` tab is blank; every row needs a \`Code\`.`);
    }
    const code = String(row.Code);
    // Counted in code points, so a letter with an accent typed as one is one, and so is a plain emoji.
    if ([...code.trim()].length > MOST_CHARACTERS_IN_A_CODE) {
      throw new SlabRefusal(`Cell ${cellName(codeColumn, row[ROW_NUMBER])} of the \`Friends&Family\` tab says \`${code}\`; a \`Code\` is one to ${MOST_CHARACTERS_IN_A_CODE} characters.`);
    }
    const earlier = people.get(normalizeName(code));
    if (earlier) {
      throw new SlabRefusal(`The \`Friends&Family\` tab names \`${code}\` twice, in rows ${earlier[ROW_NUMBER]} and ${row[ROW_NUMBER]}; each \`Code\` must be different.`);
    }
    people.set(normalizeName(code), row);

    if (row.Keep !== null) {
      const keepType = KEEP_TYPES.find((type) => normalizeName(type) === normalizeName(row.Keep));
      if (!keepType) {
        throw new SlabRefusal(
          `Cell ${cellName(keepColumn, row[ROW_NUMBER])} of the \`Friends&Family\` tab says \`${row.Keep}\`; a \`Keep\` cell must be Champion, Knight, Royal or Guest, or blank.`,
        );
      }
      row.Keep = keepType;
      if (keepType === "Champion") champions.push(row);
    }
  }
  // An empty tab names nobody, and a fort with nobody named still has a slab worth reading: the
  // Champion's fort is then simply nobody's by name. The rule is about a tab that does name people.
  if (rows.length > 0 && champions.length !== 1) {
    throw new SlabRefusal(
      champions.length === 0
        ? "The `Friends&Family` tab names no Champion; exactly one row's `Keep` cell must say Champion."
        : `The \`Friends&Family\` tab names ${champions.length} Champions, in rows ${champions.map((row) => row[ROW_NUMBER]).join(" and ")}; exactly one row's \`Keep\` cell must say Champion.`,
    );
  }
  return people;
}

/** A `Responsibility` cell says who that person looks after: the codes of royals and guests, or the
 *  fort's name for every one of them, or nothing. */
function checkResponsibilities({ rows, columnOf }, fortName) {
  const column = columnOf.get("Responsibility");
  const lookedAfter = new Set(rows.filter((row) => KEEP_TYPES_LOOKED_AFTER.includes(row.Keep)).map((row) => normalizeName(row.Code)));
  for (const row of rows) {
    const written = row.Responsibility;
    if (written === null || peopleNamed(written, lookedAfter) !== null || normalizeName(written) === normalizeName(fortName)) continue;
    throw new SlabRefusal(
      `Cell ${cellName(column, row[ROW_NUMBER])} of the \`Friends&Family\` tab says \`${written}\`; a \`Responsibility\` cell must be blank, or name the \`Code\` of a Royal or a Guest, or several joined by \`&\`, or say the fort's name, which is the slab's file name: \`${fortName}\`.`,
    );
  }
}

/** A `Category` cell names one of the ten categories, or one or more of the fort's people joined by
 *  `&`, and nothing else. */
function checkCategoryCells(contract, { rows, columnOf }, people) {
  const column = columnOf.get("Category");
  const categories = new Set(SLAB_TABS.map((tab) => normalizeName(tab.category)));
  const codes = new Set(people.keys());
  for (const row of rows) {
    const written = row.Category;
    if (written === null || !(categories.has(normalizeName(written)) || peopleNamed(written, codes) !== null)) {
      throw new SlabRefusal(
        `Cell ${cellName(column, row[ROW_NUMBER])} of the \`${contract.tab}\` tab must name one of the ten categories, or a \`Code\` from the \`Friends&Family\` tab, or several codes joined by \`&\`${written === null ? ", and it is blank" : `, and it says \`${written}\``}.`,
      );
    }
  }
}

/** The same room may not go by two names. A room is named on the `Cleaning` tab and inspected on the
 *  `Operations` tab; two spellings that differ only in letter case or spacing are one room named twice,
 *  and an inspection of a room `Cleaning` does not list is a second name for some room it does. */
function checkRooms(tabs) {
  const spellings = new Map();
  const noteRoom = (tab, row, written) => {
    const earlier = spellings.get(normalizeName(written));
    if (earlier && earlier.written !== written) {
      throw new SlabRefusal(
        `The same room is written two ways: \`${earlier.written}\` in row ${earlier[ROW_NUMBER]} of the \`${earlier.tab}\` tab and \`${written}\` in row ${row[ROW_NUMBER]} of the \`${tab}\` tab; use one spelling.`,
      );
    }
    if (!earlier) spellings.set(normalizeName(written), { tab, [ROW_NUMBER]: row[ROW_NUMBER], written });
  };

  const cleaningRooms = new Set();
  for (const row of tabs.Cleaning) {
    if (row.Room === null) continue;
    noteRoom("Cleaning", row, String(row.Room));
    cleaningRooms.add(normalizeName(row.Room));
  }
  for (const row of tabs.Operations) {
    // A fort whose days have no inspection column inspects nothing.
    const inspected = row[INSPECTION_HEADER] ?? null;
    if (inspected === null) continue;
    const room = String(inspected);
    noteRoom("Operations", row, room);
    if (tabs.Cleaning.length > 0 && !cleaningRooms.has(normalizeName(room))) {
      throw new SlabRefusal(
        `Row ${row[ROW_NUMBER]} of the \`Operations\` tab inspects \`${room}\`, which is not a \`Room\` on the \`Cleaning\` tab; use the room's name from that tab.`,
      );
    }
  }
}

/** The marks a sheet's name ends with, in whatever order the fort wrote them. */
function marksOfSheet(sheet) {
  let name = sheet.name;
  const marks = [];
  while (name.endsWith(OFF_SCREEN_MARK) || name.endsWith(SHARED_MARK)) {
    marks.push(name.at(-1));
    name = name.slice(0, -1).trimEnd();
  }
  return { name, marks };
}

/** A sheet's name as the contract has its tab: a fort ends a tab's name with a mark to keep the whole
 *  tab off the screen or to give it to every keep, and a mark is on the tab, never part of its name. */
function tabOfSheet(sheet) {
  return marksOfSheet(sheet).name;
}

/** The sheets the site reads: every one but those the fort keeps to the slab. */
function sheetsRead(workbook) {
  return workbook.sheets.filter((sheet) => !isSlabOnly(sheet.name));
}

function checkTabNames(workbook) {
  const expected = SLAB_TABS.map((contract) => contract.tab);
  const sheets = sheetsRead(workbook);
  const found = sheets.map(tabOfSheet);
  const missing = expected.filter((tab) => !found.includes(tab));
  const extra = found.filter((tab) => !expected.includes(tab));
  const formerlyMarked = missing.find((tab) => sheets.some((sheet) => {
    const { name } = marksOfSheet(sheet);
    return name.endsWith(FORMER_OFF_SCREEN_MARK) && marksOfSheet({ name: name.slice(0, -1).trimEnd() }).name === tab;
  }));
  if (formerlyMarked !== undefined) {
    throw new SlabRefusal(`The slab has a tab named \`${formerlyMarked}${FORMER_OFF_SCREEN_MARK}\`. The mark that keeps a tab off the screen is now \`${OFF_SCREEN_MARK}\`: name it \`${formerlyMarked}${OFF_SCREEN_MARK}\`.`);
  }
  // Without this the fort is told a tab is missing while looking straight at it.
  for (const sheet of workbook.sheets.filter((candidate) => isSlabOnly(candidate.name))) {
    const tab = tabOfSheet({ name: sheet.name.trim().slice(SLAB_ONLY_PREFIX.length).trim() });
    if (missing.includes(tab)) {
      throw new SlabRefusal(`The slab has a tab named \`${sheet.name}\`. A tab whose name starts with \`${SLAB_ONLY_PREFIX}\` is not read, and a slab needs its \`${tab}\` tab: remove the \`${SLAB_ONLY_PREFIX}\`.`);
    }
  }
  if (missing.length > 0) {
    throw new SlabRefusal(`The slab has no ${quoted(missing)} tab${missing.length === 1 ? "" : "s"}; a Fort Knight slab has ten tabs, one for each category.`);
  }
  if (extra.length > 0) {
    throw new SlabRefusal(`The slab has ${extra.length === 1 ? "a tab" : "tabs"} named ${quoted(extra)}; a Fort Knight slab has its ten category tabs and no other.`);
  }
  const twice = found.find((tab, index) => found.indexOf(tab) !== index);
  if (twice) throw new SlabRefusal(`The slab has two tabs named \`${twice}\`.`);
}

/** The sheet that is the contract's `tab`, among `sheets`, each `{ name }`: its name may end in the
 *  fort's marks, and a sheet the fort keeps to the slab is none of the ten. Undefined when none is. */
export function sheetOfTab(sheets, tab) {
  return sheets.filter((sheet) => !isSlabOnly(sheet.name)).find((candidate) => tabOfSheet(candidate) === tab);
}

/** How a tab is laid out, for the code that writes into it: `columnOf`, a map from each header the
 *  site reads to its column, and the rows its headers and its rules row are in, each null when the
 *  tab has none. `sheet` is `{ name, rows }` as xlsx.js reads one. Throws a SlabRefusal as readSlab
 *  would refuse the tab. */
export function layoutOfTab(tab, sheet) {
  const contract = SLAB_TABS.find((candidate) => candidate.tab === tab);
  const { columnOf, headerRowNumber, rulesRowNumber } = readTab(contract, sheet, [], []);
  return { columnOf, headerRowNumber, rulesRowNumber };
}

/** Read a Fort Knight slab from the bytes of an .xlsx file. Resolves `{ ok: true, tabs, headers, starred, starredTabs }`, where
 *  `headers` lists each tab's headers in the slab's order (a row's own keys cannot be trusted for that:
 *  a header that is a whole number sorts itself to the front of an object), and
 *  `tabs` has one array of rows for each of the ten tabs, in the contract's order, each row keyed by the
 *  tab's headers in the slab's order, with the row it came from under ROW_NUMBER, and `starred` lists, for each tab that has any,
 *  the headers the fort starred, and `starredTabs` the tabs whose own names it starred; `shared` and
 *  `sharedTabs` list the same way the headers and the tabs it marked for every keep; or
 *  `{ ok: false, reason }`, one sentence. `fortName` is the fort's name, which a `Responsibility` cell
 *  may say and which only the slab's file name gives. A row also carries, under the symbols of
 *  row-facts.js, the headers of its formula cells and whether it holds a formula in any column. */
export async function readSlab(bytes, fortName = DEFAULT_FORT_NAME) {
  try {
    const workbook = await readWorkbook(bytes, { isLeftUnread: isSlabOnly });
    checkTabNames(workbook);

    const tabs = {};
    const headers = {};
    const read = {};
    const contracts = {};
    const starred = {};
    const starredTabs = [];
    const shared = {};
    const sharedTabs = [];
    for (const contract of SLAB_TABS) {
      contracts[contract.tab] = contract;
      const starredHeaders = [];
      const sheet = sheetsRead(workbook).find((candidate) => tabOfSheet(candidate) === contract.tab);
      const { marks } = marksOfSheet(sheet);
      if (marks.includes(OFF_SCREEN_MARK)) starredTabs.push(contract.tab);
      if (marks.includes(SHARED_MARK)) sharedTabs.push(contract.tab);
      const sharedHeaders = [];
      read[contract.tab] = readTab(contract, sheet, starredHeaders, sharedHeaders);
      if (sharedHeaders.length > 0) shared[contract.tab] = sharedHeaders;
      tabs[contract.tab] = read[contract.tab].rows;
      headers[contract.tab] = [...read[contract.tab].columnOf.keys()];
      if (starredHeaders.length > 0) starred[contract.tab] = starredHeaders;
    }

    for (const tab of ["Operations", "Events", "Tasks"]) checkDayKeys(contracts[tab], read[tab]);
    checkOperations(read.Operations);
    const people = checkPeople(read["Friends&Family"]);
    checkResponsibilities(read["Friends&Family"], fortName);
    for (const tab of ["Events", "Tasks"]) checkCategoryCells(contracts[tab], read[tab], people);
    checkRooms(tabs);
    if (tabs.Work.length > MOST_BLOCKS_IN_A_DAY) {
      throw new SlabRefusal(`The \`Work\` tab has ${tabs.Work.length} blocks; a day has from 1 to ${MOST_BLOCKS_IN_A_DAY}.`);
    }
    return { ok: true, tabs, headers, starred, starredTabs, shared, sharedTabs };
  } catch (error) {
    if (error instanceof SlabRefusal) return { ok: false, reason: error.message };
    throw error;
  }
}
