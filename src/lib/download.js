// Handing the visitor a file made in the browser. Nothing is uploaded: the bytes go from memory to
// the browser's own download.
import { slugifyId } from "./shared/user-settings.js";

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

/** Download a keep as its JSON file, and return the file's name. */
export function downloadKeep(keep) {
  const name = `fort-knight-keep-${slugifyId(`${keep.meta.type} ${keep.meta.person ?? ""}`)}.json`;
  downloadFile(name, [JSON.stringify(keep, null, 2) + "\n"], "application/json");
  return name;
}
