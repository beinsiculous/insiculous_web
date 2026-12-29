// Builds an .xlsx file in memory for the slab reader's tests, and an invented household's slab to put in it.
//
// Nothing spreadsheet-shaped is committed: `*.xlsx` is gitignored in this repository, because a slab is a
// real household's schedule and the surest way never to commit one is to have no place for one. So the
// tests build theirs. The household here is invented, and stays invented.
//
// The writer can produce each thing a real export does that a naive reader gets wrong, one option at a
// time, so every one of them has a test that fails without it: entries written as a stream (sizes after
// the data, as Google Sheets does), stored and deflated data, a local header whose extra field differs
// from the central directory's, shared and inline strings, strings split into runs, sheet paths that do
// not follow tab order or that step through "./", parts named in another letter case, prefixed tags, the
// 1904 date system, number formats of any shape, blank cells written as empty elements, rows that carry
// formatting but no value, rows written as one empty tag, cells that do not say their column, the
// validations, links and drawings an export carries beside its rows, and an archive comment.
import { crc32, deflateRawSync } from "node:zlib";
import { SLAB_TABS } from "../src/lib/slab/contract.js";

const MAIN_NAMESPACE = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONSHIPS_NAMESPACE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_RELATIONSHIPS = "http://schemas.openxmlformats.org/package/2006/relationships";
const MILLISECONDS_IN_A_DAY = 24 * 60 * 60 * 1000;

const DATE_FORMAT = "mmm d";
const DEFAULT_TIME_FORMAT = "h:mm\\ AM/PM";

// A bare ">" is legal in XML text and attribute values, and real writers leave it bare, so this does too:
// a reader that stops a tag at the first ">" it sees must be caught by these files.
function escapeXml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

function columnLetters(column) {
  let letters = "";
  for (let remaining = column; remaining > 0; remaining = Math.floor((remaining - 1) / 26)) {
    letters = String.fromCharCode(65 + ((remaining - 1) % 26)) + letters;
  }
  return letters;
}

function dateSerial(isoDate, date1904) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return (Date.UTC(year, month - 1, day) - epoch) / MILLISECONDS_IN_A_DAY;
}

function timeSerial(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return (hours * 60 + minutes) / (24 * 60);
}

/** A zip archive from `[name, text]` pairs. `streamed` writes each entry the way a streaming writer
 *  does: zeros in the local header and the real sizes in a data descriptor after the data. */
function zipArchive(files, { compression, streamed, localExtraBytes, archiveComment, nameOf = (name) => name }) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, text] of files) {
    const nameBytes = encoder.encode(nameOf(name));
    const content = encoder.encode(text);
    const data = compression === "stored" ? content : deflateRawSync(content);
    const checksum = crc32(content);
    const flags = streamed ? 0x0008 : 0;
    const method = compression === "stored" ? 0 : 8;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(streamed ? 0 : checksum, 14);
    local.writeUInt32LE(streamed ? 0 : data.length, 18);
    local.writeUInt32LE(streamed ? 0 : content.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(localExtraBytes, 28);
    const descriptor = Buffer.alloc(streamed ? 16 : 0);
    if (streamed) {
      descriptor.writeUInt32LE(0x08074b50, 0);
      descriptor.writeUInt32LE(checksum, 4);
      descriptor.writeUInt32LE(data.length, 8);
      descriptor.writeUInt32LE(content.length, 12);
    }
    const entry = Buffer.concat([local, nameBytes, Buffer.alloc(localExtraBytes), data, descriptor]);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);

    localParts.push(entry);
    offset += entry.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(archiveComment.length, 20);
  return new Uint8Array(Buffer.concat([...localParts, centralDirectory, end, archiveComment]));
}

