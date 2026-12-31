// Everything the search box on the graph can find, fetched when the box is first used so the graph
// itself arrives without it: doctors, places, episodes, patients, songs, and the children two doctors share.
// Each entry is what is matched, what it is, and where it leads.
import { doctors, episodes, locations, doctorPath, episodePath, episodeNumber, SITE_ROOT, LOCATIONS_PATH } from '../../lib/grey-sloan/data';
import { familyShown } from '../../lib/grey-sloan/graph';

export interface Found {
  text: string;
  about: string;
  href: string;
}

function everything(): Found[] {
  const found: Found[] = doctors.map((doctor) => ({ text: doctor.name, about: 'doctor', href: `${SITE_ROOT}#${doctor.slug}` }));
  const firstCaseOf = new Map<string, string[]>();
  for (const doctor of doctors) {
    const key = `${doctor.firstCase.episodeKey} ${doctor.firstCase.patient}`;
    firstCaseOf.set(key, [...(firstCaseOf.get(key) ?? []), doctor.name]);
    for (const relative of familyShown(doctor)) {
      if (relative.slug || relative.alsoOf.length === 0) continue;
      const parents = [doctor.name, ...relative.alsoOf.map((other) => other.name)].sort();
      // Each parent's profile lists the child, so the child is met once for each; the first in the alphabet keeps the entry.
      if (parents[0] === doctor.name) found.push({ text: relative.name, about: `child of ${parents.join(' and ')}`, href: doctorPath(doctor.slug) });
    }
  }
  for (const location of locations) found.push({ text: location.name, about: 'location', href: `${LOCATIONS_PATH}#${location.slug}` });
  for (const episode of episodes) {
    const said = `“${episode.title}” (${episodeNumber(episode)})`;
    const href = episodePath(episode.key);
    found.push({ text: episode.title, about: `episode, ${episodeNumber(episode)}`, href });
    for (const patient of new Set(episode.cases.map((patientCase) => patientCase.patient))) {
      const firstFor = firstCaseOf.get(`${episode.key} ${patient}`);
      found.push({ text: patient, about: firstFor ? `first case of ${firstFor.join(', ')}, in ${said}` : `patient in ${said}`, href });
    }
    for (const song of episode.songs) {
      found.push({ text: song.song, about: `song${song.performer ? ` by ${song.performer}` : ''}, in ${said}`, href });
    }
  }
  return found;
}

export function GET() {
  return new Response(JSON.stringify(everything()), { headers: { 'Content-Type': 'application/json' } });
}
