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

const SAME_CLASS = 'residency class';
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
    // The cast lists everyone with a profile; only the surgeons are on the graph.
    const cast = episode.cast.filter((slug) => BY_SLUG.has(slug));
    for (let first = 0; first < cast.length; first += 1) {
      for (let second = first + 1; second < cast.length; second += 1) {
        tieOf(cast[first], cast[second]).episodes += 1;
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
      if (!relative.slug || !BY_SLUG.has(relative.slug) || relative.slug === doctor.slug) continue;
      const tie = tieOf(doctor.slug, relative.slug);
      add(tie.a === doctor.slug ? tie.bToA : tie.aToB, relative.relation);
    }
    // Two of one residency class are tied as family is (M), wherever each is on the other's list of the class.
    for (const internClass of doctor.internClasses) {
      for (const intern of classmatesShown(doctor, internClass.interns)) {
        if (!intern.slug || !BY_SLUG.has(intern.slug) || intern.slug === doctor.slug) continue;
        const tie = tieOf(doctor.slug, intern.slug);
        add(tie.a === doctor.slug ? tie.bToA : tie.aToB, SAME_CLASS);
      }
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

/** Where a relative comes in a profile's family (M): spouses, then children, then siblings, then parents, then
 *  everyone else, an ex-spouse and an in-law among them. Within one of those the wiki's order stands. */
function familyRank(relative: Doctor['family'][number]): number {
  const relation = relative.relation.toLowerCase();
  if (/^ex-|in-law|grand|god/.test(relation)) return 4;
  if (/^(wife|husband)/.test(relation)) return 0;
  if (relative.child || /^step-?(son|daughter|child)/.test(relation)) return 1;
  if (/sibling|sister|brother/.test(relation)) return 2;
  if (/parent|mother|father/.test(relation)) return 3;
  return 4;
}

/** The family a profile lists (M: the pages are about the surgeons and their patients): whoever of them has a
 *  profile, and a child who has none, who is there to lead to the child's other parents among the surgeons. */
export function familyShown(doctor: Doctor): FamilyShown[] {
  return doctor.family
    .filter((relative) => relative.slug || relative.child)
    .map((relative, listed) => ({ relative, listed }))
    .sort((one, other) => familyRank(one.relative) - familyRank(other.relative) || one.listed - other.listed)
    .map(({ relative }) => relative)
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

/** A doctor's class as their own profile lists it, under Residency class (M: those who joined at the merger were
 *  never interns with the class, and finished residency with it). The wiki's list of a class is taken as it is (M: "Go
 *  off that list"). Someone M put in the class joined it later, as the interns of the hospital that merged in did,
 *  so they and another of the class are on each other's lists only if they share an episode: those interns never
 *  met the one who had died. An episode aired after the year either died in is no meeting, since the dead come
 *  back in dreams and flashbacks. */
export function classmatesShown(doctor: Doctor, interns: Doctor['internClasses'][number]['interns']) {
  const met = (other: Doctor) => {
    const lastYear = Math.min(doctor.diedYear ?? Infinity, other.diedYear ?? Infinity);
    return episodes.some((episode) => Number(episode.airDate.slice(0, 4)) <= lastYear && episode.cast.includes(doctor.slug) && episode.cast.includes(other.slug));
  };
  const joinedLater = interns.some((intern) => intern.slug === doctor.slug && intern.byHand);
  return interns.filter((intern) => intern.slug === doctor.slug || !(joinedLater || intern.byHand) || !intern.slug || !BY_SLUG.has(intern.slug) || met(BY_SLUG.get(intern.slug)!));
}

/** Every doctor this one is credited on a case with, most cases first, then by name. */
export function casesSharedWith(doctor: Doctor): { name: string; slug: string; count: number }[] {
  return ties
    .filter((tie) => tie.cases > 0 && (tie.a === doctor.slug || tie.b === doctor.slug))
    .map((tie) => ({ other: BY_SLUG.get(tie.a === doctor.slug ? tie.b : tie.a)!, count: tie.cases }))
    .sort((one, other) => other.count - one.count || one.other.name.localeCompare(other.other.name))
    .map(({ other, count }) => ({ name: other.name, slug: other.slug, count }));
}
