// The player's forms on the Profile page: the active profile's code, color and picture, and its look
// in each game. The page is built with every choice in it, and this fills in what the profile holds.
import { savePlayer } from "./save-player.js";
import { parsePlayerCode, playerOf, profilePictureOf, suggestPlayerCode } from "./shared/player-code.js";
import { activeWeights, loadSettings, takenPlayerCodes } from "./shared/user-settings.js";
import { goTogether, pictureOf, wornLook } from "./wardrobe.js";

const checkedValue = (form, name) => form.querySelector(`input[name="${name}"]:checked`)?.value;

function check(form, name, value) {
  for (const radio of form.querySelectorAll(`input[name="${name}"]`)) radio.checked = radio.value === value;
}

/** Make a form save, one save at a time, saying how it went in the form's own status line. Returns
 *  the form as a section for the page's check marks (save-marks.js): it is edited from the first
 *  thing changed in it until a save that leaves nothing unsaved, or until `forget` is called
 *  because the form was filled in again. */
function savableSection(form, status, save) {
  const button = form.querySelector('button[type="submit"]');
  let isEdited = false;
  const edited = () => { isEdited = true; };
  form.addEventListener("input", edited);
  form.addEventListener("change", edited);
  const run = async () => {
    if (button.getAttribute("aria-disabled") === "true") return false;
    button.setAttribute("aria-disabled", "true"); // `disabled` would drop the keyboard's place
    status.textContent = "Saving…";
    try {
      status.textContent = await save();
      isEdited = status.textContent !== "Saved.";
      // Something changed while it was saving is not saved, and a page saving every section stops here.
      return !isEdited;
    } catch (error) {
      status.textContent = error.message;
      return false;
    } finally {
      button.removeAttribute("aria-disabled");
    }
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void run();
  });
  return { mark: form.querySelector(".save-mark"), rest: button, isEdited: () => isEdited, save: run, forget: () => { isEdited = false; } };
}

/** Draw `look`, a look the wardrobe offers, into `element`, and say it in words on it. */
export function drawLook(element, wardrobe, look) {
  const { pictures, label } = pictureOf(wardrobe, look);
  element.setAttribute("aria-label", label);
  element.replaceChildren(...pictures.map((source) => Object.assign(new Image(192, 192), { src: source, alt: "" })));
}

/** One game's form, which saves to `page.profileId`. Its section also has `fill(saved)`, which
 *  shows the look a profile has saved for the game. */
function startGame(form, wardrobe, page, onSaved) {
  const { slug, places, looks } = wardrobe;
  const status = form.querySelector("[data-status]");
  const preview = form.querySelector("[data-preview]");
  const gearGroups = [...form.querySelectorAll("[data-gear-of]")];
  const gearName = (base, place) => `${slug}-${place}-${base}`;
  const chosen = () => {
    const base = checkedValue(form, `${slug}-look`);
    const look = { base, accessory: null };
    for (const { id: place } of places) {
      const piece = checkedValue(form, gearName(base, place));
      if (piece) look[place] = piece;
    }
    return look;
  };

  const draw = () => {
    const look = chosen();
    for (const group of gearGroups) group.hidden = group.dataset.gearOf !== look.base;
    drawLook(preview, wardrobe, look);
  };

  /** Put on whatever is wanted in each place, as far as `base` has it and it goes with `first`, then
   *  with what is on already. */
  const wear = (base, wanted, first) => {
    const { gear } = looks.find((candidate) => candidate.id === base);
    const worn = [];
    for (const place of [first, ...places.map(({ id }) => id).filter((id) => id !== first)]) {
      const piece = gear.find((item) => item.place === place && item.id === wanted[place]);
      const isWorn = piece !== undefined && worn.every((other) => goTogether(wardrobe, piece.id, other));
      if (isWorn) worn.push(piece.id);
      check(form, gearName(base, place), isWorn ? piece.id : "");
    }
  };

  let wanted;
  const fill = (saved) => {
    const worn = wornLook(wardrobe, saved);
    check(form, `${slug}-look`, worn.base);
    wanted = worn;
    for (const look of looks) wear(look.id, look.id === worn.base ? worn : {}, places[0].id);
    draw();
    if (saved === undefined) status.textContent = "Not set up yet.";
    else status.textContent = worn.isOffered ? "" : "The game no longer has the look you saved, so you wear this one. Yours is kept until you save another.";
  };

  form.addEventListener("change", (event) => {
    const base = checkedValue(form, `${slug}-look`);
    const { place } = event.target.dataset;
    if (place !== undefined) wanted = { ...chosen(), [place]: event.target.value };
    wear(base, wanted, place ?? places[0].id);
    // What just came off for this piece must not come back with the next look.
    if (place !== undefined) wanted = chosen();
    draw();
    status.textContent = "Not saved yet.";
  });

  const section = savableSection(form, status, async () => {
    const look = chosen();
    await savePlayer({ profileId: page.profileId, look, gameSlug: slug });
    onSaved();
    // A choice made while this was saving is not the one that was saved.
    return JSON.stringify(chosen()) === JSON.stringify(look) ? "Saved." : "Not saved yet.";
  });
  return { ...section, fill };
}

