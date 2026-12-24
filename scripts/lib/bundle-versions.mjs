// A versioned directory identifies every byte the browser can request from that bundle URL.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const MANIFEST = 'bundle-versions.json';

const SLUG = '[a-z0-9]+(?:-[a-z0-9]+)*';
const GAME_FILES = ['game.js', 'game_bg.wasm'];
// Every kind of bundle the site serves, each in a section of its own: whether its versions sit
// under a slug (section/<slug>/vN), directly in the section (section/vN), or either, and the
// files every version must hold, with the version each later one is needed from: a reserved
// version's bytes are fixed, so an older one goes without. A new kind is a row here.
const KINDS = [
  { section: 'games', slugged: true, standalone: false, entrypoints: GAME_FILES },
  { section: 'playground', slugged: true, standalone: true, entrypoints: GAME_FILES },
  {
    section: 'midi-evil', slugged: false, standalone: true,
    entrypoints: [
      'evil_web.js', 'evil_web_bg.wasm', 'worker.js', 'evil_render_worker.js',
      'evil_render_worker_bg.wasm', 'shell.html', 'shell.json',
    ],
    laterEntrypoints: { 'live-worklet.js': 6, 'evil_live_worklet.wasm': 6 },
  },
];
const FAMILIES = KINDS.map(({ section, slugged, standalone }) => {
  const slug = `/${SLUG}`;
  return `${section}${slugged ? (standalone ? `(?:${slug})?` : slug) : ''}`;
});
const BUNDLE_PATH = new RegExp(`^(${FAMILIES.join('|')})/v([1-9][0-9]*)$`);
const SHA_256 = /^[a-f0-9]{64}$/;

export function parseBundlePath(path) {
  const match = BUNDLE_PATH.exec(path);
  const version = Number(match?.[2]);
  if (!match || !Number.isSafeInteger(version)) {
    throw new Error(`Invalid bundle path '${path}'. Use an unpadded version in games/<slug>/vN, playground/<slug>/vN, playground/vN or midi-evil/vN.`);
  }
  return { family: match[1], version };
}

/** The kind a bundle path is of, with the files each of its versions must hold. */
export function bundleKind(path) {
  const { family } = parseBundlePath(path);
  return KINDS.find(({ section }) => family.split('/')[0] === section);
}

/**
 * Whether a path in the served tree is a file of a versioned bundle rather than a page. The site
 * writes every page as an index.html and a bundle may hold none (postbuild-check.mjs), so any
 * other HTML inside a version's directory is the bundle's own: MIDI Evil's shell.html is one.
 */
export function isBundleFile(path) {
  const segments = path.replace(/^\/+/, '').split('/');
  if (segments.at(-1) === 'index.html') return false;
  for (let end = 1; end < segments.length; end++) {
    if (BUNDLE_PATH.test(segments.slice(0, end).join('/'))) return true;
  }
  return false;
}

function byPath([left], [right]) {
  return Buffer.compare(Buffer.from(left), Buffer.from(right));
}

export function parseVersions(source) {
  const data = JSON.parse(source);
  if (!data || Array.isArray(data) || typeof data !== 'object') {
    throw new Error('Expected a bundle-version object.');
  }
  for (const [path, digest] of Object.entries(data)) {
    parseBundlePath(path);
    if (typeof digest !== 'string' || !SHA_256.test(digest)) {
      throw new Error(`Invalid SHA-256 fingerprint for '${path}'.`);
    }
  }
  return new Map(Object.entries(data));
}

export function formatVersions(versions) {
  return JSON.stringify(Object.fromEntries([...versions].sort(byPath)), null, 2) + '\n';
}

export function fileDigest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function bundleDigest(path, fileDigests) {
  const files = new Map(fileDigests);
  const { entrypoints, laterEntrypoints = {} } = bundleKind(path);
  const { version } = parseBundlePath(path);
  const later = Object.keys(laterEntrypoints).filter((file) => version >= laterEntrypoints[file]);
  for (const entrypoint of [...entrypoints, ...later]) {
    if (!files.has(entrypoint)) throw new Error(`Missing bundle entrypoint ${entrypoint}.`);
  }
  return fileDigest(JSON.stringify([...files].sort(byPath)));
}

