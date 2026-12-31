// The places as a graph: a dot for each, and a line between two that have people in common (M: "Locations
// are connected by shared connected people"). Counted at build time from the same list the page draws.
import { locations } from './data';

export interface PlaceTie {
  /** Indexes into locations, the lower first. */
  a: number;
  b: number;
  /** The people in both, doctors first as each place lists them. */
  shared: string[];
}


// A doctor and a patient of the same name are two people.
const peopleOf = locations.map((location) => new Map(location.people.map((person) => [`${person.kind} ${person.slug ?? person.name}`, person.name])));

function countedTies(): PlaceTie[] {
  const ties: PlaceTie[] = [];
  for (let first = 0; first < locations.length; first += 1) {
    for (let second = first + 1; second < locations.length; second += 1) {
      const shared = [...peopleOf[first]].filter(([key]) => peopleOf[second].has(key)).map(([, name]) => name);
      if (shared.length > 0) ties.push({ a: first, b: second, shared });
    }
  }
  return ties.sort((one, other) => other.shared.length - one.shared.length || one.a - other.a || one.b - other.b);
}

/** Every pair of places with somebody in common, the most in common first. */
export const placeTies = countedTies();
