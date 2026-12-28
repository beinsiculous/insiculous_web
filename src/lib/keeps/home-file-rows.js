// The rows of a profile's home file and of the keeps its slab makes, with the buttons that act on
// them: Remove from profile, Download, Set as profile’s keep (or fort) and Replace.
//
// The Keep panel of /profile/ and the Saved on this profile panel of /fortknight/keep/ both list
// these the same way, so the rows, their layout, the questions they ask and the sentences they say
// are here once. A page says where a sentence goes.
//
// A profile's home file is a keep or a fort. A fort is drawn as what its slab builds: the fort
// file, each knight's keep, the royals and the guest keep. Royal's and Guest's keeps are not made
// yet, so theirs are sentences. A Castle is not built: it would list several forts, each drawn as
// fortBlock draws one.
import { unlockAchievement } from "../achievements.js";
import { downloadKeep } from "../download.js";
import { withProfilesLock } from "../shared/profiles-lock.js";
import { normalizeName } from "../slab/normalize.js";
import { forgetKeep, storedSavedKeepText } from "./keep-store.js";
import { describeKeep, element } from "./keep-view.js";
import { wordForKeep } from "./keep-words.js";
import { ProfileChanged, saveKeepToActiveProfile } from "./profile-keeps.js";
import { takeReturnedKeep } from "./returned-keep.js";
import { questionsAboutAReturnedKeep, showKeepsChangesNotTaken } from "./saved-changes-questions.js";

/** A button of a row. Its accessible name carries what it acts on, so a list of rows is not a list
 *  of identical "Download" buttons. */
export function rowButton(text, target, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.setAttribute("aria-label", `${text}: ${target}`);
  button.addEventListener("click", onClick);
  return button;
}

/** A row of a `keep-rows` list: what it is, then its buttons. */
export function row(label, buttons) {
  const item = document.createElement("li");
  const name = document.createElement("span");
  name.className = "keep-row-name";
  name.textContent = label;
  item.append(name, ...buttons);
  return item;
}

/** A keep is named by the code of the person it is for. */
export const codeOf = (keep) => keep.meta.person ?? `${keep.meta.type}’s ${wordForKeep(keep.meta.type)}`;

/** A sentence for a question about replacing or removing the keep of `profileId`, saying that
 *  the changes saved to it on the site go with it, or nothing when none are saved. */
export const savedKeepGoesToo = (profileId) => (storedSavedKeepText(profileId) === null ? "" : " The changes saved to the keep on this site, which are not in it yet, are deleted with it.");

/** Which kind of home file a stored keep is, in words: "fort" for a Champion's and "keep" for any
 *  other, or null when the profile holds none that reads. A Castle is not built, so no profile
 *  holds one. */
function homeFileKind(stored) {
  return stored.status === "keep" ? wordForKeep(stored.keep.meta.type) : null;
}

const isForTheSamePerson = (stored, keep) => stored.status === "keep" && keep.meta.type === stored.keep.meta.type
  && normalizeName(keep.meta.person) === normalizeName(stored.keep.meta.person);

/** Whether the slab still makes the file the profile holds, for the same holder. */
export function slabMakesTheProfiles(stored, holders) {
  return holders.some((holder) => holder.made && isForTheSamePerson(stored, holder.keep));
}

/** What the buttons of the rows do, for one page. `replaceInput` is the page's one hidden file
 *  input behind every Replace button. `say(sentence)` puts a refusal on the page, which leaves the
 *  rows as they are. `sayOutcome(sentence)` says what an action did, draws the rows again and
 *  puts the focus on the sentence, since the button that was pressed is gone with its row; it may
 *  be awaited.
 *
 *  Each action names the profile its row was drawn for, never "whichever is active now": a list is
 *  redrawn after a moment's work, and a row of the profile before can still be on the page. */
