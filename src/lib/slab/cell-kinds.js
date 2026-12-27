// What kind of cell a spreadsheet cell is, and how a value someone typed is written into one.
//
// A cell keeps its kind. A spreadsheet stores a date, a time and a plain number all as a number, and
// only the cell's number format says which, so a value written into a date cell as text would stop
// being a date for every formula and every sort that reads it. The values here are the ones the reader
// (xlsx.js) hands out: a string, a number or a boolean, a date as `YYYY-MM-DD`, a time as `HH:MM`
// and a date with a time as the two joined by `T`.
import { SlabRefusal } from "./refusal.js";

const MILLISECONDS_IN_A_DAY = 24 * 60 * 60 * 1000;
const MINUTES_IN_A_DAY = 24 * 60;

/** The kind of a cell of a sheet (sheet-spans.js), or null for a blank one that has none.
 *  `styleKinds` is what each cell style's number format shows (xlsx.js readStyleKinds). */
export function cellKind(cell, styleKinds) {
  const shown = styleKinds[Number(cell.style ?? 0)] ?? "number";
  // A cell that holds nothing has no kind but the date or time it is formatted for: the type an
  // empty element carries is whatever its writer left there, and says nothing of what goes in it.
  if (!cell.hasValue) return shown === "number" ? null : shown;
  if (cell.type === "b") return "checkbox";
  if (["s", "inlineStr", "str", "d"].includes(cell.type)) return "text";
  return cell.type === "n" ? shown : null;
}

function calendarDays(text, epoch) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  // Date.UTC rolls 31 February over into March without a word.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return (date.getTime() - epoch) / MILLISECONDS_IN_A_DAY;
}

function partOfADay(text) {
  const match = /^(\d{2}):(\d{2})$/.exec(text);
  if (!match) return null;
  const [hours, minutes] = match.slice(1).map(Number);
  return hours < 24 && minutes < 60 ? (hours * 60 + minutes) / MINUTES_IN_A_DAY : null;
}

/** The spreadsheet's number for a date, a time or a date with a time, or null when `text` is not one.
 *  It is calendar arithmetic and has no time zone in it. */
function numberOfKind(kind, text, epoch) {
  if (kind === "date") return calendarDays(text, epoch);
  if (kind === "time") return partOfADay(text);
  const [date, time, ...rest] = text.split("T");
  const days = calendarDays(date, epoch);
  const part = partOfADay(time ?? "");
  return days === null || part === null || rest.length > 0 ? null : days + part;
}

const WHAT_A_KIND_TAKES = {
  checkbox: "is a checkbox, and takes true or false",
  number: "holds a number, and takes a number",
  date: "holds a date, and takes a date written as 2026-12-31",
  time: "holds a time, and takes a time written as 14:30",
  "date-and-time": "holds a date and a time, and takes them written as 2026-12-31T14:30",
};

/** The characters of `text` that XML can hold: the rest are dropped, since one of them in a part makes
 *  the whole file unreadable to a spreadsheet program. */
function onlyWhatXmlHolds(text) {
  let kept = "";
  for (const character of text) {
    const code = character.codePointAt(0);
    const isControl = code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d;
    const isHalfAPair = code >= 0xd800 && code <= 0xdfff;
    if (!isControl && !isHalfAPair && code !== 0xfffe && code !== 0xffff) kept += character;
  }
  return kept;
}

/** How `value` is written into a cell of `kind`: `{ form: "empty" }`, or `{ form, text }` with a
 *  form of `"text"`, `"number"` or `"boolean"`, and `inKind`, whether it was written as the kind
 *  asked for. Text is trimmed as the reader trims it, and nothing typed empties the cell whatever its
 *  kind.
 *
 *  `isFirm` says the kind is the cell's own, and then a value that does not fit throws a SlabRefusal
 *  that starts with `where`. Otherwise the kind is only what the cell is formatted for or what its
 *  column usually holds, and a value that does not fit is written as what it is. With no kind, a
 *  plain number with no leading zero is a number and the rest is text, so `007` stays `007`. */
export function writtenForm(kind, isFirm, value, epoch, where) {
  const typed = typeof value === "string" ? onlyWhatXmlHolds(value).trim() : value;
  if (typed === null || typed === undefined || typed === "") return { form: "empty", inKind: true };
  const asText = { form: "text", text: String(typed), inKind: kind === "text" };
  if (kind === "text") return asText;

  let fitted = null;
  if (kind === "checkbox" && typeof typed === "boolean") fitted = { form: "boolean", text: typed ? "1" : "0" };
  else if (kind === "number" && typeof typed === "number" && Number.isFinite(typed)) fitted = { form: "number", text: String(typed) };
  else if (kind === "number" && typeof typed === "string" && /^-?\d+(\.\d+)?$/.test(typed) && Number.isFinite(Number(typed))) fitted = { form: "number", text: String(Number(typed)) };
  else if (["date", "time", "date-and-time"].includes(kind) && typeof typed === "string") {
    const number = numberOfKind(kind, typed, epoch);
    if (number !== null) fitted = { form: "number", text: String(number) };
  }
  if (fitted !== null) return { ...fitted, inKind: true };
  if (kind !== null && isFirm) throw new SlabRefusal(`${where} ${WHAT_A_KIND_TAKES[kind]}.`);

  if (typeof typed === "boolean") return { form: "boolean", text: typed ? "1" : "0", inKind: false };
  if (typeof typed === "number" && Number.isFinite(typed)) return { form: "number", text: String(typed), inKind: false };
  // A run of digits too long to be a number is text: the spreadsheet's number has no infinity.
  if (typeof typed === "string" && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(typed) && Number.isFinite(Number(typed))) return { form: "number", text: String(Number(typed)), inKind: false };
  return asText;
}
