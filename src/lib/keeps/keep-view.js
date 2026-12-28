// Drawing a keep: the DOM every page that shows one shares.
//
// Everything here is built with createElement and textContent. A keep is a file someone was handed, so
// no cell of it is ever treated as markup, and a cell is drawn as a link only when the whole of it is
// plainly a web address, whatever its column is called; anything else is shown as the text it is.
//
// A tab is drawn as a table with its real headers, or as a list under the header when only one
// column is drawn. Explicit table roles are set on purpose: the
// stylesheet stacks each row into a list of header and value on a narrow screen, by changing the
// elements' display, and a browser drops the table semantics of an element whose display is no longer a
// table's unless its role says so.
import { cellOf, headersOfRows } from "./read-keep.js";
import { wordForKeep } from "./keep-words.js";
import { profilesCell, profilesSays, savedOver, savedTagOf } from "./saved-marks.js";
import { shownValue } from "./shown-value.js";

export { shownValue };

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

/** A tab with more columns than this is stacked at every width: sixteen columns fit no screen. */
const MOST_COLUMNS_DRAWN_SIDE_BY_SIDE = 6;

function isWebAddress(value) {
  return typeof value === "string" && /^https?:\/\/\S+$/i.test(value);
}

function cellText(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

/** Put a cell's value into `node`: a link when the whole of it is a web address, else its text. */
function fillWithValue(node, value) {
  if (isWebAddress(value)) {
    const link = element("a", null, value);
    link.href = value;
    link.rel = "noopener noreferrer";
    node.appendChild(link);
  } else {
    node.textContent = cellText(value);
  }
  return node;
}

/** A cell of a table. `was` is what the profile's slab or keep says in place of a changed cell of `row`. */
function cell(header, value, { was, row } = {}) {
  const node = element("td");
  node.setAttribute("role", "cell");
  // The stacked layout prints this beside the value, where the column header is out of sight.
  node.dataset.label = header;
  if (was === undefined) return fillWithValue(node, value);
  // One child and no more: the stacked layout is a grid of the label and what the cell holds, and
  // a blank cell is hidden there by being empty, so nothing is added to a cell with no mark.
  const marked = element("div", "stone-cell-marked");
  marked.appendChild(fillWithValue(element("span"), value));
  if (was !== undefined) marked.appendChild(profilesLine(was, row));
  node.appendChild(marked);
  return node;
}

/** Under a cell of `row`, a row with a saved change: what the profile's slab, or its keep, says there instead. */
export function profilesLine(text, row) {
  return element("span", "saved-change-was", `${profilesSays(row)}${text}`);
}

/** The tag of a row with a saved change, for the first thing the row shows. `changeIsShown` is
 *  whether any of what changed is drawn with it (savedTagOf). */
export function savedTag(row, changeIsShown = true) {
  const tag = savedTagOf(row, changeIsShown);
  return tag === null ? null : element("span", "saved-change-tag", tag);
}

/** One column on its own, as a list under its header. A table of one column says the header again
 *  beside every value when it is stacked, and says nothing a list does not. A blank cell is no item. */
function renderColumnList(rows, header, isStarred) {
  const wrapper = element("div", "stone-column");
  wrapper.appendChild(element("p", "stone-column-header", header));
  const list = element("ul", "stone-column-list");
  // The header names the list, so a screen reader says which column these are.
  list.setAttribute("aria-label", header);
  for (const row of rows) {
    const value = shownValue(cellOf(row, header), isStarred);
    const was = profilesCell(row, header, isStarred);
    if (cellText(value) === "" && was === undefined) continue;
    const item = element("li");
    item.appendChild(fillWithValue(element("span"), value));
    const tag = savedTag(row, was !== undefined);
    if (tag !== null) {
      item.classList.add("saved-change");
      item.append(" ", tag);
    }
    if (was !== undefined) item.appendChild(profilesLine(was, row));
    list.appendChild(item);
  }
  wrapper.appendChild(list);
  return wrapper;
}

/** Some rows of a tab as a table named by `labelledBy`, the id of its heading, with a column for every
 *  header in `headers`, the tab's own list, and any other the rows have. `omit` lists headers a page
 *  has already said another way, such as the day on a day's own page. `starred` lists the headers the
 *  fort starred: such a column is drawn only when one of these rows has a cell that shownValue shows,
 *  and then with those cells alone. `stacked` draws each row as a list of header and value at every
 *  width, which is how one row on its own reads best. Returns null when that leaves no column to draw,
 *  and a list under the header, not a table, when it leaves exactly one. */
export function renderTabTable(rows, { labelledBy, headers: listed = [], omit = [], starred = [], stacked = false } = {}) {
  const isStarred = (header) => starred.includes(header);
  const headers = headersOfRows(rows, listed)
    .filter((header) => !omit.includes(header))
    .filter((header) => !isStarred(header) || rows.some((row) => shownValue(cellOf(row, header), true) !== null));
  if (headers.length === 0) return null;
  if (headers.length === 1) return renderColumnList(rows, headers[0], isStarred(headers[0]));
  const table = element("table", "stone-table");
  table.setAttribute("role", "table");
  if (labelledBy) table.setAttribute("aria-labelledby", labelledBy);
  if (stacked || headers.length > MOST_COLUMNS_DRAWN_SIDE_BY_SIDE) table.classList.add("stone-table-stacked");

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
    const profiles = headers.map((header) => profilesCell(row, header, isStarred(header)));
    const tag = savedTag(row, profiles.some((was) => was !== undefined));
    if (tag !== null) {
      // What the mark means goes in a row of its own above the marked one, across the whole table,
      // so it reads before the row's cells in either layout.
      const says = element("tr", "saved-change saved-change-says");
      says.setAttribute("role", "row");
      const across = element("td");
      across.setAttribute("role", "cell");
      across.colSpan = headers.length;
      across.appendChild(tag);
      says.appendChild(across);
      body.appendChild(says);
      line.classList.add("saved-change");
    }
    headers.forEach((header, index) => {
      line.appendChild(cell(header, shownValue(cellOf(row, header), isStarred(header)), { was: profiles[index], row }));
    });
    body.appendChild(line);
  }
  table.appendChild(body);
  return table;
}

/** Whose keep this is, in words: "RV’s keep", "RV’s fort" when it is a Champion's, or "the Champion’s
 *  fort" with no name. The type of a named person's is said only by that word. */
export function describeKeep(keep) {
  const { type, person } = keep.meta;
  return person ? `${person}’s ${wordForKeep(type)}` : `the ${type}’s ${wordForKeep(type)}`;
}

/** The rows the saved changes remove from a tab, as the profile's slab has them, under a line saying
 *  so; or null when there are none to show. `options` are renderTabTable's. */
export function renderSavedRemovals(rows, options) {
  if (rows.length === 0) return null;
  const table = renderTabTable(rows, options);
  // One column drawn, and blank in every one of these rows, is a list of nothing.
  if (table === null || table.querySelector("tr, li") === null) return null;
  // The tab's own rows are the table its heading names; this one says what it is. One column on its
  // own is a list under its header, which names itself.
  if (table instanceof HTMLTableElement) table.setAttribute("aria-label", "Rows removed by saved changes");
  const wrapper = element("div", "saved-change saved-removals");
  wrapper.append(element("p", "saved-change-tag", rows.length === 1 ? `Removed by a saved change. The profile’s ${savedOver(rows[0])} still has this row:` : `Removed by saved changes. The profile’s ${savedOver(rows[0])} still has these rows:`), table);
  return wrapper;
}