/** Build an .xlsx file from `[{ tab, rows }]`, each row an array of cells. A cell is a string, a number,
 *  a boolean, null for blank, or one of: `{ time: "HH:MM" }`, `{ date: "YYYY-MM-DD" }`,
 *  `{ number, formatCode }` (a number shown through a number format of the test's choosing),
 *  `{ formula, text }` (a formula with its cached text), `{ arrayFormula, fills, number, formulaType }` (one
 *  formula that fills the range `fills`, written in this cell, with its cached number; an array
 *  formula unless `formulaType` says `dataTable`), `{ error: "#REF!" }`,
 *  `{ runs: [text, ...], phonetic }` (a string split into runs, with an optional phonetic guide),
 *  `{ blankWithFormat: formatCode }` (a cell that holds nothing and carries a number format).
 *
 *  Options, each off unless given: `compression` ("deflate" or "stored"), `streamed`, `localExtraBytes`,
 *  `strings` ("shared" or "inline"), `absoluteTargets`, `dotTargets`, `reversedSheetFiles`, `tagPrefix`,
 *  `date1904`, `timeFormatCode`, `emptyElementBlanks` (write a blank cell as an element with no value
 *  instead of leaving it out), `formattedBlankRows` (how many value-less rows to append to every
 *  sheet, each with a `spans` hint), `emptyRows` (how many rows written as one empty tag to append
 *  after those), `cellsWithoutReferences` (no cell says its column, so a blank is written as an empty
 *  element to hold its place; `"some"` for column B's alone), `sheetsExtras` (every sheet carries a validation, a hyperlink on each of
 *  `linkedCells` and a drawing after its rows, and the workbook part an extension list after its sheets, as an export
 *  from Google Sheets does), `mixedCaseParts` (the sheets' parts are named in another letter case than
 *  the relationships name them), `sharedStringsFile` and `stylesFile` (those parts' names),
 *  `archiveComment` (a Buffer). */