/** Make the page's forms save, and fill them in. `wardrobes` is what readGameWardrobes gave the
 *  page's build. `onSaved` runs after each save that was kept. Returns `{ sections, fill }`: the
 *  forms as sections for the page's check marks (save-marks.js), the player's first, and a function
 *  that fills every form in again from the active profile, for when another became active without
 *  the page loading again. */
export function startPlayerPage(wardrobes, onSaved = () => {}) {
  // Another tab can switch the active profile, so every save names the one the forms were filled from.
  const page = { profileId: null };
  // Only what was changed here is saved, so a change made in another tab since is not undone.
  const saved = {};

  const form = document.getElementById("playerForm");
  const status = document.getElementById("playerStatus");
  const codeInput = document.getElementById("playerCode");
  // A picture this page has no choice for checks nothing, and is kept until another is chosen.
  const chosenPicture = () => checkedValue(form, "picture") ?? saved.picture;
  form.addEventListener("input", () => { status.textContent = "Not saved yet."; });

  const ofThePlayer = savableSection(form, status, async () => {
    const code = parsePlayerCode(codeInput.value);
    if (code === null) {
      codeInput.focus();
      throw new Error("A code is 1 to 3 letters or numbers.");
    }
    const color = checkedValue(form, "color");
    const picture = chosenPicture();
    const typedCode = codeInput.value;
    const changes = { profileId: page.profileId };
    if (code !== saved.code) changes.code = code;
    if (color !== saved.color) changes.color = color;
    if (picture !== saved.picture) changes.picture = picture || null;
    await savePlayer(changes);
    Object.assign(saved, { code, color, picture });
    onSaved();
    // What was typed while this was saving stays, and is not the one that was saved.
    if (codeInput.value !== typedCode || checkedValue(form, "color") !== color || chosenPicture() !== picture) return "Not saved yet.";
    codeInput.value = code;
    return "Saved.";
  });

  const ofTheGames = wardrobes.map((wardrobe) => (
    startGame(document.querySelector(`form[data-slug="${wardrobe.slug}"]`), wardrobe, page, onSaved)
  ));
  const sections = [ofThePlayer, ...ofTheGames];

  const fill = () => {
    const settings = loadSettings();
    const profile = activeWeights(settings);
    const player = playerOf(profile);
    page.profileId = settings.activeWeightsId;
    Object.assign(saved, { code: player.code, color: player.color, picture: profilePictureOf(profile) ?? "" });
    check(form, "picture", saved.picture);
    check(form, "color", player.color);
    codeInput.value = player.code ?? suggestPlayerCode(page.profileId, takenPlayerCodes(settings));
    status.textContent = player.code === undefined ? "Your code is a suggestion until you save." : "";
    wardrobes.forEach((wardrobe, index) => ofTheGames[index].fill(player.looks[wardrobe.slug]));
    for (const section of sections) section.forget();
  };
  fill();
  return { sections, fill };
}
