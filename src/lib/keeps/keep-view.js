// Drawing a keep: the DOM every page that shows one shares.
//
// Everything here is built with createElement and textContent. A keep is a file someone was handed, so
// no cell of it is ever treated as markup, and a link is drawn as a link only when it is plainly a web
// address; anything else in a Link cell is shown as the text it is.
//
// A tab is drawn as a table with its real headers. Explicit table roles are set on purpose: the
// stylesheet stacks each row into a list of header and value on a narrow screen, by changing the
// elements' display, and a browser drops the table semantics of an element whose display is no longer a
// table's unless its role says so.
import { headersOfTab } from "./read-keep.js";

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

/** A tab with more columns than this is stacked at every width: sixteen columns fit no screen. */
const MOST_COLUMNS_DRAWN_SIDE_BY_SIDE = 6;

function isWebAddress(value) {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

function cellText(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

/** What a screen shows of a cell. A fort stars a header to keep that column off the screen, and ends a
 *  cell of it with a star to show that one cell after all; the cell's own star is a mark and is not
 *  shown. Returns null for a cell that is not shown. */
export function shownValue(value, columnIsStarred) {
  if (!columnIsStarred) return value;
  if (typeof value !== "string") return null;
  const written = value.trimEnd();
  if (!written.endsWith("*")) return null;
  const shown = written.slice(0, -1).trimEnd();
  return shown === "" ? null : shown;
}

function cell(header, value) {
  const node = element("td");
  node.setAttribute("role", "cell");
  // The stacked layout prints this beside the value, where the column header is out of sight.
  node.dataset.label = header;
  if (header === "Link" && isWebAddress(value)) {
    const link = element("a", null, value);
    link.href = value;
    link.rel = "noopener noreferrer";
    node.appendChild(link);
  } else {
    node.textContent = cellText(value);
  }
  return node;
}

/** A tab's rows as a table named by `labelledBy`, the id of its heading. `omit` lists headers a page
 *  has already said another way, such as the day on a day's own page. `starred` lists the headers the
 *  fort starred: such a column is drawn only when one of these rows has a cell that shownValue shows,
 *  and then with those cells alone. Returns null when that leaves no column to draw. */
export function renderTabTable(tab, rows, { labelledBy, omit = [], starred = [] } = {}) {
  const isStarred = (header) => starred.includes(header);
  const headers = headersOfTab(tab)
    .filter((header) => !omit.includes(header))
    .filter((header) => !isStarred(header) || rows.some((row) => shownValue(row[header], true) !== null));
  if (headers.length === 0) return null;
  const table = element("table", "stone-table");
  table.setAttribute("role", "table");
  if (labelledBy) table.setAttribute("aria-labelledby", labelledBy);
  if (headers.length > MOST_COLUMNS_DRAWN_SIDE_BY_SIDE) table.classList.add("stone-table-stacked");

  const head = element("thead");
  head.setAttribute("role", "rowgroup");
  const headRow = element("tr");
  headRow.setAttribute("role", "row");
  for (const header of headers) {
    const heading = element("th", null, header);
    heading.scope = "col";
    heading.setAttribute("role", "columnheader");
    headRow.appendChild(heading);
  }
  head.appendChild(headRow);
  table.appendChild(head);

  const body = element("tbody");
  body.setAttribute("role", "rowgroup");
  for (const row of rows) {
    const line = element("tr");
    line.setAttribute("role", "row");
    for (const header of headers) line.appendChild(cell(header, shownValue(row[header], isStarred(header))));
    body.appendChild(line);
  }
  table.appendChild(body);
  return table;
}

/** Whose keep this is, in words: "Rowan Vale’s Champion’s keep", or "the Champion’s keep" with no name. */
export function describeKeep(keep) {
  const { type, person } = keep.meta;
  return person ? `${person}’s ${type}’s keep` : `the ${type}’s keep`;
}
