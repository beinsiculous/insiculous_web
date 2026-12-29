// The rows of a profile's keep and of the keeps its slab makes, with the buttons that act on
// them: Remove from profile, Download, Set as profile’s keep and Upload.
//
// The Slabs and Keeps panel of /profile/ and the Keep page, /fortknight/keep/, both list
// these the same way, so the rows, their layout, the questions they ask and the sentences they say
// are here once. A page says where a sentence goes.
//
// A profile holds one keep: a Champion's, a Knight's or the Guest keep. A fort is drawn as what its
// slab builds: the Champion's keep, each knight's keep, the Guest keep when the slab has its row, and how many royals and
// guests the slab names. A royal has no keep of their own and the guests share the one Guest keep,
// so they are counted and not listed, and the Guest keep is downloaded from under the guests' count.
// A Castle is not built: it would list several forts, each drawn as fortBlock draws one.
import { unlockAchievement } from "../achievements.js";
import { downloadKeep } from "../download.js";
import { withProfilesLock } from "../shared/profiles-lock.js";
import { normalizeName } from "../slab/normalize.js";
import { forgetKeep, storedSavedKeepText } from "./keep-store.js";
import { describeKeep, element } from "./keep-view.js";
import { keepOfType } from "./keep-words.js";
import { ProfileChanged, saveKeepToActiveProfile } from "./profile-keeps.js";
import { takeReturnedGuestsKeep, takeReturnedKeep } from "./returned-keep.js";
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

/** A row of a file of the fort: what it is with `besideName` next to it, and `buttons` on a line
 *  of their own under that. */
function fileRow(label, besideName, buttons) {
  const item = document.createElement("li");
  const head = element("div", "keep-row-head");
  head.append(element("span", "keep-row-name", label), ...besideName);
  item.append(head, buttonLine(buttons));
  return item;
}

/** A line of buttons under what they act on. */
function buttonLine(buttons) {
  const line = element("div", "keep-row-buttons");
  line.append(...buttons);
  return line;
}

/** A keep is named by the code of the person it is for, and the Guest keep, which is every
 *  guest's, by its type. */
export const codeOf = (keep) => (keep.meta.type === "Guest" ? null : keep.meta.person) ?? keepOfType(keep.meta.type);

/** A sentence for a question about replacing or removing the keep of `profileId`, saying that
 *  the changes saved to it on the site go with it, or nothing when none are saved. */
export const savedKeepGoesToo = (profileId) => (storedSavedKeepText(profileId) === null ? "" : " The changes saved to the keep on this site, which are not in it yet, are deleted with it.");

/** Which kind of keep a stored one is, in words (keepOfType), or null when the profile holds none
 *  that reads. */
function keepKind(stored) {
  return stored.status === "keep" ? keepOfType(stored.keep.meta.type) : null;
}

const isForTheSamePerson = (stored, keep) => stored.status === "keep" && keep.meta.type === stored.keep.meta.type
  && normalizeName(keep.meta.person) === normalizeName(stored.keep.meta.person);

/** Whether the slab still makes the file the profile holds, for the same holder. */
export function slabMakesTheProfiles(stored, holders) {
  return holders.some((holder) => holder.made && isForTheSamePerson(stored, holder.keep));
}

/** What the buttons of the rows do, for one page. `replaceInput` is the page's one hidden file
 *  input behind every Upload button. `say(sentence)` puts a refusal on the page, which leaves the
 *  rows as they are. `sayOutcome(sentence)` says what an action did, draws the rows again and
 *  puts the focus on the sentence, since the button that was pressed is gone with its row; it may
 *  be awaited.
 *
 *  Each action names the profile its row was drawn for, never "whichever is active now": a list is
 *  redrawn after a moment's work, and a row of the profile before can still be on the page. */
