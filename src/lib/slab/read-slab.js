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
// What comes out is keyed by the contract's header text, never the file's, so a stray space after a
// header in the spreadsheet does not reach a stone.
import { DAYS_IN_A_FORTNIGHT, FORMER_OFF_SCREEN_MARK, KEEP_TYPES, MOST_BLOCKS_IN_A_DAY, OFF_SCREEN_MARK, SLAB_TABS, WEEKDAYS, HEADERS_THE_SITE_READS } from "./contract.js";
import { normalizeName } from "./normalize.js";
import { SlabRefusal } from "./refusal.js";
import { readWorkbook } from "./xlsx.js";

const INSPECTION = "7:30 AM Inspection";

function columnLetters(column) {
  let letters = "";
  for (let remaining = column; remaining > 0; remaining = Math.floor((remaining - 1) / 26)) {
    letters = String.fromCharCode(65 + ((remaining - 1) % 26)) + letters;
  }
  return letters;
}

function cellName(column, rowNumber) {
  return `${columnLetters(column)}${rowNumber}`;
}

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
    if (cells.size > 0) rows.push({ number: row.number, cells });
  }
  return rows;
}

/** A header as the contract has it: a fort marks a header to keep that column off the screen, and the
 *  mark is on the column, never part of its name. */
function withoutStars(header) {
  return typeof header === "string" ? header.replaceAll(OFF_SCREEN_MARK, "").trim() : header;
}

/** What to tell a fort whose header would be right but for the mark the site read before this one. */
function formerMarkNote(found, header, tab) {
  if (typeof found !== "string" || found.replaceAll(FORMER_OFF_SCREEN_MARK, "").trim() !== header) return "";
  if ((HEADERS_THE_SITE_READS[tab] ?? []).includes(header)) return ` Remove the \`${FORMER_OFF_SCREEN_MARK}\`: the site reads that column, so it cannot be kept off the screen.`;
  return ` The mark that keeps a column off the screen is now \`${OFF_SCREEN_MARK}\`: write \`${header}${OFF_SCREEN_MARK}\`.`;
}

/** One tab's data rows, each an object keyed by the contract's headers with null for a blank cell, and
 *  carrying its spreadsheet row number under `rowNumber` for the checks that follow. Every header the
 *  fort starred is added to `starredHeaders`, by its contract name. */
function readTab(contract, sheet, starredHeaders) {
  const rows = trimmedRows(sheet);
  if (rows.length === 0) return [];
  const [headerRow, ...dataRows] = rows;

  // A category that outgrew its tab leaves one cell behind: the file name of its own slab, in A1. That
  // is looked for before the headers are, or the person would be told their header is wrong. Any other
  // lone cell is a damaged header row, and the header check below says which cell.
  const onlyCell = rows.length === 1 && headerRow.number === 1 && headerRow.cells.size === 1 ? headerRow.cells.get(1) : undefined;
  if (typeof onlyCell === "string" && withoutStars(onlyCell) !== contract.headers[0]) {
    throw new SlabRefusal(
      `The \`${contract.tab}\` tab points at a category slab (${onlyCell}), and category slabs are not accepted yet; put that category's rows on the tab itself.`,
    );
  }

  contract.headers.forEach((header, index) => {
    const found = headerRow.cells.get(index + 1);
    if (withoutStars(found) === header) {
      if (found === header) return;
      if ((HEADERS_THE_SITE_READS[contract.tab] ?? []).includes(header)) {
        throw new SlabRefusal(
          `Cell ${cellName(index + 1, headerRow.number)} of the \`${contract.tab}\` tab marks the \`${header}\` column with \`${OFF_SCREEN_MARK}\`, which cannot be kept off the screen: the site reads that column to build the fortnight and the keeps. Remove the mark.`,
        );
      }
      starredHeaders.push(header);
    } else {
      throw new SlabRefusal(
        `Cell ${cellName(index + 1, headerRow.number)} of the \`${contract.tab}\` tab must be the header \`${header}\`${found === undefined ? ", and it is blank" : `, and it says \`${found}\``}.${formerMarkNote(found, header, contract.tab)}`,
      );
    }
  });
  for (const row of rows) {
    for (const column of row.cells.keys()) {
      if (column > contract.headers.length) {
        throw new SlabRefusal(
          `Cell ${cellName(column, row.number)} of the \`${contract.tab}\` tab is outside its ${contract.headers.length} columns; move or clear it.`,
        );
      }
    }
  }

  return dataRows.map((row) => {
    const record = { rowNumber: row.number };
    contract.headers.forEach((header, index) => {
      record[header] = row.cells.get(index + 1) ?? null;
    });
    return record;
  });
}

function columnOfHeader(contract, header) {
  return contract.headers.indexOf(header) + 1;
}

