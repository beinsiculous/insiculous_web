// The doctors as a graph: a dot for each, and a line between two who are credited on the same case or
// whom M has connected by hand. Counted at build time from the same cases the profiles count.
import { doctors, episodes } from './data';
import type { Doctor } from './data';

export interface Tie {
  /** The two doctors' slugs, in alphabetical order. */
  a: string;
  b: string;
  /** Cases both are credited on. */
  cases: number;
  /** M's connections between the two: 'Married', 'Best friends'... */
  kinds: string[];
}

export interface Colleague {
  doctor: Doctor;
  cases: number;
  kinds: string[];
}

function countedTies(): Tie[] {
  const profiled = new Set(doctors.map((doctor) => doctor.slug));
  const ties = new Map<string, Tie>();
  const tieOf = (one: string, other: string) => {
    const [a, b] = one < other ? [one, other] : [other, one];
    const key = `${a} ${b}`;
    if (!ties.has(key)) ties.set(key, { a, b, cases: 0, kinds: [] });
    return ties.get(key)!;
  };
  for (const episode of episodes) {
    for (const patientCase of episode.cases) {
      const onIt = [...new Set(patientCase.doctors.map((doctor) => doctor.slug).filter((slug): slug is string => Boolean(slug) && profiled.has(slug!)))];
      for (let first = 0; first < onIt.length; first += 1) {
        for (let second = first + 1; second < onIt.length; second += 1) {
          tieOf(onIt[first], onIt[second]).cases += 1;
        }
      }
    }
  }
  for (const doctor of doctors) {
    for (const connection of doctor.connections) {
      if (!profiled.has(connection.with.slug) || connection.with.slug === doctor.slug) continue;
      const tie = tieOf(doctor.slug, connection.with.slug);
      if (!tie.kinds.includes(connection.kind)) tie.kinds.push(connection.kind);
    }
  }
  return [...ties.values()].sort((one, other) => other.cases - one.cases || one.a.localeCompare(other.a) || one.b.localeCompare(other.b));
}

/** Every tie between two doctors with a profile, most cases together first. */
export const ties = countedTies();

const BY_SLUG = new Map(doctors.map((doctor) => [doctor.slug, doctor]));

/** The people around one doctor: everyone M connected them to, then those they worked the most cases with, up to the limit. */
export function colleaguesOf(slug: string, limit: number): Colleague[] {
  const around = ties
    .filter((tie) => tie.a === slug || tie.b === slug)
    .map((tie) => ({ doctor: BY_SLUG.get(tie.a === slug ? tie.b : tie.a)!, cases: tie.cases, kinds: tie.kinds }));
  const connected = around.filter((colleague) => colleague.kinds.length > 0);
  const worked = around.filter((colleague) => colleague.kinds.length === 0);
  return [...connected, ...worked].slice(0, Math.max(limit, connected.length));
}

/** 'Married, 12 cases together', 'Best friends', '1 case together'. */
export function tieInWords(cases: number, kinds: string[]): string {
  const together = cases === 0 ? [] : [cases === 1 ? '1 case together' : `${cases} cases together`];
  return [...kinds, ...together].join(', ');
}