export function keepRowActions({ replaceInput, say, sayOutcome }) {
  /** The row Upload was pressed on, `{ profileId, holder }`, until its file is chosen. */
  let keepBeingReplaced = null;
  let keepIsBeingTaken = false;

  /** `whose` names the file in the sentence said after: "RV’s keep", "the saved keep". */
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
      // The Guest keep is every guest's, so it is called by its type and never by its row's code.
      const who = holder.type === "Guest" ? "the Guest" : holder.person;
      const theirKeep = holder.type === "Guest" ? "the Guest keep" : `${holder.person}’s keep`;
      let outcome;
      try {
        const text = await file.text();
        outcome = holder.type === "Guest"
          ? await takeReturnedGuestsKeep({ profileId, text }, questionsAboutAReturnedKeep(who, theirKeep))
          : await takeReturnedKeep({ profileId, holder, text }, questionsAboutAReturnedKeep(who, theirKeep));
      } catch {
        outcome = { status: "refused", reason: "That file could not be read.", settled: null };
      }
      const becameOfTheSavedChanges = { made: "The saved slab was made the profile’s slab. ", deleted: "The saved changes were deleted. " }[outcome.settled] ?? "";
      const becameOfTheFort = { remade: " The profile’s keep was made again from it.", left: " The profile’s file was left as it is, because the slab does not make it.", none: "" };
      let sentence;
      if (outcome.status === "refused") sentence = outcome.reason;
      else if (outcome.status === "cancelled") sentence = `Nothing was taken from ${theirKeep}.`;
      else if (outcome.status === "guest-saved") {
        sentence = `${outcome.isNew ? `${outcome.name} is now a guest on the slab of profile ${profileId}, with the code ${outcome.code}.` : `${outcome.name}’s row on the slab of profile ${profileId} now says what their keep says.`}${becameOfTheFort[outcome.stored]}`;
      } else if (outcome.status === "same" && outcome.name !== undefined) sentence = `The slab already says everything that keep says of ${outcome.name}.`;
      else if (outcome.status === "same") sentence = `That keep asks for no change: ${who}’s rows in it are as they were handed out.`;
      else if (outcome.taken.length === 0) sentence = `No change from ${theirKeep} was put into the slab, which is as it was.`;
      else {
        const sendANewOne = holder.type === "Guest" ? "The Guest keep to hand out is the one the slab makes now." : `Send ${holder.person} a new keep: the one they hold was made before.`;
        sentence = `${outcome.taken.length === 1 ? "1 change" : `${outcome.taken.length} changes`} from ${theirKeep} ${outcome.taken.length === 1 ? "is" : "are"} now in the slab of profile ${profileId}.${becameOfTheFort[outcome.stored]} ${sendANewOne}`;
      }
      await sayOutcome(`${becameOfTheSavedChanges}${sentence}`);
      if (outcome.status === "taken" && outcome.notTaken.length > 0) await showKeepsChangesNotTaken(who, theirKeep, outcome.notTaken);
    } finally {
      keepIsBeingTaken = false;
      replaceInput.value = "";
    }
  });

  return { removeTheKeep, setAsTheKeep, replaceTheKeep };
}

/** The row of the file the profile holds, or null when it holds none. `stored` is what
 *  readActiveKeep gave. */
function profilesKeepRow(stored, actions) {
  const { profileId } = stored;
  if (stored.status === "keep") {
    return fileRow(`${codeOf(stored.keep)}, this profile’s keep`, [], [
      rowButton("Remove from profile", codeOf(stored.keep), () => { void actions.removeTheKeep(profileId, describeKeep(stored.keep)); }),
      rowButton("Download", codeOf(stored.keep), () => downloadKeep(stored.keep)),
    ]);
  }
  if (stored.status === "kept") {
    return fileRow("A saved keep this page cannot read", [], [rowButton("Remove from profile", "the saved keep", () => { void actions.removeTheKeep(profileId, "the saved keep"); })]);
  }
  return null;
}

/** A row for each keep among `holders` that the slab makes, the one the profile already holds
 *  left out: Set as profile’s keep beside its name, and under it Download, and Upload on a Knight's while the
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
    return fileRow(label, [
      rowButton("Set as profile’s keep", label, () => { void actions.setAsTheKeep(profileId, holder.keep, holdsAKeep); }),
    ], [
      rowButton("Download", label, () => downloadKeep(holder.keep)),
      ...(isAChampions && holder.type === "Knight" ? [rowButton("Upload", label, () => actions.replaceTheKeep(profileId, { type: holder.type, person: holder.person }))] : []),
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

/** The headings of a fort drawn inside a panel: its name, then its parts. A page whose own heading
 *  is the fort's name passes `{ fort: null, part: "h2" }`. */
