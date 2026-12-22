import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileDigest, formatVersions, readBundle } from '../scripts/lib/bundle-versions.mjs';
import { readReservations, reserveBundles } from '../scripts/lib/bundle-reservations.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const RESERVATION_REF = 'refs/heads/bundle-reservations';

function git(directory, args) {
  return execFileSync('git', [
    '-c', 'user.name=Bundle fixture', '-c', 'user.email=fixture@example.invalid', ...args,
  ], { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function scratch(context, initial) {
  const directory = mkdtempSync(join(tmpdir(), 'verify-bundle-reservations-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const remote = join(directory, 'remote.git');
  const site = join(directory, 'site');
  mkdirSync(remote);
  mkdirSync(site);
  git(remote, ['init', '--bare', '--quiet']);
  git(site, ['init', '--quiet', '--initial-branch=dev']);
  git(site, ['remote', 'add', 'origin', remote]);
  writeFileSync(join(site, 'bundle-versions.json'), formatVersions(initial));
  git(site, ['add', 'bundle-versions.json']);
  git(site, ['commit', '--quiet', '-m', 'Seed fixture reservations']);
  git(site, ['push', '--quiet', 'origin', `HEAD:${RESERVATION_REF}`]);
  return { directory, remote, site };
}

test('the first reservation is durable, idempotent, and rejects a stale candidate with changed bytes', (context) => {
  const old = ['games/tong/v9', fileDigest('old')];
  const current = ['games/tong/v10', fileDigest('current')];
  const { remote } = scratch(context, new Map([old]));
  assert.equal(reserveBundles(remote, new Map([current])), 1);
  assert.equal(reserveBundles(remote, new Map([current])), 0);
  assert.equal(reserveBundles(remote, new Map([old])), 0);
  assert.throws(
    () => reserveBundles(remote, new Map([[current[0], fileDigest('wrong hotfix')]])),
    /already reserved for different bytes/,
  );
  assert.deepEqual(readReservations(remote), new Map([current, old]));
});

function launchWriter(remote, directory, writer, path) {
  const module = new URL('../scripts/lib/bundle-reservations.mjs', import.meta.url);
  const script = `
    import { reserveBundles } from ${JSON.stringify(module.href)};
    if (reserveBundles(${JSON.stringify(remote)}, new Map([[${JSON.stringify(path)}, 'a'.repeat(64)]])) !== 1) {
      throw new Error('expected one new reservation');
    }
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '--eval', script], {
      env: { ...process.env, BUNDLE_TEST_RACE: directory, BUNDLE_TEST_WRITER: writer },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let error = '';
    child.stderr.setEncoding('utf8').on('data', (chunk) => { error += chunk; });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(error));
    });
  });
}

test('concurrent disjoint releases merge the union after a fast-forward race', async (context) => {
  const { directory, remote } = scratch(context, new Map());
  writeFileSync(join(remote, 'hooks', 'pre-receive'), `#!/bin/sh
set -eu
flag="$BUNDLE_TEST_RACE/$BUNDLE_TEST_WRITER"
if test ! -f "$flag"; then
  touch "$flag"
  attempts=0
  until test -f "$BUNDLE_TEST_RACE/staging" && test -f "$BUNDLE_TEST_RACE/production"; do
    attempts=$((attempts + 1))
    [ "$attempts" -le 500 ] || exit 1
    sleep 0.01
  done
fi
`, { mode: 0o755 });

  const records = ['games/tong/v10', 'playground/pong/v9'];
  await Promise.all([
    launchWriter(remote, directory, 'staging', records[0]),
    launchWriter(remote, directory, 'production', records[1]),
  ]);
  assert.deepEqual([...readReservations(remote).keys()], records);
});

function copyTools(site) {
  mkdirSync(join(site, 'scripts/lib'), { recursive: true });
  for (const file of [
    'scripts/bundle-versions.mjs', 'scripts/lib/bundle-versions.mjs',
    'scripts/lib/bundle-reservations.mjs',
  ]) cpSync(join(ROOT, file), join(site, file));
}

function createBundle(site, root, path, bytes) {
  const directory = join(site, root, path);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'game.js'), 'glue');
  writeFileSync(join(directory, 'game_bg.wasm'), bytes);
  return readBundle(join(site, root), path);
}

function runAt(site, command, args) {
  return spawnSync(command, args, {
    cwd: site, env: { ...process.env, BUNDLE_RESERVATION_TOKEN: '' }, encoding: 'utf8',
  });
}

test('record consults the shared ceiling and fingerprints only the staged bundle', (context) => {
  const { site } = scratch(context, new Map([['games/tong/v10', fileDigest('published')]]));
  copyTools(site);
  writeFileSync(join(site, 'bundle-versions.json'), '{}\n');
  const conflict = 'games/tong/v10';
  const next = 'games/tong/v11';
  for (const directory of [conflict, next]) {
    createBundle(site, 'public', directory, 'unpublished');
    git(site, ['add', `public/${directory}`]);
  }

  const record = (path) => runAt(site, process.execPath, ['scripts/bundle-versions.mjs', 'record', path]);
  assert.match(record(conflict).stderr, /already reserved for different bytes/);
  const strayFile = join(site, 'public', next, '.editor-backup');
  writeFileSync(strayFile, 'stray');
  assert.match(record(next).stderr, /unstaged or untracked changes/);
  rmSync(strayFile);
  const result = record(next);
  assert.equal(result.status, 0, result.stderr);
  const recorded = JSON.parse(readFileSync(join(site, 'bundle-versions.json'), 'utf8'));
  assert.deepEqual(Object.keys(recorded), [next]);
  assert.equal(recorded[next], readBundle(join(site, 'public'), next));
});

test('record rejects a conflicting source record before recording another version', (context) => {
  const path = 'games/tong/v10';
  const next = 'games/tong/v11';
  const { site } = scratch(context, new Map([[path, fileDigest('published')]]));
  copyTools(site);
  const stale = formatVersions(new Map([[path, fileDigest('different bytes')]]));
  writeFileSync(join(site, 'bundle-versions.json'), stale);
  createBundle(site, 'public', next, 'next');
  git(site, ['add', `public/${next}`]);

  const result = runAt(site, process.execPath, ['scripts/bundle-versions.mjs', 'record', next]);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /disagrees with the shared reservation/);
  assert.equal(readFileSync(join(site, 'bundle-versions.json'), 'utf8'), stale);
});

test('the manual deploy command never uploads a globally conflicting bundle', (context) => {
  const path = 'games/tong/v10';
  const { site } = scratch(context, new Map([[path, fileDigest('published')]]));
  copyTools(site);
  const staleDigest = createBundle(site, 'dist', path, 'conflicting bundle');
  writeFileSync(join(site, 'bundle-versions.json'), formatVersions(new Map([[path, staleDigest]])));

  const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts;
  writeFileSync(join(site, 'package.json'), JSON.stringify({
    name: 'manual-deploy-fixture', type: 'module',
    scripts: { verify: 'true', 'bundles:reserve': scripts['bundles:reserve'], deploy: scripts.deploy },
  }));
  mkdirSync(join(site, 'node_modules/.bin'), { recursive: true });
  writeFileSync(join(site, 'node_modules/.bin/wrangler'), '#!/bin/sh\ntouch uploaded\n', { mode: 0o755 });

  const result = runAt(site, 'npm', ['run', 'deploy']);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /already reserved for different bytes/);
  assert.throws(() => readFileSync(join(site, 'uploaded')), { code: 'ENOENT' });
});
