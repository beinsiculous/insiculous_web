// The questions a page asks when changes meet a slab, in the words every page asks them in: the two
// saved-slab.js's offerSavedChangesTo takes when a profile's saved changes meet another slab, the two
// returned-keep.js's takeReturnedKeep takes when a knight's keep comes back, and the lists shown after.
import { askAboutChanges, askChoice, showNotTaken } from "./changes-dialog.js";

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

/** A fort by its name with the word Fort before it, unless the name already starts or ends with it. */
function fortInWords(fortName) {
  return /^fort|fort$/i.test(fortName.trim()) ? fortName.trim() : `Fort ${fortName.trim()}`;
}

/** The questions asked when a keep comes back to its Champion: `person` is who holds it, and
 *  `theirKeep` the keep in words, "JV’s keep" or "the Guest keep". */
export function questionsAboutAReturnedKeep(person, theirKeep) {
  return {
    askAboutSavedChanges: (count) => askChoice({
      title: "Changes are saved on this site",
      sentences: [
        `A keep is taken into the slab only while the saved slab and the profile’s slab match, and ${count === 1 ? "1 change is" : `${count} changes are`} saved on this site and not in the profile’s slab.`,
        `Make the saved slab the profile’s slab, or delete every saved change, and ${theirKeep} is looked at next. Cancel leaves everything as it was.`,
      ],
      choices: [
        { value: "make", label: "Make the saved slab the profile’s slab" },
        { value: "delete", label: "Delete every change" },
      ],
      cancelLabel: "Cancel",
    }),
    askAboutChanges: (sorted, fortName) => askAboutChanges({
      title: `Changes in ${theirKeep}`,
      lead: `This is what differs in ${theirKeep} from the rows as they were handed out. Tick each change to put into the slab. A change left unticked leaves the slab as it was, and Cancel leaves everything as it was.`,
      sorted,
      confirmLabel: `Accept ${person}’s changes to ${fortInWords(fortName)}`,
      tickedAtFirst: false,
    }),
  };
}

/** List the changes of `theirKeep`, the keep of `person` in words, that did not go into the slab, to
 *  read and to copy. */
export function showKeepsChangesNotTaken(person, theirKeep, lines) {
  return showNotTaken({
    title: "Changes that were not taken",
    lead: `These changes in ${theirKeep} were not put into the slab. Copy them if you want to tell ${person}.`,
    lines,
  });
}
