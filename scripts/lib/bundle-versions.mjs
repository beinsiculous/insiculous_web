// A versioned directory identifies every byte the browser can request from that bundle URL.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const MANIFEST = 'bundle-versions.json';

const SLUG = '[a-z0-9]+(?:-[a-z0-9]+)*';
const BUNDLE_PATH = new RegExp(`^(games/${SLUG}|playground(?:/${SLUG})?)/v([1-9][0-9]*)$`);
const ENTRYPOINTS = ['game.js', 'game_bg.wasm'];
const SHA_256 = /^[a-f0-9]{64}$/;

export function parseBundlePath(path) {
  const match = BUNDLE_PATH.exec(path);
  const version = Number(match?.[2]);
  if (!match || !Number.isSafeInteger(version)) {
    throw new Error(`Invalid bundle path '${path}'. Use an unpadded version in games/<slug>/vN, playground/<slug>/vN or playground/vN.`);
  }
  return { family: match[1], version };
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

export function bundleDigest(fileDigests) {
  const files = new Map(fileDigests);
  for (const entrypoint of ENTRYPOINTS) {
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

function hasBundleEntry(entries) {
  return entries.some((entry) => ENTRYPOINTS.includes(entry.name));
}

function looksLikeVersion(name) {
  return /^v(?:[0-9+-]|$)/.test(name);
}

function versionDirectories(root, family, entries) {
  return entries
    .filter((entry) => looksLikeVersion(entry.name) ||
      (entry.isDirectory() && hasBundleEntry(directoryEntries(join(root, family, entry.name)))))
    .map((entry) => `${family}/${entry.name}`);
}

function rejectUnversionedEntries(path, entries) {
  if (hasBundleEntry(entries)) {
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
    return bundleDigest(filesIn(directory));
  } catch (error) {
    throw new Error(`${path}: ${error.message}`, { cause: error });
  }
}

export function readBundles(root) {
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Missing bundle inventory directory '${root}'. Build the site first.`);
  }
  const paths = [];
  for (const section of ['games', 'playground']) {
    const directory = join(root, section);
    const metadata = lstatSync(directory, { throwIfNoEntry: false });
    if (!metadata) continue;
    if (!metadata.isDirectory()) throw new Error(`Invalid bundle root '${section}'.`);
    const entries = directoryEntries(directory);
    rejectUnversionedEntries(section, entries);
    for (const entry of entries) {
      const family = `${section}/${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error(`Invalid bundle family '${family}'.`);
      if (!entry.isDirectory()) {
        if (section === 'playground' && looksLikeVersion(entry.name)) {
          throw new Error(`Bundle path '${family}' must use real directories.`);
        }
        continue;
      }
      const children = directoryEntries(join(root, family));
      const versions = versionDirectories(root, family, children);
      const playgroundPage = children.some((child) => child.name === 'index.html');
      const standalone = section === 'playground' && looksLikeVersion(entry.name) &&
        (hasBundleEntry(children) || (versions.length === 0 && !playgroundPage));
      if (standalone) {
        if (versions.length > 0 || playgroundPage) {
          throw new Error(`Standalone bundle '${family}' overlaps a playground page or editor bundle.`);
        }
        paths.push(family);
      } else {
        rejectUnversionedEntries(family, children);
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
