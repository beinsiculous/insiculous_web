// What the Grey Sloan pages draw, read from the JSON the data step commits
// (scripts/grey_sloan_data.py build). Read as files at build time and not imported, so the type
// checker never has to infer megabytes of cases. Nothing here runs in a browser.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DIRECTORY = resolve('src/data/grey-sloan');

export interface Where {
  episodeKey: string;
  episodeTitle: string;
  order: number;
}

export interface Doctor {
  slug: string;
  /** A surgeon has a dot on the graph. A doctor treated a surgeon or one of a surgeon's family, and a patient is
   *  one of a surgeon's family who was a patient, or a surgeon's first patient: both have a profile and no dot. */
  kind: 'surgeon' | 'doctor' | 'patient';
  name: string;
  wikiTitle: string;
  /** The address of this profile's picture: a drawing made for it, the fan wiki's picture on the wiki's
   *  server, or a freely licensed photograph of the actor on Wikimedia's; null when there is none. */
  picture: string | null;
  /** Who is in the photograph, who took it and under what licence, which the licence asks to be said; null when
   *  the picture is a drawing or the wiki's, or there is none. licenceUrl is null for a photograph in the public domain. */
  photo: null | { actor: string; author: string; licence: string; licenceUrl: string | null; source: string;
    /** The photograph shows others too, so the profile shows it whole and says so. */
    group: boolean };
  /** The wiki's page for them shows a picture, which is said where this profile has none. */
  wikiPicture: boolean;
  /** The picture is a drawing made for this profile. */
  pictureDrawn: boolean;
  role: string;
  caseCount: number;
  shows: { show: string; count: number }[];
  specialties: { specialty: string; count: number }[];
  /** picture is the patient's, where the case names them with a link to someone whose profile has one.
   *  outcome is what the wiki's page for the patient says became of them: 'died' when this episode is the last
   *  they are seen in, 'has-died' when the page says only that they are dead, null when no page says. */
  /** null for someone credited on no case. */
  firstCase: null | Where & { patient: string; specialties: string[]; picture: string | null; outcome: 'lived' | 'died' | 'has-died' | null;
    /** The later episodes the patient is in, earliest first, and the profile of each person the case names as its
     *  patient who has one: two for a couple treated together. */
    seenAgain: Where[]; patientSlugs: string[] };
  /** Each time the doctor was a patient, with the doctors on that case. slug is null for one with no profile. */
  asPatient: (Where & { patient: string; diagnoses: string[]; treatments: string[]; doctors: { wikiTitle: string; name: string; slug: string | null; role: string }[] })[];
  patientNotes: (Partial<Where> & { what: string })[];
  schools: { school: string; whatFor: string }[];
  connections: (Partial<Where> & { kind: string; family: boolean; count: number | null; note: string; with: { name: string; slug: string } })[];
  /** Whoever the wiki's pages make this doctor's family, closest first. slug is null for someone with no profile. */
  family: { name: string; slug: string | null; relation: string; close: boolean; child: boolean }[];
  /** The letters after the name and the jobs held, as the wiki's page for the doctor lists them. */
  positions: { letters: string; current: string[]; former: string[] };
  /** Titles M added by hand that the wiki's page does not list. */
  titlesByHand: (Partial<Where> & { title: string })[];
  /** Each role the wiki credits the doctor in on a case, in the order first held, with where it was first held. */
  creditedAs: (Where & { role: string; count: number })[];
  /** The year the wiki's page says the doctor died in, or null. */
  diedYear: number | null;
  /** Each class of interns the doctor was in, as the wiki lists it by its seasons or as M named it, with everyone
   *  in it. slug is null for an intern with no profile; a note is how one left, or chief resident;
   *  byHand marks one M put in the class, whom the wiki's list of it does not have. */
  internClasses: { seasons: string; interns: { name: string; slug: string | null; byHand: boolean; notes: (Partial<Where> & { note: string })[] }[] }[];
  /** Episodes the doctor is in: in the cast, credited on a case, or a patient. */
  episodeCount: number;
}

