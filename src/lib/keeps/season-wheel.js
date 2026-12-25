// A wheel: a pie with a slice for each period, as wide as the period is long, starting at the top with
// the period it is now and running clockwise. The year is drawn in seasons and the day in blocks.
//
// A slice is told from its neighbour by the line between them and by its number, never by its colour
// alone: the list beside the wheel carries the same numbers with each period's name and span, and is
// what a screen reader reads. The picture itself is one image with a one-sentence name.
//
// When the fort gave every period an emoji of its own, the emojis stand where the numbers would, in the
// wheel and in the list (emoji.js says when that holds).
import { emojisForSlices } from "./emoji.js";
import { element } from "./keep-view.js";

const SVG = "http://www.w3.org/2000/svg";
const RADIUS = 100;
const NUMBER_RADIUS = 64;
const NUMBER_BADGE_RADIUS = 13;
/** An emoji's badge: this wide where there is room, and no narrower than a number's would be. */
const WIDEST_EMOJI_BADGE_RADIUS = 16;
const NARROWEST_EMOJI_BADGE_RADIUS = 10;
/** The categories' own colours, lent to the slices in turn. */
const SLICE_COLOURS = ["meals", "cleaning", "spirituality-development", "health", "friends-family", "work", "events", "shopping", "tasks", "operations"];

function svgElement(tag, attributes) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

/** A point on a circle, with a turn of 0 at the top and 1 back at the top, clockwise. */
function pointAt(turn, radius) {
  const angle = turn * 2 * Math.PI;
  return [radius * Math.sin(angle), -radius * Math.cos(angle)];
}

function slicePath(fromTurn, toTurn) {
  const [startX, startY] = pointAt(fromTurn, RADIUS);
  const [endX, endY] = pointAt(toTurn, RADIUS);
  const largeArc = toTurn - fromTurn > 0.5 ? 1 : 0;
  return `M0 0 L${startX.toFixed(2)} ${startY.toFixed(2)} A${RADIUS} ${RADIUS} 0 ${largeArc} 1 ${endX.toFixed(2)} ${endY.toFixed(2)} Z`;
}

/** How wide an emoji's badge can be before two neighbours' badges touch: narrow slices sit side by
 *  side with their centres close together. */
function emojiBadgeRadius(centres) {
  let closest = Infinity;
  centres.forEach(([x, y], index) => {
    const [nextX, nextY] = centres[(index + 1) % centres.length];
    if (centres.length > 1) closest = Math.min(closest, Math.hypot(nextX - x, nextY - y));
  });
  return Math.max(NARROWEST_EMOJI_BADGE_RADIUS, Math.min(WIDEST_EMOJI_BADGE_RADIUS, closest / 2 - 1));
}

function sliceColour(index) {
  return `var(--${SLICE_COLOURS[index % SLICE_COLOURS.length]})`;
}

/** The wheel for `slices`, `[{ name, size }]` with the current one first. `label` is the picture's name,
 *  and `emojis` the slices' emojis, or null for numbers. */
function drawWheel(slices, label, emojis) {
  const total = slices.reduce((sum, slice) => sum + slice.size, 0);
  const wheel = svgElement("svg", { viewBox: "-106 -106 212 212", class: "fortnight-wheel", role: "img", focusable: "false" });
  wheel.setAttribute("aria-label", label);

  let turned = 0;
  slices.forEach((slice, index) => {
    const share = slice.size / total;
    const shape = slices.length === 1
      ? svgElement("circle", { cx: 0, cy: 0, r: RADIUS })
      : svgElement("path", { d: slicePath(turned, turned + share) });
    shape.setAttribute("class", index === 0 ? "fortnight-wheel-slice fortnight-wheel-now" : "fortnight-wheel-slice");
    shape.style.fill = sliceColour(index);
    wheel.appendChild(shape);
    turned += share;
  });
  // The current period's slice has the heavier line. Moved to the end, it is drawn over its neighbours'.
  wheel.appendChild(wheel.firstChild);
  // The badges go on after every slice, so no slice's edge is drawn across one, and every badge's
  // circle before any badge's mark, so no neighbour's circle is drawn across a mark.
  turned = 0;
  const centres = slices.map((slice) => {
    const share = slice.size / total;
    const centre = slices.length === 1 ? [0, 0] : pointAt(turned + share / 2, NUMBER_RADIUS);
    turned += share;
    return centre;
  });
  const badgeRadius = emojis === null ? NUMBER_BADGE_RADIUS : emojiBadgeRadius(centres);
  for (const [x, y] of centres) wheel.appendChild(svgElement("circle", { cx: x.toFixed(2), cy: y.toFixed(2), r: badgeRadius.toFixed(2), class: "fortnight-wheel-badge" }));
  centres.forEach(([x, y], index) => {
    const mark = svgElement("text", { x: x.toFixed(2), y: y.toFixed(2), class: emojis === null ? "fortnight-wheel-number" : "fortnight-wheel-number fortnight-wheel-emoji" });
    mark.textContent = emojis === null ? String(index + 1) : emojis[index];
    if (emojis !== null) mark.style.fontSize = `${(badgeRadius * 1.2).toFixed(1)}px`;
    wheel.appendChild(mark);
  });
  return wheel;
}

/** The list that goes with the wheel: each period with its number or its emoji, its colour, its name
 *  and its span. */
function drawWheelList(slices, emojis) {
  const list = element("ol", emojis === null ? "fortnight-season-list" : "fortnight-season-list fortnight-season-list-emoji");
  // A list with its numbers taken off is no longer announced as one unless its role says so.
  if (emojis !== null) list.setAttribute("role", "list");
  slices.forEach((slice, index) => {
    const item = element("li");
    if (index === 0) item.setAttribute("aria-current", "true");
    if (emojis !== null) item.append(element("span", "fortnight-season-emoji", emojis[index]), " ");
    const swatch = element("span", "fortnight-season-swatch");
    swatch.style.background = sliceColour(index);
    swatch.setAttribute("aria-hidden", "true");
    item.append(swatch, element("strong", null, slice.name));
    if (slice.span !== null) item.append(" ", element("span", "muted", slice.span));
    if (index === 0) item.append(" ", element("span", "fortnight-season-now", "Now"));
    list.appendChild(item);
  });
  return list;
}

/** A wheel and its list side by side. `slices` is `[{ name, size, span }]` with the current period
 *  first: `size` is its length in any one unit and `span` its stretch of time in words, or null.
 *  A slice may carry the `emoji` its fort gave it. `whole` and `part` name what is drawn: "year" and
 *  "season", or "day" and "block". */
export function drawWheelPicture(slices, { whole, part }) {
  const picture = element("div", "fortnight-year-picture");
  const label = `A wheel of the ${whole} in ${slices.length} ${slices.length === 1 ? "slice" : "slices"}, one for each ${part}, as wide as the ${part} is long. It is ${slices[0].name} now.`;
  const emojis = emojisForSlices(slices.map((slice) => slice.emoji ?? null));
  picture.append(drawWheel(slices, label, emojis), drawWheelList(slices, emojis));
  return picture;
}
