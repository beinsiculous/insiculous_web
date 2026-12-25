// A tab kept by period, drawn for the period it is now: today for a tab kept by day, the season for one
// kept by season, the block of the day for `Work`. A button steps to the period after it and comes
// round to the first again, and another shows every row of the tab.
//
// What the buttons change is named in a status region, so a screen reader says the new period without
// the page moving.
import { element } from "./keep-view.js";

/** `periods` is `[{ name, span, when }]`, the current one first: `span` is its stretch of time in
 *  words or null, and `when` says where it stands ("Now", "Next", "Later"). `drawPeriodRows(period)`
 *  and `drawAllRows()` each return the node to show. `subject` is the tab's name, which rides unseen in
 *  each button's name: a page may hold two tabs with the same buttons. */
export function drawPeriodTab({ subject, periods, nextLabel, allLabel, drawPeriodRows, drawAllRows }) {
  const wrapper = element("div", "period-tab");
  const shown = element("p", "period-shown");
  shown.setAttribute("role", "status");
  const rows = element("div", "period-rows");
  let position = 0;
  let showingAll = false;

  const button = (label) => {
    const node = element("button", null, label);
    node.type = "button";
    node.appendChild(element("span", "visually-hidden", ` of ${subject}`));
    return node;
  };
  const all = button(allLabel);

  const show = () => {
    all.setAttribute("aria-pressed", String(showingAll));
    if (showingAll) {
      shown.replaceChildren(element("strong", null, allLabel));
      rows.replaceChildren(drawAllRows());
      return;
    }
    const period = periods[position];
    shown.replaceChildren(element("span", "muted", `${period.when}: `), element("strong", null, period.name));
    if (period.span !== null) shown.append(" ", element("span", "period-span", period.span));
    rows.replaceChildren(drawPeriodRows(period));
  };

  const actions = element("p", "button-row period-actions");
  if (periods.length > 1) {
    const next = button(nextLabel);
    next.addEventListener("click", () => {
      showingAll = false;
      position = (position + 1) % periods.length;
      show();
    });
    actions.appendChild(next);
  }
  all.addEventListener("click", () => {
    showingAll = !showingAll;
    show();
  });
  actions.appendChild(all);

  show();
  wrapper.append(shown, actions, rows);
  return wrapper;
}