export function homeFileActions({ replaceInput, say, sayOutcome }) {
  /** The row Replace was pressed on, `{ profileId, holder }`, until its file is chosen. */
  let keepBeingReplaced = null;
  let keepIsBeingTaken = false;

  /** `whose` names the file in the sentence said after: "RV’s fort", "the saved keep". */
  async function removeTheKeep(profileId, whose) {
    if (!confirm(`Remove the keep from profile ${profileId}? It is deleted from this device.${savedKeepGoesToo(profileId)}`)) return;
    forgetKeep(profileId);
    await sayOutcome(`Removed ${whose} from profile ${profileId}.`);
  }

  async function setAsTheKeep(profileId, keep, profileHoldsAKeep) {
    if (profileHoldsAKeep && !confirm(`Profile ${profileId} already holds a keep. Replace it with ${describeKeep(keep)}?${savedKeepGoesToo(profileId)}`)) return;
    try {
      await withProfilesLock(() => saveKeepToActiveProfile(keep, profileId));
    } catch (error) {
      say(error instanceof ProfileChanged ? error.message : "This browser would not store the keep. Nothing was changed.");
      return;
    }
    unlockAchievement("moved-in");
    await sayOutcome(`Profile ${profileId} now holds ${describeKeep(keep)}.`);
  }

  /** Ask for the file a knight sent back, for the keep of `holder` (`{ type, person }`). */
  function replaceTheKeep(profileId, holder) {
    keepBeingReplaced = { profileId, holder };
    // Cleared so that choosing the same file again is still a change.
    replaceInput.value = "";
    replaceInput.click();
  }

  replaceInput.addEventListener("change", async () => {
    const [file] = replaceInput.files;
    const asked = keepBeingReplaced;
    keepBeingReplaced = null;
    // A second file while the first is still being asked about would be answered against a slab
    // the first is about to change.
    if (!file || asked === null || keepIsBeingTaken) return;
    keepIsBeingTaken = true;
    try {
      const { profileId, holder } = asked;
      let outcome;
      try {
        outcome = await takeReturnedKeep({ profileId, holder, text: await file.text() }, questionsAboutAReturnedKeep(holder.person));
      } catch {
        outcome = { status: "refused", reason: "That file could not be read.", settled: null };
      }
      const becameOfTheSavedChanges = { made: "The saved slab was made the profile’s slab. ", deleted: "The saved changes were deleted. " }[outcome.settled] ?? "";
      const becameOfTheFort = { remade: " The profile’s fort was made again from it.", left: " The profile’s file was left as it is, because the slab does not make it.", none: "" };
      let sentence;
      if (outcome.status === "refused") sentence = outcome.reason;
      else if (outcome.status === "cancelled") sentence = `Nothing was taken from ${holder.person}’s keep.`;
      else if (outcome.status === "same") sentence = `That keep asks for no change: ${holder.person}’s rows in it are as they were handed out.`;
      else if (outcome.taken.length === 0) sentence = `No change from ${holder.person}’s keep was put into the slab, which is as it was.`;
      else {
        sentence = `${outcome.taken.length === 1 ? "1 change" : `${outcome.taken.length} changes`} from ${holder.person}’s keep ${outcome.taken.length === 1 ? "is" : "are"} now in the slab of profile ${profileId}.${becameOfTheFort[outcome.stored]} Send ${holder.person} a new keep: the one they hold was made before.`;
      }
      await sayOutcome(`${becameOfTheSavedChanges}${sentence}`);
      if (outcome.status === "taken" && outcome.notTaken.length > 0) await showKeepsChangesNotTaken(holder.person, outcome.notTaken);
    } finally {
      keepIsBeingTaken = false;
      replaceInput.value = "";
    }
  });

  return { removeTheKeep, setAsTheKeep, replaceTheKeep };
}

/** The row of the file the profile holds, or null when it holds none. `stored` is what
 *  readActiveKeep gave. */
function homeFileRow(stored, actions) {
  const { profileId } = stored;
  if (stored.status === "keep") {
    return row(`${codeOf(stored.keep)}, this profile’s ${wordForKeep(stored.keep.meta.type)}`, [
      rowButton("Remove from profile", codeOf(stored.keep), () => { void actions.removeTheKeep(profileId, describeKeep(stored.keep)); }),
      rowButton("Download", codeOf(stored.keep), () => downloadKeep(stored.keep)),
    ]);
  }
  if (stored.status === "kept") {
    return row("A saved keep this page cannot read", [rowButton("Remove from profile", "the saved keep", () => { void actions.removeTheKeep(profileId, "the saved keep"); })]);
  }
  return null;
}

/** A row for each keep among `holders` that the slab makes, the one the profile already holds
 *  left out: Set as profile’s keep (or fort) and Download, and Replace on a Knight's while the
 *  profile is a Champion's, since a keep comes back to the fort's Champion.
 *
 *  The slab may have been uploaded again since the profile's file was made from it: the same
 *  person's is then listed here too, as the slab has it now. */
