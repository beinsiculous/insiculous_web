// Handing the visitor a file made in the browser. Nothing is uploaded: the bytes go from memory to
// the browser's own download.

/** `text` as part of a file's name: a character a file system refuses becomes a hyphen. */
function inAFileName(text) {
  return String(text).replace(/[\\/:*?"<>|\x00-\x1f]/g, "-");
}

/** Start a download of `parts` (what a Blob takes) under `name`. */
export function downloadFile(name, parts, type) {
  const address = URL.createObjectURL(new Blob(parts, { type }));
  const link = document.createElement("a");
  link.href = address;
  link.download = name;
  link.click();
  // Not revoked at once: outside Chromium the download starts after this function returns, and an
  // address revoked by then downloads nothing.
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}

/** What a keep's files are named by: its person's code, an underscore, its fort's name. A keep for
 *  nobody by name, the Champion's of a fort that lists no people, says Champion where the code would
 *  be, and the Guest keep, which is every guest's, says Guest. */
function personAndFort(keep) {
  const named = typeof keep.meta.person === "string" && keep.meta.person.trim() !== "" ? keep.meta.person : "Champion";
  const person = keep.meta.type === "Guest" ? "Guest" : named;
  return `${inAFileName(person)}_${inAFileName(keep.meta.fort)}`;
}

/** A keep's file name. */
export function keepFileName(keep) {
  return `${personAndFort(keep)}.json`;
}

/** The file name of the moss of `profileId`: named as the profile's keep is, or by the profile when
 *  it holds none and `keep` is null. */
export function mossFileName(keep, profileId) {
  return `${keep === null ? inAFileName(profileId) : personAndFort(keep)}_moss.json`;
}

/** A slab's file name: its fort's name. */
export function slabFileName(fortName) {
  return `${inAFileName(fortName)}.xlsx`;
}

/** Download a keep as its JSON file, and return the file's name. */
export function downloadKeep(keep) {
  const name = keepFileName(keep);
  downloadFile(name, [JSON.stringify(keep, null, 2) + "\n"], "application/json");
  return name;
}