/** Turn every `Day Key` of a tab into a whole number from 1 to 14, or refuse the cell. */
function checkDayKeys(contract, rows) {
  const column = columnOfHeader(contract, "Day Key");
  for (const row of rows) {
    const written = row["Day Key"];
    const dayNumber = typeof written === "string" && /^\d+$/.test(written) ? Number(written) : written;
    if (!Number.isInteger(dayNumber) || dayNumber < 1 || dayNumber > DAYS_IN_A_FORTNIGHT) {
      throw new SlabRefusal(
        `Cell ${cellName(column, row.rowNumber)} of the \`${contract.tab}\` tab must be a day key, a whole number from 1 to ${DAYS_IN_A_FORTNIGHT}${written === null ? ", and it is blank" : `, and it says \`${written}\``}.`,
      );
    }
    row["Day Key"] = dayNumber;
  }
}

/** A tab with any rows must lay out the whole fortnight: days 1 to 14 once each, in any row order, with
 *  full weekday names that run on from day 1. Only a completely empty tab gets a default. */
function checkOperations(contract, rows) {
  if (rows.length === 0) return;
  const weekdayColumn = columnOfHeader(contract, "Weekday");
  const rowOfDay = new Map();
  for (const row of rows) {
    if (rowOfDay.has(row["Day Key"])) {
      throw new SlabRefusal(`The \`Operations\` tab has day ${row["Day Key"]} twice, in rows ${rowOfDay.get(row["Day Key"]).rowNumber} and ${row.rowNumber}.`);
    }
    rowOfDay.set(row["Day Key"], row);
    const weekday = WEEKDAYS.find((name) => normalizeName(name) === normalizeName(row.Weekday));
    if (!weekday) {
      throw new SlabRefusal(
        `Cell ${cellName(weekdayColumn, row.rowNumber)} of the \`Operations\` tab must be a weekday written in full, such as Sunday${row.Weekday === null ? ", and it is blank" : `, and it says \`${row.Weekday}\``}.`,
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
        `Cell ${cellName(weekdayColumn, row.rowNumber)} of the \`Operations\` tab says ${row.Weekday} for day ${dayNumber}; counting on from day 1, a ${rowOfDay.get(1).Weekday}, it must be ${expected}.`,
      );
    }
  }
}

/** The people of the fort by normalized `Recipient`, after checking the rows that name them. */
function checkPeople(contract, rows) {
  const recipientColumn = columnOfHeader(contract, "Recipient");
  const keepColumn = columnOfHeader(contract, "Keep");
  const people = new Map();
  const champions = [];
  for (const row of rows) {
    if (row.Recipient === null) {
      throw new SlabRefusal(`Cell ${cellName(recipientColumn, row.rowNumber)} of the \`Friends&Family\` tab is blank; every row needs a \`Recipient\`.`);
    }
    const recipient = String(row.Recipient);
    const earlier = people.get(normalizeName(recipient));
    if (earlier) {
      throw new SlabRefusal(`The \`Friends&Family\` tab names \`${recipient}\` twice, in rows ${earlier.rowNumber} and ${row.rowNumber}; each \`Recipient\` must be different.`);
    }
    people.set(normalizeName(recipient), row);

    if (row.Keep !== null) {
      const keepType = KEEP_TYPES.find((type) => normalizeName(type) === normalizeName(row.Keep));
      if (!keepType) {
        throw new SlabRefusal(
          `Cell ${cellName(keepColumn, row.rowNumber)} of the \`Friends&Family\` tab says \`${row.Keep}\`; a \`Keep\` cell must be Champion, Knight, Royal or Guest, or blank.`,
        );
      }
      row.Keep = keepType;
      if (keepType === "Champion") champions.push(row);
    }
  }
  // An empty tab names nobody, and a fort with nobody named still has a slab worth reading: the
  // Champion's keep is then simply nobody's by name. The rule is about a tab that does name people.
  if (rows.length > 0 && champions.length !== 1) {
    throw new SlabRefusal(
      champions.length === 0
        ? "The `Friends&Family` tab names no Champion; exactly one row's `Keep` cell must say Champion."
        : `The \`Friends&Family\` tab names ${champions.length} Champions, in rows ${champions.map((row) => row.rowNumber).join(" and ")}; exactly one row's \`Keep\` cell must say Champion.`,
    );
  }
  return people;
}