function madeKeepRows(holders, stored, actions) {
  const { profileId } = stored;
  const holdsAKeep = stored.status === "keep" || stored.status === "kept";
  const isAChampions = stored.status === "keep" && stored.keep.meta.type === "Champion";
  const isTheProfiles = (keep) => isForTheSamePerson(stored, keep) && JSON.stringify(keep) === JSON.stringify(stored.keep);
  return holders.filter((holder) => holder.made && !isTheProfiles(holder.keep)).map((holder) => {
    const label = isForTheSamePerson(stored, holder.keep) ? `${codeOf(holder.keep)}, as the slab has it now` : codeOf(holder.keep);
    return row(label, [
      rowButton(`Set as profile’s ${wordForKeep(holder.keep.meta.type)}`, label, () => { void actions.setAsTheKeep(profileId, holder.keep, holdsAKeep); }),
      rowButton("Download", label, () => downloadKeep(holder.keep)),
      ...(isAChampions && holder.type === "Knight" ? [rowButton("Replace", label, () => actions.replaceTheKeep(profileId, { type: holder.type, person: holder.person }))] : []),
    ]);
  });
}

/** A list of rows, each a file with its buttons. */
function rowList(rows) {
  const list = element("ul", "keep-rows");
  list.setAttribute("role", "list");
  list.append(...rows);
  return list;
}

/** One fort: its fort file, its knights' keeps, its royals and its guest keep, under the fort's
 *  name. `holders` are everyone its slab names a keep for, and `itsOwnRow` the row of the file
 *  the profile holds when this fort's slab makes that file, or null. */
function fortBlock(fortName, holders, stored, itsOwnRow, actions) {
  const block = element("div", "saved-fort");
  block.appendChild(element("h3", null, `Fort: ${fortName}`));
  const ownType = itsOwnRow === null ? null : stored.keep.meta.type;
  const rowsOf = (type) => [
    ...(ownType === type ? [itsOwnRow] : []),
    ...madeKeepRows(holders.filter((holder) => holder.type === type), stored, actions),
  ];
  const namesOf = (type) => holders.filter((holder) => holder.type === type).map((holder) => holder.person);

  block.appendChild(element("h4", null, "Fort file"));
  const fortRows = rowsOf("Champion");
  block.appendChild(fortRows.length > 0 ? rowList(fortRows) : element("p", "muted", "The slab names no Champion, so it makes no fort file."));

  block.appendChild(element("h4", null, "Keeps"));
  const keepRows = rowsOf("Knight");
  block.appendChild(keepRows.length > 0 ? rowList(keepRows) : element("p", "muted", "The slab names no knight to make a keep for."));

  block.appendChild(element("h4", null, "Royals"));
  const royals = namesOf("Royal");
  block.appendChild(royals.length > 0
    ? rowList(royals.map((person) => element("li", null, `${person}: a Royal’s keep is not made yet.`)))
    : element("p", "muted", "The slab names no royal."));

  block.appendChild(element("h4", null, "Guest"));
  const guests = namesOf("Guest");
  block.appendChild(element("p", "muted", `The guest keep is not made yet.${guests.length > 0 ? ` The slab names ${guests.length === 1 ? "one guest" : "these guests"}: ${guests.join(", ")}.` : ""}`));
  return block;
}

/** The words that say which kind of home file the profile holds, to lead a page's sentence about it;
 *  or null when what is stored does not read, which has a reason of its own to say. */
export function homeFileKindWords(stored) {
  const kind = homeFileKind(stored);
  if (kind !== null) return `Home file: a ${kind}.`;
  return stored.status === "none" ? "Home file: none yet." : null;
}

/** What is saved on a profile, as elements to put on a page: the file it holds, and the fort its
 *  slab builds. `stored` is what readActiveKeep gave, and `made` is null with no slab saved, and
 *  otherwise what keepsOfSlab resolved for it with the fort's name added as `fortName`. */
export function savedFileBlocks(stored, made, actions) {
  const blocks = [];
  const itsOwnRow = homeFileRow(stored, actions);
  const isOfTheFort = made?.ok === true && stored.status === "keep" && slabMakesTheProfiles(stored, made.holders);
  // A file the saved slab does not make, a keep handed over from another fort for one, stands on its own.
  if (itsOwnRow !== null && !isOfTheFort) blocks.push(rowList([itsOwnRow]));
  if (made?.ok) blocks.push(fortBlock(made.fortName, made.holders, stored, isOfTheFort ? itsOwnRow : null, actions));
  else if (made) blocks.push(element("p", "muted", `The saved slab no longer makes keeps: ${made.reason}`));
  return blocks;
}
