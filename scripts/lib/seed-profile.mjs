/**
 * Installed before a page loads: this browser's one profile has these letters, color and looks by
 * game, so nothing asks its player who they are. `context.addInitScript(seedProfile, player)`.
 */
export function seedProfile({ name = "Bramble", code, color, looks }) {
  localStorage.setItem("fortknight.user-settings", JSON.stringify({
    schemaVersion: 3, activeWeightsId: name,
    weightsProfiles: { [name]: { id: name, questionnaire: { answers: {} }, player: { code, color, looks } } },
  }));
}
