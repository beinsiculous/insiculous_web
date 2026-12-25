// A period card: the stretch of time a category is in, with a button to step to the one after it and a
// link to all of them. A `Work` tab's periods are the blocks of a day; a tab kept by season has seasons.
//
// The button steps round the periods in place and comes back to the first. What it changes is a status
// region, so a screen reader says the new period without the page moving.
import { element } from "./keep-view.js";

/** `periods` is `[{ name, span, when }]`, the current one first: `span` is its stretch of time in
 *  words or null, and `when` says where it stands ("Now", "Next", "Later"). */
export function drawPeriod({ category, periods, nextLabel, allLabel, allHref }) {
  const card = element("div", "panel fortnight-period");
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", category);
  card.appendChild(element("p", "fortnight-period-category muted", category));

  const shown = element("p", "fortnight-period-shown");
  shown.setAttribute("role", "status");
  let position = 0;
  const show = () => {
    const period = periods[position];
    shown.replaceChildren(element("span", "fortnight-period-when muted", `${period.when}: `), element("strong", null, period.name));
    if (period.span !== null) shown.append(" ", element("span", "fortnight-period-span", period.span));
  };
  show();
  card.appendChild(shown);

  const actions = element("p", "button-row fortnight-period-actions");
  if (periods.length > 1) {
    const next = element("button", null, nextLabel);
    next.type = "button";
    // The category rides in the name, unseen: three cards on one page each have a "Next season".
    next.appendChild(element("span", "visually-hidden", ` for ${category}`));
    next.addEventListener("click", () => {
      position = (position + 1) % periods.length;
      show();
    });
    actions.appendChild(next);
  }
  const all = element("a", "button", allLabel);
  all.href = allHref;
  all.appendChild(element("span", "visually-hidden", ` for ${category}`));
  actions.appendChild(all);
  card.appendChild(actions);
  return card;
}
