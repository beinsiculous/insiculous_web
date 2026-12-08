// Record the prospective release from the Git index or reserve the verified build before upload.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  addReservations, bundleDigest, checkBuiltBundles, fileDigest, formatVersions, MANIFEST,
  parseBundlePath, parseVersions, readBundle, readBundles,
} from './lib/bundle-versions.mjs';
import { readReservations, reserveBundles } from './lib/bundle-reservations.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const sourceManifest = join(ROOT, MANIFEST);
const MAX_ASSET_BYTES = 25 * 1024 * 1024;

function git(args, options = {}) {
  return execFileSync('git', args, { cwd: ROOT, ...options });
}

function stagedBundle(path) {
  parseBundlePath(path);
  const directory = `public/${path}`;
  const entries = git(['ls-files', '--stage', '-z', '--', directory], { encoding: 'utf8' });
  const prefix = `${directory}/`;
  const hashes = entries.split('\0').filter(Boolean).map((entry) => {
    const separator = entry.indexOf('\t');
    const [mode, object, stage] = entry.slice(0, separator).split(' ');
    const filename = entry.slice(separator + 1);
    if (stage !== '0' || !['100644', '100755'].includes(mode) || !filename.startsWith(prefix)) {
      throw new Error(`'${filename}' must be a resolved, staged regular file.`);
    }
    return [
      filename.slice(prefix.length),
      fileDigest(git(['cat-file', 'blob', object], { maxBuffer: MAX_ASSET_BYTES + 1 })),
    ];
  });
  const staged = bundleDigest(path, hashes);
  if (staged !== readBundle(join(ROOT, 'public'), path)) {
    throw new Error(`Bundle '${path}' has unstaged or untracked changes. Stage the intended files and remove any stray files.`);
  }
  return staged;
}

function record(paths, versions, remote) {
  if (paths.length === 0) throw new Error('Name the version directories to record.');
  const bundles = new Map(paths.map((path) => [path, stagedBundle(path)]));
  const reserved = readReservations(remote);
  for (const [path, digest] of reserved) {
    if (versions.has(path) && versions.get(path) !== digest) {
      throw new Error(`Source record '${path}' disagrees with the shared reservation. Restore the recorded fingerprint.`);
    }
  }
  const known = new Map([...versions, ...reserved]);
  addReservations(known, bundles);
  for (const [path, digest] of bundles) {
    versions.set(path, digest);
  }
  writeFileSync(sourceManifest, formatVersions(versions));
  console.log(`Recorded ${bundles.size} staged bundle(s) in ${MANIFEST}.`);
}

try {
  const [command, ...paths] = process.argv.slice(2);
  const versions = parseVersions(readFileSync(sourceManifest, 'utf8'));
  if (command === 'record') {
    const remote = git(['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
    record(paths, versions, remote);
  } else if (command === 'reserve' && paths.length === 0) {
    const remote = git(['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
    const bundles = readBundles(join(ROOT, 'dist'));
    checkBuiltBundles(versions, bundles);
    const source = git(['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const added = reserveBundles(remote, bundles, { token: process.env.BUNDLE_RESERVATION_TOKEN, source });
    console.log(`Verified ${bundles.size} bundle(s) against the shared ledger. Added ${added} reservation(s).`);
  } else {
    throw new Error('Use record <versioned-directory>… or reserve.');
  }
} catch (error) {
  console.error(`bundle-versions: ${error.message}`);
  process.exitCode = 1;
}
