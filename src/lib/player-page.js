// The player page (src/pages/profile/player.astro): the active profile's name, code, color and look in
// each game. The page is built with every choice in it, and this fills in what the profile holds.
import { renamePlayer, savePlayer } from "./save-player.js";
import { parsePlayerCode, playerOf, suggestPlayerCode } from "./shared/player-code.js";
import { activeWeights, loadSettings, slugifyId, takenPlayerCodes } from "./shared/user-settings.js";
import { goTogether, pictureOf, wornLook } from "./wardrobe.js";

const checkedValue = (form, name) => form.querySelector(`input[name="${name}"]:checked`)?.value;

function check(form, name, value) {
  for (const radio of form.querySelectorAll(`input[name="${name}"]`)) radio.checked = radio.value === value;
}

/** Run one save at a time for a form, and say how it went in the form's own status line. */
function onSubmit(form, status, save) {
  const button = form.querySelector('button[type="submit"]');
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.getAttribute("aria-disabled") === "true") return;
    button.setAttribute("aria-disabled", "true"); // `disabled` would drop the keyboard's place
    status.textContent = "Saving…";
    try {
      status.textContent = await save();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.removeAttribute("aria-disabled");
    }
  });
}

/** One game's form. It saves to `page.profileId` once `page.playerSave` settles, which can rename it. */
function startGame(form, wardrobe, page, saved) {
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
    const { pictures, label } = pictureOf(wardrobe, look);
    preview.setAttribute("aria-label", label);
    preview.replaceChildren(...pictures.map((source) => Object.assign(new Image(192, 192), { src: source, alt: "" })));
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

  const worn = wornLook(wardrobe, saved);
  check(form, `${slug}-look`, worn.base);
  let wanted = worn;
  for (const look of looks) wear(look.id, look.id === worn.base ? worn : {}, places[0].id);
  draw();
  if (saved === undefined) status.textContent = "Not set up yet.";
  else if (!worn.isOffered) status.textContent = "The game no longer has the look you saved, so you wear this one. Yours is kept until you save another.";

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

  onSubmit(form, status, async () => {
    const look = chosen();
    await page.playerSave;
    await savePlayer({ profileId: page.profileId, look, gameSlug: slug });
    // A choice made while this was saving is not the one that was saved.
    return JSON.stringify(chosen()) === JSON.stringify(look) ? "Saved." : "Not saved yet.";
  });
}

/** Fill in the page and make it save. `wardrobes` is what readGameWardrobes gave the page's build. */
export function startPlayerPage(wardrobes) {
  const settings = loadSettings();
  // Another tab can switch the active profile, so everything here names the one this page opened with.
  const page = { profileId: settings.activeWeightsId, playerSave: Promise.resolve() };
  const player = playerOf(activeWeights(settings));

  const form = document.getElementById("playerForm");
  const status = document.getElementById("playerStatus");
  const nameInput = document.getElementById("playerName");
  const codeInput = document.getElementById("playerCode");
  nameInput.value = page.profileId;
  codeInput.value = player.code ?? suggestPlayerCode(page.profileId, takenPlayerCodes(settings));
  check(form, "color", player.color);
  if (player.code === undefined) status.textContent = "Your code is a suggestion until you save.";
  form.addEventListener("input", () => { status.textContent = "Not saved yet."; });

  // Only what was changed here is saved, so a change made in another tab since is not undone.
  const saved = { code: player.code, color: player.color };
  onSubmit(form, status, async () => {
    const code = parsePlayerCode(codeInput.value);
    if (code === null) {
      codeInput.focus();
      throw new Error("A code is 1 to 3 letters or numbers.");
    }
    const color = checkedValue(form, "color");
    const typed = [nameInput.value, codeInput.value];
    const changes = { profileId: page.profileId };
    if (code !== saved.code) changes.code = code;
    if (color !== saved.color) changes.color = color;
    const isRenamed = slugifyId(typed[0]) !== page.profileId;
    const save = isRenamed ? renamePlayer({ ...changes, name: typed[0] }) : savePlayer(changes);
    page.playerSave = save.then((id) => { page.profileId = id; }, () => {});
    await save;
    await page.playerSave;
    Object.assign(saved, { code, color });
    // What was typed while this was saving stays, and is not the one that was saved.
    if (nameInput.value !== typed[0] || codeInput.value !== typed[1] || checkedValue(form, "color") !== color) return "Not saved yet.";
    nameInput.value = page.profileId;
    codeInput.value = code;
    return "Saved.";
  });

  for (const wardrobe of wardrobes) {
    startGame(document.querySelector(`form[data-slug="${wardrobe.slug}"]`), wardrobe, page, player.looks[wardrobe.slug]);
  }
}
