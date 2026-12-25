// The one error a slab can be refused with. Every refusal is a single plain sentence a Champion can act on
// without a developer: it names the tab and the cell wherever there is one to name. Anything else thrown
// while reading a slab is a bug in the reader, and is left to surface as one.

export class SlabRefusal extends Error {
  constructor(reason) {
    super(reason);
    this.name = "SlabRefusal";
  }
}
