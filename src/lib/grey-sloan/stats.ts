/**
 * A doctor's two stat blocks, six stats each. One is the specialties they have the most cases in, each
 * measured against the doctor with the most cases in that specialty in the building. The other is the
 * doctors they share the most cases with, each measured against whoever shares the most with that doctor.
 */
import { doctors, profiles } from './data';
import type { Doctor } from './data';
import { casesSharedWith } from './graph';

export type Stat = { label: string; count: number; best: number; reach: number };

const AXES = 6;
/** Cases whose attending had no specialty the pages know; not a field anyone is strong in. */
const NOT_A_FIELD = 'Unspecified';

const bestIn = new Map<string, number>();
const casesIn = new Map<string, number>();
// Measured against everyone with a profile, so a doctor who is no surgeon has a best to be measured against.
for (const doctor of profiles) {
  for (const { specialty, count } of doctor.specialties) {
    bestIn.set(specialty, Math.max(bestIn.get(specialty) ?? 0, count));
    casesIn.set(specialty, (casesIn.get(specialty) ?? 0) + count);
  }
}
const busiestFirst = [...casesIn.keys()].filter((specialty) => specialty !== NOT_A_FIELD).sort((first, second) => casesIn.get(second)! - casesIn.get(first)!);

/** reach runs 0 to 1 and is the square root of the share of the best: drawn straight, the building's
 *  general surgeons (hundreds of cases) would leave everyone else a dot in the middle. */
const stat = (label: string, count: number, best: number): Stat => ({ label, count, best, reach: best > 0 ? Math.sqrt(count / best) : 0 });

/**
 * Six stats, the doctor's strongest first. A doctor with fewer than six specialties has the building's
 * busiest ones at nought for the rest, so every doctor draws the same shape of chart.
 */
export function statsOf(doctor: Doctor): Stat[] {
  const own = doctor.specialties.filter((entry) => entry.specialty !== NOT_A_FIELD).slice(0, AXES);
  const padding = busiestFirst.filter((specialty) => !own.some((entry) => entry.specialty === specialty)).slice(0, AXES - own.length);
  return [...own, ...padding.map((specialty) => ({ specialty, count: 0 }))].map(({ specialty, count }) => stat(specialty, count, bestIn.get(specialty) ?? 0));
}

const mostSharedWith = new Map(doctors.map((doctor) => [doctor.slug, casesSharedWith(doctor)[0]?.count ?? 0]));

/**
 * Six stats, the doctor they share the most cases with first. One who shares cases with fewer than six
 * has the building's busiest doctors at nought for the rest. The doctors are listed busiest first.
 */
export function sharedStatsOf(doctor: Doctor): Stat[] {
  const own = casesSharedWith(doctor).slice(0, AXES);
  const padding = doctors.filter((other) => other.slug !== doctor.slug && !own.some((entry) => entry.slug === other.slug)).slice(0, AXES - own.length);
  return [...own, ...padding.map((other) => ({ name: other.name, slug: other.slug, count: 0 }))].map(({ name, slug, count }) => stat(name, count, mostSharedWith.get(slug) ?? 0));
}
