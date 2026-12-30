// The doctors as a graph: a dot for each, and a line between two who are family, whom M has connected by
// hand, or who are in episodes together. Counted at build time from the same data the profiles draw.
import { doctors, episodes } from './data';
import type { Doctor } from './data';

export interface Tie {
  /** The two doctors' slugs, in alphabetical order. */
  a: string;
  b: string;
  /** Episodes both are in. */
  episodes: number;
  /** What b is to a, and a to b, when they are family: 'husband', 'half-sister', 'Married'. */
  bToA: string[];
  aToB: string[];
  /** M's connections between the two that are not family: 'Best friends', 'Hooked up'. */
  kinds: string[];
}

/** Someone drawn beside a doctor: on the profile's ring, or in a list. */
export interface Beside {
  name: string;
  slug: string;
  picture: string | null;
  words: string;
  family: boolean;
}

const BY_SLUG = new Map(doctors.map((doctor) => [doctor.slug, doctor]));

function countedTies(): Tie[] {
  const ties = new Map<string, Tie>();
  const tieOf = (one: string, other: string) => {
    const [a, b] = one < other ? [one, other] : [other, one];
    const key = `${a} ${b}`;
    if (!ties.has(key)) ties.set(key, { a, b, episodes: 0, bToA: [], aToB: [], kinds: [] });
    return ties.get(key)!;
  };
  const add = (list: string[], word: string) => {
    if (!list.includes(word)) list.push(word);
  };
  for (const episode of episodes) {
    for (let first = 0; first < episode.cast.length; first += 1) {
      for (let second = first + 1; second < episode.cast.length; second += 1) {
        tieOf(episode.cast[first], episode.cast[second]).episodes += 1;
      }
    }
  }
  for (const doctor of doctors) {
    for (const relative of doctor.family) {
      if (!relative.slug || relative.slug === doctor.slug) continue;
      const tie = tieOf(doctor.slug, relative.slug);
      add(tie.a === doctor.slug ? tie.bToA : tie.aToB, relative.relation);
    }
    for (const connection of doctor.connections) {
      if (!BY_SLUG.has(connection.with.slug) || connection.with.slug === doctor.slug) continue;
      const tie = tieOf(doctor.slug, connection.with.slug);
      if (connection.family) add(tie.a === doctor.slug ? tie.bToA : tie.aToB, connection.kind);
      else add(tie.kinds, connection.kind);
    }
  }
  return [...ties.values()].sort((one, other) => other.episodes - one.episodes || one.a.localeCompare(other.a) || one.b.localeCompare(other.b));
}

/** Every tie between two doctors with a profile, most episodes together first. */
export const ties = countedTies();

export const isFamily = (tie: Tie) => tie.aToB.length > 0 || tie.bToA.length > 0;

/** 'husband, 312 episodes together', 'Best friends, 1 episode together'. */
export function tieInWords(episodesTogether: number, labels: string[]): string {
  const together = episodesTogether === 0 ? [] : [episodesTogether === 1 ? '1 episode together' : `${episodesTogether} episodes together`];
  return [...labels, ...together].join(', ');
}

/** The doctors on one doctor's ring (M: doctors only, so family with no profile is left to the profile's Family
 *  list): close family first, as many as closeFamily allows, then whoever M connected
 *  them to, then those they share the most episodes with, up to the limit. */
export function besideOf(doctor: Doctor, limit: number, closeFamily: number): Beside[] {
  const mine = ties.filter((tie) => tie.a === doctor.slug || tie.b === doctor.slug);
  const tieWith = new Map(mine.map((tie) => [tie.a === doctor.slug ? tie.b : tie.a, tie]));
  const wordsFor = (slug: string, lead: string[]) => {
    const tie = tieWith.get(slug);
    return tieInWords(tie?.episodes ?? 0, [...lead, ...(tie?.kinds ?? [])]);
  };
  const family: Beside[] = doctor.family
    .filter((relative) => relative.close && relative.slug && BY_SLUG.has(relative.slug))
    .slice(0, closeFamily)
    .map((relative) => ({
      name: relative.name,
      slug: relative.slug!,
      picture: BY_SLUG.get(relative.slug!)!.picture,
      words: wordsFor(relative.slug!, [relative.relation]),
      family: true,
    }));
  const taken = new Set(family.map((beside) => beside.slug));
  const others: Beside[] = mine
    .map((tie) => ({ tie, other: BY_SLUG.get(tie.a === doctor.slug ? tie.b : tie.a)! }))
    .filter(({ other }) => !taken.has(other.slug))
    .sort((one, other) => Number(other.tie.kinds.length > 0) - Number(one.tie.kinds.length > 0))
    .map(({ tie, other }) => {
      const theirs = tie.a === doctor.slug ? tie.bToA : tie.aToB;
      return { name: other.name, slug: other.slug, picture: other.picture, words: wordsFor(other.slug, theirs), family: theirs.length > 0 };
    });
  return [...family, ...others].slice(0, limit);
}