/** A `Category` cell names one of the ten categories or one of the fort's people, and nothing else. */
function checkCategoryCells(contract, rows, people) {
  const column = columnOfHeader(contract, "Category");
  const categories = new Set(SLAB_TABS.map((tab) => normalizeName(tab.category)));
  for (const row of rows) {
    const written = row.Category;
    if (written === null || !(categories.has(normalizeName(written)) || people.has(normalizeName(written)))) {
      throw new SlabRefusal(
        `Cell ${cellName(column, row.rowNumber)} of the \`${contract.tab}\` tab must name one of the ten categories or a \`Recipient\` from the \`Friends&Family\` tab${written === null ? ", and it is blank" : `, and it says \`${written}\``}.`,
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
        `The same room is written two ways: \`${earlier.written}\` in row ${earlier.rowNumber} of the \`${earlier.tab}\` tab and \`${written}\` in row ${row.rowNumber} of the \`${tab}\` tab; use one spelling.`,
      );
    }
    if (!earlier) spellings.set(normalizeName(written), { tab, rowNumber: row.rowNumber, written });
  };

  const cleaningRooms = new Set();
  for (const row of tabs.Cleaning) {
    if (row.Room === null) continue;
    noteRoom("Cleaning", row, String(row.Room));
    cleaningRooms.add(normalizeName(row.Room));
  }
  for (const row of tabs.Operations) {
    if (row[INSPECTION] === null) continue;
    const room = String(row[INSPECTION]);
    noteRoom("Operations", row, room);
    if (tabs.Cleaning.length > 0 && !cleaningRooms.has(normalizeName(room))) {
      throw new SlabRefusal(
        `Row ${row.rowNumber} of the \`Operations\` tab inspects \`${room}\`, which is not a \`Room\` on the \`Cleaning\` tab; use the room's name from that tab.`,
      );
    }
  }
}

/** A sheet's name as the contract has its tab: a fort ends a tab's name with the mark to keep the whole
 *  tab off the screen, and the mark is on the tab, never part of its name. */
function tabOfSheet(sheet) {
  return sheet.name.endsWith(OFF_SCREEN_MARK) ? sheet.name.slice(0, -1).trimEnd() : sheet.name;
}

function checkTabNames(workbook) {
  const expected = SLAB_TABS.map((contract) => contract.tab);
  const found = workbook.sheets.map(tabOfSheet);
  const missing = expected.filter((tab) => !found.includes(tab));
  const extra = found.filter((tab) => !expected.includes(tab));
  const formerlyMarked = missing.find((tab) => workbook.sheets.some((sheet) => sheet.name.endsWith(FORMER_OFF_SCREEN_MARK) && sheet.name.slice(0, -1).trimEnd() === tab));
  if (formerlyMarked !== undefined) {
    throw new SlabRefusal(`The slab has a tab named \`${formerlyMarked}${FORMER_OFF_SCREEN_MARK}\`. The mark that keeps a tab off the screen is now \`${OFF_SCREEN_MARK}\`: name it \`${formerlyMarked}${OFF_SCREEN_MARK}\`.`);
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

/** Read a Fort Knight slab from the bytes of an .xlsx file. Resolves `{ ok: true, tabs, starred, starredTabs }`, where
 *  `tabs` has one array of rows for each of the ten tabs, in the contract's order, each row keyed by the
 *  contract's headers plus the `rowNumber` it came from, and `starred` lists, for each tab that has any,
 *  the headers the fort starred, and `starredTabs` the tabs whose own names it starred; or
 *  `{ ok: false, reason }`, one sentence. */
export async function readSlab(bytes) {
  try {
    const workbook = await readWorkbook(bytes);
    checkTabNames(workbook);

    const tabs = {};
    const contracts = {};
    const starred = {};
    const starredTabs = [];
    for (const contract of SLAB_TABS) {
      contracts[contract.tab] = contract;
      const starredHeaders = [];
      const sheet = workbook.sheets.find((candidate) => tabOfSheet(candidate) === contract.tab);
      if (sheet.name !== contract.tab) starredTabs.push(contract.tab);
      tabs[contract.tab] = readTab(contract, sheet, starredHeaders);
      if (starredHeaders.length > 0) starred[contract.tab] = starredHeaders;
    }

    for (const tab of ["Operations", "Events", "Tasks"]) checkDayKeys(contracts[tab], tabs[tab]);
    checkOperations(contracts.Operations, tabs.Operations);
    const people = checkPeople(contracts["Friends&Family"], tabs["Friends&Family"]);
    for (const tab of ["Events", "Tasks"]) checkCategoryCells(contracts[tab], tabs[tab], people);
    checkRooms(tabs);
    if (tabs.Work.length > MOST_BLOCKS_IN_A_DAY) {
      throw new SlabRefusal(`The \`Work\` tab has ${tabs.Work.length} blocks; a day has from 1 to ${MOST_BLOCKS_IN_A_DAY}.`);
    }
    return { ok: true, tabs, starred, starredTabs };
  } catch (error) {
    if (error instanceof SlabRefusal) return { ok: false, reason: error.message };
    throw error;
  }
}
