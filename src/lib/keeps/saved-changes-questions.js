// The questions a page asks when a profile's saved changes meet another slab, in the words every
// page asks them in: the two saved-slab.js's offerSavedChangesTo takes, and the list shown after.
import { askAboutChanges, showNotTaken } from "./changes-dialog.js";

export const QUESTIONS_ABOUT_SAVED_CHANGES = Object.freeze({
  confirmOtherFort: (profilesFortName, newFortName) => Promise.resolve(confirm(
    `The changes saved on this site were made to the slab of the fort ${profilesFortName}, and this slab is the fort ${newFortName}’s. Offer the changes to it anyway?`,
  )),
  askAboutChanges: (sorted) => askAboutChanges({
    title: "Saved changes and the new slab",
    lead: "These changes are saved on this site and are not in the new slab. Tick each one to put into it. Cancel leaves everything as it was.",
    sorted,
    confirmLabel: "Put the ticked changes in",
    tickedAtFirst: true,
  }),
});

/** List the changes that did not go into the new slab, to read and to copy. */
export function showChangesNotTaken(lines) {
  return showNotTaken({
    title: "Changes that were not taken",
    lead: "These saved changes are not in the new slab, and the site holds them no longer. Copy them if you want to make them again.",
    lines,
  });
}
