// The keeps a slab makes: the one path from a spreadsheet's bytes to keeps, for every page that
// lists them.
import { chisel } from "../slab/chisel.js";
import { readSlab } from "../slab/read-slab.js";
import { keepHolders, makeKeep } from "./make-keep.js";

/** Read a slab's bytes and make its keeps. Resolves { ok: false, reason } when the slab is refused,
 *  and otherwise { ok: true, holders }, one for each person the slab names a keep for:
 *  { person, type, made, keep }, where `keep` is there only when that type of keep is made today. */
export async function keepsOfSlab(bytes) {
  const slab = await readSlab(bytes);
  if (!slab.ok) return { ok: false, reason: slab.reason };
  const stones = chisel(slab);
  return {
    ok: true,
    holders: keepHolders(stones).map((holder) => (holder.made ? { ...holder, keep: makeKeep(stones, holder) } : holder)),
  };
}