const HEADINGS_IN_A_PANEL = { fort: "h3", part: "h4" };

/** One fort: its Champion's keep, its knights' keeps, and the count of its royals and of the guests it
 *  received, with the Guest keep it hands out, when it has one, to download under the guests.
 *  `holders` are everyone its slab names a keep for, and `itsOwnRow` the row of the file the
 *  profile holds when this fort's slab makes that file, or null. */
function fortBlock(fortName, holders, stored, itsOwnRow, actions, headings) {
  const isAChampions = stored.status === "keep" && stored.keep.meta.type === "Champion";
  const block = element("div", "saved-fort");
  if (headings.fort !== null) block.appendChild(element(headings.fort, null, `Fort: ${fortName}`));
  const ownType = itsOwnRow === null ? null : stored.keep.meta.type;
  const rowsOf = (type) => [
    ...(ownType === type ? [itsOwnRow] : []),
    ...madeKeepRows(holders.filter((holder) => holder.type === type), stored, actions),
  ];
  // The row of the Guest keep is a file to hand out and nobody's own, so it is not counted as a guest.
  const countOf = (type) => holders.filter((holder) => holder.type === type && !holder.made).length;

  block.appendChild(element(headings.part, null, "Champion’s keep"));
  const championsRows = rowsOf("Champion");
  block.appendChild(championsRows.length > 0 ? rowList(championsRows) : element("p", "muted", "The slab names no Champion, so it makes no Champion’s keep."));

  block.appendChild(element(headings.part, null, "Keeps"));
  // The Guest keep is listed here only as the profile's own file.
  const keepRows = [...rowsOf("Knight"), ...(ownType === "Guest" ? [itsOwnRow] : [])];
  block.appendChild(keepRows.length > 0 ? rowList(keepRows) : element("p", "muted", "The slab names no knight to make a keep for."));

  block.appendChild(element("p", null, `Royals — ${countOf("Royal")}`));
  block.appendChild(element("p", null, `Guests — ${countOf("Guest")}`));
  // A guest's file comes back to the fort's Champion, as a knight's keep does.
  const guests = holders.find((holder) => holder.type === "Guest" && holder.made);
  if (guests) {
    // With the Guest keep as the profile's own file, its row above has a Download of its own.
    const label = ownType === "Guest" ? `${codeOf(guests.keep)}, as the slab makes it` : codeOf(guests.keep);
    block.appendChild(buttonLine([
      rowButton("Download", label, () => downloadKeep(guests.keep)),
      ...(isAChampions ? [rowButton("Upload", label, () => actions.replaceTheKeep(stored.profileId, { type: "Guest", person: guests.person }))] : []),
    ]));
  }
  return block;
}

/** The words that say which kind of keep the profile holds, to lead a page's sentence about it;
 *  or null when what is stored does not read, which has a reason of its own to say. */
export function keepKindWords(stored) {
  const kind = keepKind(stored);
  if (kind !== null) return `Keep: a ${kind}.`;
  return stored.status === "none" ? "Keep: none yet." : null;
}

/** What is saved on a profile, as elements to put on a page: the file it holds, and the fort its
 *  slab builds. `stored` is what readActiveKeep gave, and `made` is null with no slab saved, and
 *  otherwise what keepsOfSlab resolved for it with the fort's name added as `fortName`.
 *  `headings` are the tags of the fort's headings. */
export function savedFileBlocks(stored, made, actions, headings = HEADINGS_IN_A_PANEL) {
  const blocks = [];
  const itsOwnRow = profilesKeepRow(stored, actions);
  const isOfTheFort = made?.ok === true && stored.status === "keep" && slabMakesTheProfiles(stored, made.holders);
  // A file the saved slab does not make, a keep handed over from another fort for one, stands on its own.
  if (itsOwnRow !== null && !isOfTheFort) blocks.push(rowList([itsOwnRow]));
  if (made?.ok) blocks.push(fortBlock(made.fortName, made.holders, stored, isOfTheFort ? itsOwnRow : null, actions, headings));
  else if (made) blocks.push(element("p", "muted", `The saved slab no longer makes keeps: ${made.reason}`));
  return blocks;
}
