import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  addReservations, checkBuiltBundles, fileDigest, formatVersions, parseBundlePath,
  parseVersions, readBundle, readBundles,
} from '../scripts/lib/bundle-versions.mjs';

const digest = (content) => fileDigest(content);
const version = (number, content) => [`games/tong/v${number}`, digest(content)];

function fixture(context) {
  const root = mkdtempSync(join(tmpdir(), 'bundle-version-test-'));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeBundle(root, path, payload) {
  const directory = join(root, path);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'game.js'), 'export default () => {}');
  writeFileSync(join(directory, 'game_bg.wasm'), payload);
  return directory;
}

test('each game, editor and the standalone playground has its own numeric sequence', () => {
  const earlier = new Map([version(9, 'game'), ['playground/tong/v18', digest('editor')]]);
  const candidate = new Map([
    version(10, 'next game'),
    ['playground/tong/v19', digest('next editor')],
    ['playground/v1', digest('first playground')],
  ]);

  assert.equal(addReservations(earlier, candidate).size, 5);
  assert.equal(parseBundlePath('playground/tong/v19').family, 'playground/tong');
  assert.equal(parseBundlePath('playground/v1').family, 'playground');
});

test('rollback can restore old bytes and preserves the ceiling for the next release', () => {
  const versions = new Map([version(8, 'old bytes'), version(9, 'new bytes')]);
  const rollback = addReservations(versions, new Map([version(8, 'old bytes')]));

  assert.deepEqual(rollback, versions);
  assert.throws(() => addReservations(rollback, new Map([version(9, 'changed bytes')])), /different bytes/);
  assert.throws(() => addReservations(rollback, new Map([version(7, 'never used')])), /below or equal to the reserved v9/);
  assert.equal(addReservations(rollback, new Map([version(10, 'next bytes')])).size, 3);
});

test('a current and previous pair is compared to the pre-batch maximum', () => {
  const versions = new Map([version(7, 'prior')]);
  const current = version(9, 'current');
  const previous = version(8, 'previous');
  assert.deepEqual(
    addReservations(versions, new Map([current, previous])),
    addReservations(versions, new Map([previous, current])),
  );
});

test('build rejects an unrecorded directory, a change to wasm, and an added asset', (context) => {
  const root = fixture(context);
  const path = 'games/tong/v9';
  const directory = writeBundle(root, path, 'original bytes');
  const initial = readBundles(root);
  assert.throws(() => checkBuiltBundles(new Map(), initial), /Unrecorded bundle/);
  checkBuiltBundles(initial, readBundles(root));
  writeFileSync(join(directory, 'game_bg.wasm'), 'changed bytes');
  assert.throws(() => checkBuiltBundles(initial, readBundles(root)), /differs from its recorded bytes/);
  writeFileSync(join(directory, 'game_bg.wasm'), 'original bytes');
  writeFileSync(join(directory, 'extra.png'), 'new asset');
  assert.throws(() => checkBuiltBundles(initial, readBundles(root)), /differs from its recorded bytes/);
});

test('ordinary bundle assets are hashed and normal rendered routes are excluded', (context) => {
  const root = fixture(context);
  const path = 'playground/v8';
  const directory = writeBundle(root, path, 'wasm');
  mkdirSync(join(root, 'playground/tong'), { recursive: true });
  writeFileSync(join(root, 'playground/tong/index.html'), '<h1>Tong</h1>');
  const before = readBundle(root, path);
  mkdirSync(join(directory, 'snippets'));
  writeFileSync(join(directory, 'snippets/support.js'), 'export const ready = true');
  assert.equal(readBundles(root).size, 1);
  assert.notEqual(readBundle(root, path), before);
});

test('playground pages and editors can have slugs that resemble versions', (context) => {
  const root = fixture(context);
  writeBundle(root, 'playground/v8', 'standalone');
  for (const slug of ['v2', 'v-ball', 'v']) {
    writeBundle(root, `playground/${slug}/v3`, 'editor');
    writeFileSync(join(root, 'playground', slug, 'index.html'), '<h1>Editor</h1>');
  }
  mkdirSync(join(root, 'playground/v5'));
  writeFileSync(join(root, 'playground/v5/index.html'), '<h1>Page</h1>');
  assert.deepEqual([...readBundles(root).keys()].sort(), [
    'playground/v-ball/v3', 'playground/v/v3', 'playground/v2/v3', 'playground/v8',
  ]);
});

test('entrypoints at an unversioned section or family root are rejected', (context) => {
  const root = fixture(context);
  for (const path of ['games/tong', 'playground', 'playground/tong']) {
    const directory = writeBundle(root, path, 'unversioned');
    assert.throws(() => readBundles(root), /must be inside a versioned directory/);
    rmSync(directory, { recursive: true });
  }
});

test('malformed versions, symlinks and incomplete bundles fail', (context) => {
  const root = fixture(context);
  const bad = writeBundle(root, 'games/tong/v09', 'wasm');
  assert.throws(() => readBundles(root), /Invalid bundle path/);
  rmSync(bad, { recursive: true });
  const good = writeBundle(root, 'games/tong/v9', 'wasm');
  symlinkSync(join(good, 'game.js'), join(good, 'alias.js'));
  assert.throws(() => readBundles(root), /regular file or directory/);
  const incomplete = join(root, 'playground/v10');
  mkdirSync(incomplete, { recursive: true });
  writeFileSync(join(incomplete, 'game.js'), 'glue only');
  assert.throws(() => readBundle(root, 'playground/v10'), /Missing bundle entrypoint game_bg.wasm/);
});

test('manifest parsing checks fingerprints and safe positive version numbers', () => {
  const versions = new Map([version(9, 'good'), ['playground/v8', digest('playground')]]);
  assert.deepEqual(parseVersions(formatVersions(versions)), versions);
  assert.throws(() => parseVersions('{"games/tong/v9":"not-a-digest"}'), /Invalid SHA-256/);
  assert.throws(() => parseBundlePath('playground/v9007199254740992'), /Invalid bundle path/);
});