export function buildSlabFile(tabs, options = {}) {
  const {
    compression = "deflate", streamed = false, localExtraBytes = 0, strings = "shared",
    absoluteTargets = false, dotTargets = false, reversedSheetFiles = false, tagPrefix = "", date1904 = false,
    timeFormatCode = DEFAULT_TIME_FORMAT, emptyElementBlanks = false, formattedBlankRows = 0,
    sharedStringsFile = "sharedStrings.xml", stylesFile = "styles.xml", archiveComment = Buffer.alloc(0),
    emptyRows = 0, cellsWithoutReferences = false, sheetsExtras = false, mixedCaseParts = false, linkedCells = ["A1"],
  } = options;
  // Style 0 is General; every other style is a number format, added the first time a cell asks for it.
  const formatCodes = [];
  const styleFor = (formatCode) => {
    if (!formatCodes.includes(formatCode)) formatCodes.push(formatCode);
    return formatCodes.indexOf(formatCode) + 1;
  };
  const prefix = tagPrefix ? `${tagPrefix}:` : "";
  const sharedStrings = [];
  const sharedIndex = (itemXml) => sharedStrings.push(itemXml) - 1;
  const textItem = (text) => `<t xml:space="preserve">${escapeXml(text)}</t>`;

  function cellXml(cell, reference) {
    const hasNoReference = cellsWithoutReferences === true || (cellsWithoutReferences === "some" && reference.startsWith("B"));
    const place = hasNoReference ? "" : ` r="${reference}"`;
    const open = (attributes) => `<${prefix}c${place}${attributes}>`;
    const close = `</${prefix}c>`;
    const value = (text) => `<${prefix}v>${escapeXml(text)}</${prefix}v>`;
    if (cell === null || cell === undefined) {
      if (cellsWithoutReferences) return `<${prefix}c${place}/>`;
      if (!emptyElementBlanks) return "";
      // The three shapes a serializer gives a cell that holds nothing.
      return [open(' t="s"') + close, open(' t="s"') + `<${prefix}v/>` + close, open(' t="b"') + close][reference.length % 3];
    }
    if (typeof cell === "number") return open("") + value(cell) + close;
    if (typeof cell === "boolean") return open(' t="b"') + value(cell ? 1 : 0) + close;
    if (typeof cell === "string") {
      if (strings === "inline") return open(' t="inlineStr"') + `<${prefix}is>${textItem(cell).replace(/<(\/?)t/g, `<$1${prefix}t`)}</${prefix}is>` + close;
      return open(' t="s"') + value(sharedIndex(textItem(cell))) + close;
    }
    if (cell.blankWithFormat) return `<${prefix}c${place} s="${styleFor(cell.blankWithFormat)}"/>`;
    if (cell.time) return open(` s="${styleFor(timeFormatCode)}"`) + value(timeSerial(cell.time)) + close;
    if (cell.date) return open(` s="${styleFor(DATE_FORMAT)}"`) + value(dateSerial(cell.date, date1904)) + close;
    if (cell.formatCode) return open(` s="${styleFor(cell.formatCode)}"`) + value(cell.number) + close;
    if (cell.error) return open(' t="e"') + `<${prefix}f>A1/0</${prefix}f>` + value(cell.error) + close;
    if (cell.arrayFormula) return open("") + `<${prefix}f t="${cell.formulaType ?? "array"}" ref="${cell.fills}">${escapeXml(cell.arrayFormula)}</${prefix}f>` + value(cell.number) + close;
    if (cell.formula) return open(' t="str"') + `<${prefix}f>${escapeXml(cell.formula)}</${prefix}f>` + value(cell.text) + close;
    if (cell.runs) {
      const runs = cell.runs.map((run) => `<r><rPr><b/></rPr>${textItem(run)}</r>`).join("");
      const phonetic = cell.phonetic ? `<rPh sb="0" eb="1">${textItem(cell.phonetic)}</rPh>` : "";
      return open(' t="s"') + value(sharedIndex(runs + phonetic)) + close;
    }
    throw new Error(`slab_fixture: unknown cell ${JSON.stringify(cell)}`);
  }

  const sheetXmls = tabs.map(({ rows }) => {
    const rowXmls = rows.map((row, rowIndex) => {
      const cells = row.map((cell, columnIndex) => cellXml(cell, `${columnLetters(columnIndex + 1)}${rowIndex + 1}`)).join("");
      return cells ? `<${prefix}row r="${rowIndex + 1}">${cells}</${prefix}row>` : "";
    });
    for (let extra = 0; extra < formattedBlankRows; extra += 1) {
      const rowNumber = rows.length + extra + 1;
      rowXmls.push(`<${prefix}row r="${rowNumber}" spans="1:2"><${prefix}c r="A${rowNumber}" s="${styleFor(DATE_FORMAT)}"/><${prefix}c r="B${rowNumber}" s="0"/></${prefix}row>`);
    }
    for (let extra = 0; extra < emptyRows; extra += 1) {
      rowXmls.push(`<${prefix}row r="${rows.length + formattedBlankRows + extra + 1}" s="0" customFormat="1"/>`);
    }
    const namespace = tagPrefix ? `xmlns:${tagPrefix}="${MAIN_NAMESPACE}"` : `xmlns="${MAIN_NAMESPACE}"`;
    const extras = sheetsExtras
      ? `<${prefix}dataValidations count="1"><${prefix}dataValidation type="list" sqref="A2:A40"><${prefix}formula1>"Fixed,Flexible"</${prefix}formula1></${prefix}dataValidation></${prefix}dataValidations>`
        + `<${prefix}hyperlinks>${linkedCells.map((linked, index) => `<${prefix}hyperlink ref="${linked}" r:id="rId${index + 1}"/>`).join("")}</${prefix}hyperlinks><${prefix}drawing r:id="rId${linkedCells.length + 1}"/>`
      : "";
    return `<?xml version="1.0" encoding="UTF-8"?><${prefix}worksheet ${namespace} xmlns:r="${RELATIONSHIPS_NAMESPACE}"><${prefix}sheetData>${rowXmls.join("")}</${prefix}sheetData>${extras}</${prefix}worksheet>`;
  });

  // The file a sheet lives in is whatever the relationships part says. Reversing the numbering makes
  // "sheet1.xml" the LAST tab, which a reader that guesses paths from tab order gets wrong.
  const fileNumber = (index) => (reversedSheetFiles ? tabs.length - index : index + 1);
  const targetPrefix = absoluteTargets ? "/xl/" : dotTargets ? "./" : "";
  const target = (index) => `${targetPrefix}worksheets/sheet${fileNumber(index)}.xml`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${MAIN_NAMESPACE}" xmlns:r="${RELATIONSHIPS_NAMESPACE}">`
    + `<workbookPr${date1904 ? ' date1904="1"' : ""}/><sheets>`
    + tabs.map(({ tab }, index) => `<sheet name="${escapeXml(tab)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("")
    + `</sheets>${sheetsExtras ? '<extLst><ext uri="{00000000-0000-0000-0000-000000000000}"/></extLst>' : ""}</workbook>`;
  const workbookRelationships = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${PACKAGE_RELATIONSHIPS}">`
    + tabs.map((unused, index) => `<Relationship Id="rId${index + 1}" Type="${RELATIONSHIPS_NAMESPACE}/worksheet" Target="${target(index)}"/>`).join("")
    + `<Relationship Id="rIdStrings" Type="${RELATIONSHIPS_NAMESPACE}/sharedStrings" Target="${targetPrefix}${sharedStringsFile}"/>`
    + `<Relationship Id="rIdStyles" Type="${RELATIONSHIPS_NAMESPACE}/styles" Target="${targetPrefix}${stylesFile}"/>`
    + "</Relationships>";
  const stylesXml = `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="${MAIN_NAMESPACE}"><numFmts count="${formatCodes.length}">`
    + formatCodes.map((formatCode, index) => `<numFmt numFmtId="${164 + index}" formatCode="${escapeXml(formatCode)}"/>`).join("")
    + `</numFmts><cellXfs count="${formatCodes.length + 1}"><xf numFmtId="0"/>`
    + formatCodes.map((formatCode, index) => `<xf numFmtId="${164 + index}" applyNumberFormat="1"/>`).join("")
    + "</cellXfs></styleSheet>";
  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="${MAIN_NAMESPACE}">`
    + sharedStrings.map((item) => `<si>${item}</si>`).join("") + "</sst>";

  const files = [
    ["[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
    ["xl/workbook.xml", workbookXml],
    ["xl/_rels/workbook.xml.rels", workbookRelationships],
    [`xl/${stylesFile}`, stylesXml],
    [`xl/${sharedStringsFile}`, sharedStringsXml],
    ...sheetXmls.map((xml, index) => [`xl/worksheets/sheet${fileNumber(index)}.xml`, xml]),
  ];
  const nameOf = (name) => (mixedCaseParts ? name.replace("xl/worksheets/sheet", "xl/Worksheets/Sheet") : name);
  return zipArchive(files, { compression, streamed, localExtraBytes, archiveComment, nameOf });
}

const INVENTED_ROWS = {
  Cleaning: [
    ["Entry", "Career", "Hall"],
    ["Stove and counters", "Health", "Kitchen"],
    ["Bookshelves", "Knowledge", "Study"],
    ["Bath and basin", "Family", "Bathroom"],
  ],
  "Friends&Family": [
    ["RV", { date: "2026-11-02" }, "RV", "Champion", "M", "32", 9, "5 ft 6", "Leo", "Libra", "Warm autumn", 32, 30, null, "Classic", "Rectangle", "Prefers wool", "FortKnight"],
    ["JV", { date: "2026-11-02" }, "JV", "Knight", "S", null, 7, null, "Aries", null, "Cool summer", null, null, null, null, null, null],
    ["AV", { date: "2026-10-12" }, "AV", "Knight", "L", "34", null, null, null, null, "Deep winter", 34, 32, null, "Sporty", null, null],
    ["GF", { date: "2026-09-01" }, "GF", "Royal", null, null, null, null, "Pisces", null, "Soft summer", null, null, null, null, null, "Reads large print"],
    ["CR", { date: "2026-08-20" }, "CR", "Guest", null, null, null, null, null, null, "Light spring", null, null, null, null, null, null],
    ["BI", { date: "2026-07-04" }, "BI", null, null, null, null, null, null, null, "Golden", null, null, null, null, null, "The dog"],
  ],
  Health: [
    ["Heat above 30 degrees", "Water bottles before leaving"],
    ["Pollen count high", "Windows closed until evening"],
  ],
  Meals: [
    ["Winter", "Cabbage", "Carrot", "Leek", "Parsnip", "Apple", "Pear", "Orange", "Potato", "Lentils", "Thyme", "Roast with trimmings", "Mustard vinaigrette", "Leek and potato soup with cheese toasties", "Baked apples", "Trifle"],
    ["Summer", "Tomato", "Courgette", "Cucumber", "Sweetcorn", "Strawberry", "Peach", "Melon", "Rice", "Chickpeas", "Basil", "Garden barbecue", "Lemon and herb", "Gazpacho with a tomato sandwich and green salad", "Fruit salad", "Pavlova"],
  ],
  Operations: [
    [1, "Sunday", "TASK", "Prep", "Hall"],
    [2, "Monday", "MEAL", "Focus", "Kitchen"],
    [3, "Tuesday", "TASK", "Prep", "Study"],
    [4, "Wednesday", "MEAL", "Focus", "Bathroom"],
    [5, "Thursday", "TASK", "Prep", "Hall"],
    [6, "Friday", "MEAL", "Focus", "Kitchen"],
    [7, "Saturday", "TASK", "Prep", null],
    [8, "Sunday", "MEAL", "Prep", "Study"],
    [9, "Monday", "TASK", "Focus", "Bathroom"],
    [10, "Tuesday", "MEAL", "Prep", "Hall"],
    [11, "Wednesday", "TASK", "Focus", "Kitchen"],
    [12, "Thursday", "MEAL", "Prep", "Study"],
    [13, "Friday", "TASK", "Focus", "Bathroom"],
    [14, "Saturday", "MEAL", "Prep", null],
  ],
  "Spirituality&Development": [
    ["Winter", "On or after December 1", "December to February", "Midwinter", "Rest", "Letters to friends"],
    ["Summer", "On or after June 1", "June to August", "Midsummer", "Generosity", "Garden journal"],
  ],
  Work: [
    ["Early", "6:00 AM - 12:00 PM"],
    ["Midday", "12:00 PM - 5:00 PM"],
    ["Late", "5:00 PM - 10:00 PM"],
  ],
  Events: [
    [3, "Library story hour", { time: "10:00" }, { time: "11:00" }, "Fixed", { time: "09:30" }, null, null, "JV", "https://example.org/story-hour"],
    [9, "Boiler service", { time: "14:00" }, { time: "15:30" }, "Flexible", null, null, null, "Operations", null],
    [12, "Choir practice", { time: "19:00" }, { time: "20:30" }, "Fixed", { time: "18:40" }, null, null, "RV", null],
  ],
  Shopping: [
    [3, "Replaces something worn out"],
    [2, "Needed within the fortnight"],
    [1, "On sale this week"],
  ],
  Tasks: [
    [1, "Cleaning", "Hall", "Shake out the mats"],
    [2, "Meals", "Batch cooking", "Cook the lentil base"],
    [2, "JV", "School", "Pack the library bag"],
    [5, "AV", "Garden", "Water the tomatoes"],
    [8, "Operations", "Bins", "Recycling to the kerb"],
    [9, "JV", "Pets", "Brush Biscuit"],
    [13, "RV", "Letters", "Write to Grandma Fern"],
  ],
};

/** The invented household's columns, tab by tab: the ones the contract requires and its own beside them. */
export const INVENTED_HEADERS = Object.freeze({
  Cleaning: ["Area", "Bagua", "Room"],
  "Friends&Family": [
    "Code", "Date Verified", "Initials", "Keep", "Shirt", "Pants", "Shoe", "Height", "Sun-sign",
    "Venus-rising", "Physical Coloring", "Waist", "Inseam", "Bust", "Style", "Body Type", "Notes", "Responsibility",
  ],
  Health: ["Conditions", "Reminder"],
  Meals: [
    "Season", "Veg - Hero", "Veg - Secondary", "Veg - Tertiary", "Veg - Quaternary", "Fruit - Hero",
    "Fruit - Secondary", "Fruit - Tertiary", "Starch Hero", "Protein Hero", "Flavor Hero",
    "Special Occasion Meals", "Salad Dressings", "Soup - Sandwich - Salad on Cooking Saturdays",
    "Desserts", "Special Occasion Desserts",
  ],
  Operations: ["Day Key", "Weekday", "/MEAL/TASK/", "Day Type", "7:30 AM Inspection"],
  "Spirituality&Development": ["Season", "Season Start On The Sunday...", "Gregorian Equivalent", "Celebrated Heritage", "Bible Concept Focus", "Other Themes"],
  Work: ["Block", "Timeframe"],
  Events: [
    "Day Key", "Description", "Estimated Start", "Estimated End", "Flexibility", "Travel/Prep Complete",
    "Time Start", "Time Finished", "Category", "Link",
  ],
  Shopping: ["Points", "Requirements"],
  Tasks: ["Day Key", "Category", "Subject", "Description"],
});

/** An invented household's slab as `[{ tab, rows }]`, header rows included, in the contract's tab order.
 *  A fresh copy every call, so a test may change any cell of it. */
export function inventedTabs() {
  return SLAB_TABS.map((contract) => ({
    tab: contract.tab,
    rows: [[...INVENTED_HEADERS[contract.tab]], ...INVENTED_ROWS[contract.tab].map((row) => [...row])],
  }));
}

/** The headers of `Friends&Family` the invented household stars, and the one cell of them it shows anyway. */
export const INVENTED_STARRED_HEADERS = Object.freeze(["Shirt", "Pants", "Shoe", "Height", "Sun-sign", "Venus-rising", "Physical Coloring", "Waist", "Inseam", "Bust", "Style", "Body Type"]);
export const INVENTED_STARRED_CELL = Object.freeze({ person: "RV", header: "Sun-sign", written: "Leo!", shown: "Leo" });

/** inventedTabs with stars: the personal columns of `Friends&Family` are starred, to keep them off the
 *  screen, and one cell in them ends with a star, to show it anyway. */
export function inventedTabsWithStars() {
  const tabs = inventedTabs();
  const rows = rowsOf(tabs, "Friends&Family");
  const [headers] = rows;
  for (const header of INVENTED_STARRED_HEADERS) headers[headers.indexOf(header)] = `${header}!`;
  const shownRow = rows.find((row) => row[0] === INVENTED_STARRED_CELL.person);
  shownRow[headers.indexOf(`${INVENTED_STARRED_CELL.header}!`)] = INVENTED_STARRED_CELL.written;
  return tabs;
}

/** The code of the row `withAGuestsKeep` adds, and what its `Notes` cell says. */
export const INVENTED_GUESTS_KEEP = Object.freeze({ code: "GS", notes: "The spare key is with the neighbour" });

/** `tabs` with a `Name` column on `Friends&Family` and a row for the Guest's keep the fort hands out:
 *  `Name` and `Keep` both say Guest. Every other row is named by its code, so `CR` stays a guest
 *  whose file the fort received. Returns `tabs`. */
export function withAGuestsKeep(tabs) {
  const rows = rowsOf(tabs, "Friends&Family");
  const [headers] = rows;
  const columnCount = headers.length;
  const written = (header) => headers.findIndex((candidate) => candidate.replace(/[!@]+$/, "") === header);
  for (const row of rows.slice(1)) {
    while (row.length < columnCount) row.push(null);
    row.push(row[written("Code")]);
  }
  headers.push("Name");
  const guestsRow = Array.from({ length: columnCount }, () => null);
  guestsRow[written("Code")] = INVENTED_GUESTS_KEEP.code;
  guestsRow[written("Keep")] = "Guest";
  guestsRow[written("Shirt")] = "Any";
  guestsRow[written("Notes")] = INVENTED_GUESTS_KEEP.notes;
  guestsRow.push("GUEST");
  rows.push(guestsRow);
  return tabs;
}

/** The emojis the invented household gives its seasons, in the slab's order. */
export const INVENTED_SEASON_EMOJIS = Object.freeze(["❄️", "☀️"]);

/** inventedTabsWithStars with a column of the household's own on the seasons tab: an emoji for each
 *  season, which a wheel shows in place of its numbers. */
export function inventedTabsWithEmojis() {
  const tabs = inventedTabsWithStars();
  for (const [index, row] of rowsOf(tabs, "Spirituality&Development").entries()) row.push(index === 0 ? "Emoji" : INVENTED_SEASON_EMOJIS[index - 1]);
  return tabs;
}

/** inventedTabs laid out another way, as a fort may: the people on `Operations`, the days on
 *  `Health`, and the health reminders, which no type claims, on `Friends&Family`. */
export function inventedTabsMoved() {
  const tabs = inventedTabs();
  const [people, days, reminders] = ["Friends&Family", "Operations", "Health"].map((tab) => rowsOf(tabs, tab));
  tabs.find((entry) => entry.tab === "Operations").rows = people;
  tabs.find((entry) => entry.tab === "Health").rows = days;
  tabs.find((entry) => entry.tab === "Friends&Family").rows = reminders;
  return tabs;
}

/** inventedTabsMoved with the rest moved too, so that nothing a type holds is where its name suggests:
 *  the blocks on `Cleaning` and the rooms on `Work`, the season starts on `Shopping` and the
 *  shopping notes, which no type claims, on `Spirituality&Development`. */
export function inventedTabsAllMoved() {
  const tabs = inventedTabsMoved();
  const swap = (first, second) => {
    const [firstEntry, secondEntry] = [first, second].map((tab) => tabs.find((entry) => entry.tab === tab));
    [firstEntry.rows, secondEntry.rows] = [secondEntry.rows, firstEntry.rows];
  };
  swap("Cleaning", "Work");
  swap("Shopping", "Spirituality&Development");
  return tabs;
}

/** inventedTabs for a fort that names no blocks of the day and no rooms: both are a fort's to leave out. */
export function inventedTabsWithoutBlocksOrRooms() {
  const tabs = inventedTabs();
  rowsOf(tabs, "Work")[0].splice(0, 2, "Shift", "Hours");
  const [cleaningHeaders] = rowsOf(tabs, "Cleaning");
  cleaningHeaders[cleaningHeaders.indexOf("Room")] = "Place";
  return tabs;
}

/** The rows of one tab of a slab built by inventedTabs, header row first. */
export function rowsOf(tabs, tabName) {
  return tabs.find((entry) => entry.tab === tabName).rows;
}