function directoryEntries(path) {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function hasBundleEntry(kind, entries) {
  return entries.some((entry) => kind.entrypoints.includes(entry.name));
}

function looksLikeVersion(name) {
  return /^v(?:[0-9+-]|$)/.test(name);
}

function versionDirectories(kind, root, family, entries) {
  return entries
    .filter((entry) => looksLikeVersion(entry.name) ||
      (entry.isDirectory() && hasBundleEntry(kind, directoryEntries(join(root, family, entry.name)))))
    .map((entry) => `${family}/${entry.name}`);
}

function rejectUnversionedEntries(kind, path, entries) {
  if (hasBundleEntry(kind, entries)) {
    throw new Error(`Bundle entrypoints under '${path}' must be inside a versioned directory.`);
  }
}

function filesIn(directory, relativePath = '') {
  const files = [];
  for (const entry of directoryEntries(directory)) {
    const path = join(directory, entry.name);
    const name = `${relativePath}${entry.name}`;
    if (entry.isDirectory()) files.push(...filesIn(path, `${name}/`));
    else if (entry.isFile()) files.push([name, fileDigest(readFileSync(path))]);
    else throw new Error(`Bundle entry '${name}' must be a regular file or directory.`);
  }
  return files;
}

export function readBundle(root, path) {
  parseBundlePath(path);
  let directory = root;
  for (const segment of path.split('/')) {
    directory = join(directory, segment);
    if (!lstatSync(directory).isDirectory()) {
      throw new Error(`Bundle path '${path}' must use real directories.`);
    }
  }
  try {
    return bundleDigest(path, filesIn(directory));
  } catch (error) {
    throw new Error(`${path}: ${error.message}`, { cause: error });
  }
}

export function readBundles(root) {
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Missing bundle inventory directory '${root}'. Build the site first.`);
  }
  const paths = [];
  for (const kind of KINDS) {
    const { section } = kind;
    const directory = join(root, section);
    const metadata = lstatSync(directory, { throwIfNoEntry: false });
    if (!metadata) continue;
    if (!metadata.isDirectory()) throw new Error(`Invalid bundle root '${section}'.`);
    const entries = directoryEntries(directory);
    rejectUnversionedEntries(kind, section, entries);
    for (const entry of entries) {
      const family = `${section}/${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error(`Invalid bundle family '${family}'.`);
      if (!entry.isDirectory()) {
        if (kind.standalone && looksLikeVersion(entry.name)) {
          throw new Error(`Bundle path '${family}' must use real directories.`);
        }
        continue;
      }
      const children = directoryEntries(join(root, family));
      const versions = versionDirectories(kind, root, family, children);
      const page = children.some((child) => child.name === 'index.html');
      const standalone = kind.standalone && looksLikeVersion(entry.name) &&
        (hasBundleEntry(kind, children) || (versions.length === 0 && !page));
      if (standalone) {
        if (versions.length > 0 || page) {
          throw new Error(`Standalone bundle '${family}' overlaps a page or another bundle.`);
        }
        paths.push(family);
      } else {
        rejectUnversionedEntries(kind, family, children);
        paths.push(...versions);
      }
    }
  }
  return new Map(paths.map((path) => [path, readBundle(root, path)]));
}

export function checkBuiltBundles(versions, bundles) {
  for (const [path, digest] of bundles) {
    if (!versions.has(path)) {
      throw new Error(`Unrecorded bundle '${path}'. Stage it and run npm run bundles:record -- ${path}.`);
    }
    if (versions.get(path) !== digest) {
      throw new Error(`Bundle '${path}' differs from its recorded bytes. Restore it or build a new version.`);
    }
  }
}

export function addReservations(versions, bundles) {
  const highest = new Map();
  for (const path of versions.keys()) {
    const { family, version } = parseBundlePath(path);
    highest.set(family, Math.max(highest.get(family) ?? 0, version));
  }

  const extended = new Map(versions);
  for (const [path, digest] of bundles) {
    if (versions.has(path)) {
      if (versions.get(path) !== digest) {
        throw new Error(`Bundle '${path}' is already reserved for different bytes. Restore it or build a new version.`);
      }
      continue;
    }
    const { family, version } = parseBundlePath(path);
    const ceiling = highest.get(family) ?? 0;
    if (version <= ceiling) {
      throw new Error(`Bundle '${path}' is below or equal to the reserved v${ceiling}. Build a newer version.`);
    }
    extended.set(path, digest);
  }
  return extended;
}