export interface PatientCase {
  patient: string;
  /** The patient's picture, when the case links the patient to someone whose profile has one. */
  picture: string | null;
  patientDoctors: string[];
  diagnoses: string[];
  treatments: string[];
  specialties: string[];
  byHand: boolean;
  doctors: { name: string; slug: string | null; role: string }[];
}

export interface Episode {
  order: number;
  key: string;
  show: string;
  tag: string;
  season: number;
  episode: string;
  airDate: string;
  title: string;
  director: string;
  writer: string;
  televisionYear: string;
  wikiPages: string[];
  listsCases: boolean;
  /** The slugs of the doctors with a profile who are in the episode. */
  cast: string[];
  cases: PatientCase[];
  /** link is the song's page on Apple Music, or M's own link for it; spotifyLink its page on Spotify. Either is null where none was found. */
  songs: { song: string; performer: string; link: string | null; spotifyLink?: string | null }[];
}

/** A place: one the wiki has a page for, or one M typed. */
export interface Location {
  slug: string;
  name: string;
  /** null for a place M typed that the wiki has no page for. */
  wikiTitle: string | null;
  /** The wiki's picture of the place, while the pages show the wiki's pictures; null otherwise. */
  picture: string | null;
  /** The doctors with a profile and the patients in it, doctors first. firstCase is a patient's, to lead to their
   *  episode; seen is each time M wrote them there, and is empty for someone only the wiki's page names. */
  people: { name: string; kind: 'doctor' | 'patient'; slug: string | null; firstCase: Where | null; seen: (Partial<Where> & { note: string })[] }[];
}

export interface About {
  spoilerThrough: { key: string; title: string; show: string; airDate: string };
  episodes: number;
  cases: number;
  doctors: number;
  songs: number;
  songsWithLink: number;
  minedOn: string;
}

export interface TelevisionYear {
  name: string;
  episodes: Episode[];
  shows: Map<string, number>;
}

function read<Shape>(name: string, looksRight: (value: any) => boolean): Shape {
  const value = JSON.parse(readFileSync(resolve(DIRECTORY, name), 'utf8'));
  if (!looksRight(value)) {
    throw new Error(`src/data/grey-sloan/${name} is not what the pages expect. Run: python3 scripts/grey_sloan_data.py build`);
  }
  return value;
}

const isList = (value: any, ...keys: string[]) => Array.isArray(value) && value.length > 0 && keys.every((key) => key in value[0]);

export const episodes = read<Episode[]>('episodes.json', (value) => isList(value, 'key', 'title', 'televisionYear', 'cases', 'songs'));
/** Everyone with a profile. */
export const profiles = read<Doctor[]>('doctors.json', (value) => isList(value, 'slug', 'kind', 'name', 'caseCount', 'specialties', 'asPatient'));
/** The surgeons: the graph, the lists and the counts are theirs alone. */
export const doctors = profiles.filter((profile) => profile.kind === 'surgeon');
/** The profiles shown with a photograph of their actor, whose photographer must be credited. */
export const photographed = profiles.filter((profile) => profile.photo);
export const locations = read<Location[]>('locations.json', (value) => isList(value, 'slug', 'name', 'people'));
export const about = read<About>('about.json', (value) => Boolean(value?.spoilerThrough?.title));

/** The directors and writers the wiki has a page for, by the name an episode credits them under. */
export const crewPages = read<{ pages: Record<string, string> }>('crew-mined.json', (value) => Boolean(value?.pages)).pages;

/** Where a song is looked for when no page of its own is known: a music service's search for its name and performer. */
const songSearchWords = (song: { song: string; performer: string }) => encodeURIComponent([song.song, song.performer].filter(Boolean).join(' '));

export function appleMusicSearchPath(song: { song: string; performer: string }) {
  return `https://music.apple.com/us/search?term=${songSearchWords(song)}`;
}

