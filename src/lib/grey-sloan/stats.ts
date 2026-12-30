/**
 * A doctor's six stats: the specialties they have the most cases in, each measured against the doctor
 * with the most cases in that specialty in the building.
 */
import { doctors } from './data';
import type { Doctor } from './data';

export type Stat = { specialty: string; count: number; best: number; reach: number };

const AXES = 6;
/** Cases whose attending had no specialty the pages know; not a field anyone is strong in. */
const NOT_A_FIELD = 'Unspecified';

const bestIn = new Map<string, number>();
const casesIn = new Map<string, number>();
for (const doctor of doctors) {
  for (const { specialty, count } of doctor.specialties) {
    bestIn.set(specialty, Math.max(bestIn.get(specialty) ?? 0, count));
    casesIn.set(specialty, (casesIn.get(specialty) ?? 0) + count);
  }
}
const busiestFirst = [...casesIn.keys()].filter((specialty) => specialty !== NOT_A_FIELD).sort((first, second) => casesIn.get(second)! - casesIn.get(first)!);

/**
 * Six stats, the doctor's strongest first. A doctor with fewer than six specialties has the building's
 * busiest ones at nought for the rest, so every doctor draws the same shape of chart.
 * reach runs 0 to 1 and is the square root of the share of the building's best: drawn straight, the
 * building's general surgeons (hundreds of cases) would leave everyone else a dot in the middle.
 */
export function statsOf(doctor: Doctor): Stat[] {
  const own = doctor.specialties.filter((entry) => entry.specialty !== NOT_A_FIELD).slice(0, AXES);
  const padding = busiestFirst.filter((specialty) => !own.some((entry) => entry.specialty === specialty)).slice(0, AXES - own.length);
  return [...own, ...padding.map((specialty) => ({ specialty, count: 0 }))].map(({ specialty, count }) => {
    const best = bestIn.get(specialty) ?? 0;
    return { specialty, count, best, reach: best > 0 ? Math.sqrt(count / best) : 0 };
  });
}
