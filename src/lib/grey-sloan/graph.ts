// The doctors as a graph: a dot for each, and a line between two who are family, whom M has connected by
// hand, who worked a case together, or who are in episodes together, in that order of weight (M). Counted at build time from the same data the profiles draw.
import { doctors, episodes } from './data';
import type { Doctor } from './data';

export interface Tie {
  /** The two doctors' slugs, in alphabetical order. */
  a: string;
  b: string;
  /** Episodes both are in. */
  episodes: number;
  /** Cases both are credited on. */
  cases: number;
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
  /** They worked a case together. */
  cases: boolean;
}

const BY_SLUG = new Map(doctors.map((doctor) => [doctor.slug, doctor]));

function countedTies(): Tie[] {
  const ties = new Map<string, Tie>();
  const tieOf = (one: string, other: string) => {
    const [a, b] = one < other ? [one, other] : [other, one];
    const key = `${a} ${b}`;
    if (!ties.has(key)) ties.set(key, { a, b, episodes: 0, cases: 0, bToA: [], aToB: [], kinds: [] });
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
    for (const oneCase of episode.cases) {
      const credited = [...new Set(oneCase.doctors.map((doctor) => doctor.slug).filter((slug): slug is string => Boolean(slug) && BY_SLUG.has(slug!)))];
      for (let first = 0; first < credited.length; first += 1) {
        for (let second = first + 1; second < credited.length; second += 1) {
          tieOf(credited[first], credited[second]).cases += 1;
        }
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

/** 'husband, 40 cases together, 312 episodes together', 'Best friends, 1 episode together'. */
export function tieInWords(casesTogether: number, episodesTogether: number, labels: string[]): string {
  const counted = (count: number, one: string, many: string) => (count === 0 ? [] : [count === 1 ? `1 ${one} together` : `${count} ${many} together`]);
  return [...labels, ...counted(casesTogether, 'case', 'cases'), ...counted(episodesTogether, 'episode', 'episodes')].join(', ');
}

/** A doctor's family as a profile lists it. */
export interface FamilyShown {
  name: string;
  slug: string | null;
  relation: string;
  /** For a child with no profile: the other doctors whose child this also is, and what the child is to each. */
  alsoOf: { name: string; slug: string; relation: string }[];
}

/** The wiki says of some children who the other parent is ("with Callie and Arizona") in place of what the child is. */
const relationOfChild = (relative: Doctor['family'][number]) => (relative.child && relative.relation.startsWith('with ') ? 'child' : relative.relation);

/** The family a profile lists (M: the pages are about the doctors and their patients): the doctors among
 *  them, and a child who is no doctor, who is there to lead to the child's other parents among the doctors. */
export function familyShown(doctor: Doctor): FamilyShown[] {
  return doctor.family
    .filter((relative) => (relative.slug && BY_SLUG.has(relative.slug)) || relative.child)
    .map((relative) => ({
      name: relative.name,
      slug: relative.slug,
      relation: relationOfChild(relative),
      alsoOf: relative.slug
        ? []
        : doctors.flatMap((other) => {
            const theirs = other.slug === doctor.slug ? undefined : other.family.find((child) => child.child && !child.slug && child.name === relative.name);
            return theirs ? [{ name: other.name, slug: other.slug, relation: relationOfChild(theirs) }] : [];
          }),
    }));
}

/** The doctors on one doctor's ring (M: doctors only, so family with no profile is left to the profile's Family
 *  list): close family first, as many as closeFamily allows, then whoever M connected
 *  them to, then those they worked the most cases with, then those they share the most episodes with, up to the limit. */
export function besideOf(doctor: Doctor, limit: number, closeFamily: number): Beside[] {
  const mine = ties.filter((tie) => tie.a === doctor.slug || tie.b === doctor.slug);
  const tieWith = new Map(mine.map((tie) => [tie.a === doctor.slug ? tie.b : tie.a, tie]));
  const wordsFor = (slug: string, lead: string[]) => {
    const tie = tieWith.get(slug);
    return tieInWords(tie?.cases ?? 0, tie?.episodes ?? 0, [...lead, ...(tie?.kinds ?? [])]);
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
      cases: (tieWith.get(relative.slug!)?.cases ?? 0) > 0,
    }));
  const taken = new Set(family.map((beside) => beside.slug));
  const others: Beside[] = mine
    .map((tie) => ({ tie, other: BY_SLUG.get(tie.a === doctor.slug ? tie.b : tie.a)! }))
    .filter(({ other }) => !taken.has(other.slug))
    .sort((one, other) => Number(other.tie.kinds.length > 0) - Number(one.tie.kinds.length > 0) || other.tie.cases - one.tie.cases)
    .map(({ tie, other }) => {
      const theirs = tie.a === doctor.slug ? tie.bToA : tie.aToB;
      return { name: other.name, slug: other.slug, picture: other.picture, words: wordsFor(other.slug, theirs), family: theirs.length > 0, cases: tie.cases > 0 };
    });
  return [...family, ...others].slice(0, limit);
}