export function spotifySearchPath(song: { song: string; performer: string }) {
  return `https://open.spotify.com/search/${songSearchWords(song)}`;
}

/** The address of a page of the wiki, from its title. */
export function wikiPath(title: string) {
  return `https://greysanatomy.fandom.com/wiki/${encodeURIComponent(title.replaceAll(' ', '_'))}`;
}

/** A credit as an episode words it ('A & B', 'Teleplay by : A'), cut into its names and what stands between them. */
export function creditParts(credit: string): { text: string; wikiTitle: string | null }[] {
  return credit
    .split(/(\s*&\s*|,\s*|\n|Teleplay by\s*:\s*|Story by\s*:\s*)/)
    .filter((part) => part !== '')
    .map((part) => ({ text: part === '\n' ? '. ' : part, wikiTitle: crewPages[part.trim()] ?? null }));
}

export const SITE_ROOT = '/grey-sloan/';
export const ANATOMY_PATH = '/grey-sloan/anatomy/';
export const LOCATIONS_PATH = '/grey-sloan/locations/';
export const SEARCH_PATH = '/grey-sloan/search.json';
export const CREDITS_PATH = '/grey-sloan/credits/';
/** The graph is the top page. */
export const GRAPH_PATH = SITE_ROOT;

/** The address of a doctor's profile. */
export function doctorPath(slug: string) {
  return `${SITE_ROOT}${slug}/`;
}

/** The id an episode carries on the Anatomy page, from its key: 'GA 6x24' is 'episode-ga-6x24'. */
export function episodeAnchor(episodeKey: string) {
  return `episode-${episodeKey.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

export function episodePath(episodeKey: string) {
  return `${ANATOMY_PATH}#${episodeAnchor(episodeKey)}`;
}

/** 'Grey’s Anatomy 6x24', from an episode or anything carrying its key. */
export function episodeNumber(episode: Episode) {
  return `${episode.show} ${episode.season}x${episode.episode}`;
}

const SHOW_OF_TAG = Object.fromEntries(episodes.map((episode) => [episode.tag, episode.show]));

/** 'Grey’s Anatomy 6x24' from a key such as 'GA 6x24'. */
export function episodeNumberOfKey(episodeKey: string) {
  const [tag, number] = episodeKey.split(' ');
  return `${SHOW_OF_TAG[tag] ?? tag} ${number}`;
}

/** An ISO date as the sheet writes it: 'March 27, 2005'. */
export function longDate(isoDate: string) {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
}

/** The episodes in watch order, grouped into television years, each with how many of each show it holds. */
export function televisionYears() {
  const years: TelevisionYear[] = [];
  for (const episode of episodes) {
    let year = years.at(-1);
    if (!year || year.name !== episode.televisionYear) {
      year = { name: episode.televisionYear, episodes: [], shows: new Map() };
      years.push(year);
    }
    year.episodes.push(episode);
    year.shows.set(episode.show, (year.shows.get(episode.show) ?? 0) + 1);
  }
  return years;
}

/** Wikimedia makes a photograph at these widths and no others. */
const PHOTOGRAPH_WIDTHS = [120, 250, 330];

/** A picture's address at about that many pixels wide. The wiki's server cuts a square from the top, so a face stays
 *  in it; Wikimedia's gives the narrowest width that fills it. Neither's picture is copied to this site; a drawing kept here, or a photograph smaller than any of the widths,
 *  is given as it is. */
export function pictureOfWidth(picture: string, pixels: number): string {
  if (picture.includes('/revision/latest')) {
    return picture.replace('/revision/latest', `/revision/latest/top-crop/width/${pixels}/height/${pixels}`);
  }
  const width = PHOTOGRAPH_WIDTHS.find((made) => made >= pixels) ?? PHOTOGRAPH_WIDTHS[PHOTOGRAPH_WIDTHS.length - 1];
  return picture.replace(/\/\d+px-/, `/${width}px-`);
}
