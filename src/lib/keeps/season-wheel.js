// The wheel of the year: a pie with a slice for each season, as wide as the season is long, starting at
// the top with the season it is now and running clockwise.
//
// A slice is told from its neighbour by the line between them and by its number, never by its colour
// alone: the list beside the wheel carries the same numbers with each season's name and dates, and is
// what a screen reader reads. The picture itself is one image with a one-sentence name.
import { element } from "./keep-view.js";

const SVG = "http://www.w3.org/2000/svg";
const RADIUS = 100;
const NUMBER_RADIUS = 64;
const MILLISECONDS_PER_DAY = 86400000;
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

export function sliceColour(index) {
  return `var(--${SLICE_COLOURS[index % SLICE_COLOURS.length]})`;
}

/** The wheel for `seasons`, `[{ name, startDate, endDate }]` with the current season first. */
export function drawSeasonWheel(seasons) {
  const totalDays = seasons.reduce((days, season) => days + (season.endDate - season.startDate) / MILLISECONDS_PER_DAY, 0);
  const wheel = svgElement("svg", { viewBox: "-106 -106 212 212", class: "fortnight-wheel", role: "img", focusable: "false" });
  wheel.setAttribute("aria-label", `A wheel of the year in ${seasons.length} ${seasons.length === 1 ? "slice" : "slices"}, one for each season, as wide as the season is long. It is ${seasons[0].name} now.`);

  let turned = 0;
  seasons.forEach((season, index) => {
    const share = (season.endDate - season.startDate) / MILLISECONDS_PER_DAY / totalDays;
    const slice = seasons.length === 1
      ? svgElement("circle", { cx: 0, cy: 0, r: RADIUS })
      : svgElement("path", { d: slicePath(turned, turned + share) });
    slice.setAttribute("class", index === 0 ? "fortnight-wheel-slice fortnight-wheel-now" : "fortnight-wheel-slice");
    slice.style.fill = sliceColour(index);
    wheel.appendChild(slice);
    turned += share;
  });
  // The current season's slice has the heavier line. Moved to the end, it is drawn over its neighbours'.
  wheel.appendChild(wheel.firstChild);
  // The numbers go on after every slice, so no slice's edge is drawn across one.
  turned = 0;
  seasons.forEach((season, index) => {
    const share = (season.endDate - season.startDate) / MILLISECONDS_PER_DAY / totalDays;
    const [x, y] = seasons.length === 1 ? [0, 0] : pointAt(turned + share / 2, NUMBER_RADIUS);
    wheel.appendChild(svgElement("circle", { cx: x.toFixed(2), cy: y.toFixed(2), r: 13, class: "fortnight-wheel-badge" }));
    const number = svgElement("text", { x: x.toFixed(2), y: y.toFixed(2), class: "fortnight-wheel-number" });
    number.textContent = String(index + 1);
    wheel.appendChild(number);
    turned += share;
  });
  return wheel;
}

/** The list that goes with the wheel: each season with its number, its colour, its name and its dates. */
export function drawSeasonList(seasons, describeSpan) {
  const list = element("ol", "fortnight-season-list");
  seasons.forEach((season, index) => {
    const item = element("li");
    if (index === 0) item.setAttribute("aria-current", "true");
    const swatch = element("span", "fortnight-season-swatch");
    swatch.style.background = sliceColour(index);
    swatch.setAttribute("aria-hidden", "true");
    item.append(swatch, element("strong", null, season.name), " ", element("span", "muted", describeSpan(season)));
    if (index === 0) item.append(" ", element("span", "fortnight-season-now", "Now"));
    list.appendChild(item);
  });
  return list;
}
