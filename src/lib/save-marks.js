// The check marks of a page with several things to save: each section shows one while it holds a
// change that is not saved, and pressing any of them saves every such section of the page, in
// order, up to the first that is refused: what it says is then not lost under a later section's
// doing, such as a new name loading the page again. A mark fills for a moment over a section that
// was saved. The options pages have the same mark over a
// row (keeps/row-editor.js), saved by their own form.

/** How long a mark stays filled, which is as long as its animation in app-widgets.css. */
const SAVED_MARK_MILLISECONDS = 700;

/**
 * Start the marks of `sections`, which are saved in the order given. Returns `{ refresh, saveFrom }`:
 * `refresh` is called whenever a section may have become edited or saved without a mark being
 * pressed, and `saveFrom(section)` saves the page as that section's mark does, for a button of the
 * page that must not leave the other sections unsaved.
 * @param {Array<{
 *   mark: HTMLButtonElement,
 *   rest: HTMLElement,
 *   isEdited: () => boolean,
 *   save: () => Promise<boolean>,
 *   afterShown?: () => void,
 * }>} sections - `rest` takes the focus when the pressed mark is gone, `save` resolves whether
 *   the section was saved, and `afterShown` runs once its filled mark has been seen.
 */
export function startSaveMarks(sections) {
  let isSaving = false;
  const show = () => {
    for (const section of sections) section.mark.hidden = !section.isEdited();
  };
  // A section saved by a mark keeps its mark until it has been seen filled.
  const refresh = () => { if (!isSaving) show(); };
  const saveEverySection = async (pressed) => {
    if (isSaving) return;
    isSaving = true;
    const saved = [];
    try {
      for (const section of sections.filter((candidate) => candidate.isEdited())) {
        if (!(await section.save())) break;
        saved.push(section);
      }
      for (const section of saved) section.mark.classList.add("is-saved");
      if (saved.length > 0) await new Promise((resolve) => { setTimeout(resolve, SAVED_MARK_MILLISECONDS); });
      for (const section of saved) section.mark.classList.remove("is-saved");
    } finally {
      isSaving = false;
    }
    show();
    if (pressed.mark.hidden) pressed.rest.focus({ preventScroll: true });
    for (const section of saved) section.afterShown?.();
  };
  for (const section of sections) {
    section.mark.addEventListener("click", () => { void saveEverySection(section); });
  }
  show();
  return { refresh, saveFrom: saveEverySection };
}
