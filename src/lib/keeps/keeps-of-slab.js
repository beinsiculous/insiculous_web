// The keeps a slab makes: the one path from a spreadsheet's bytes to keeps, for every page that
// lists them.
import { chisel } from "../slab/chisel.js";
import { readSlab } from "../slab/read-slab.js";
import { keepHolders, makeKeep } from "./make-keep.js";

/** Read a slab's bytes and make its keeps. `fortName` is the fort's name, which only the slab's file
 *  name gives (fortNameOfSlab), so it has no default here: a page that forgot it would refuse every
 *  fort whose slab says its own name. Resolves { ok: false, reason } when the slab is refused, and
 *  otherwise { ok: true, holders }, one for each person the slab names a keep for:
 *  { person, type, made, keep }, where `keep` is there only when that type of keep is made today. */
export async function keepsOfSlab(bytes, fortName) {
  if (typeof fortName !== "string" || fortName.trim() === "") throw new TypeError("keepsOfSlab needs the fort's name.");
  const slab = await readSlab(bytes, fortName);
  if (!slab.ok) return { ok: false, reason: slab.reason };
  const stones = chisel(slab);
  return {
    ok: true,
    holders: keepHolders(stones).map((holder) => (holder.made ? { ...holder, keep: makeKeep(stones, holder, fortName) } : holder)),
  };
}
