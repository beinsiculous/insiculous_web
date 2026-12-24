import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  addReservations, bundleKind, checkBuiltBundles, fileDigest, formatVersions, isBundleFile,
  parseBundlePath, parseVersions, readBundle, readBundles,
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

const MIDI_EVIL_FILES = [
  'evil_web.js', 'evil_web_bg.wasm', 'worker.js', 'evil_render_worker.js',
  'evil_render_worker_bg.wasm', 'shell.html', 'shell.json',
];

function writeMidiEvilBundle(root, path, payload, files = MIDI_EVIL_FILES) {
  const directory = join(root, path);
  mkdirSync(directory, { recursive: true });
  for (const file of files) writeFileSync(join(directory, file), `${file} ${payload}`);
  return directory;
}

function writePage(root, path) {
  mkdirSync(join(root, path), { recursive: true });
  writeFileSync(join(root, path, 'index.html'), '<h1>Page</h1>');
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

test('MIDI Evil’s bundle is a kind of its own: unslugged versions beside its pages', (context) => {
  const root = fixture(context);
  writeMidiEvilBundle(root, 'midi-evil/v1', 'first');
  writeMidiEvilBundle(root, 'midi-evil/v2', 'second');
  writePage(root, 'midi-evil');
  writePage(root, 'midi-evil/play');
  writeBundle(root, 'games/tong/v9', 'game');
  assert.deepEqual([...readBundles(root).keys()].sort(), ['games/tong/v9', 'midi-evil/v1', 'midi-evil/v2']);
  assert.equal(parseBundlePath('midi-evil/v1').family, 'midi-evil');
  assert.deepEqual(bundleKind('midi-evil/v1').entrypoints, MIDI_EVIL_FILES);
  assert.deepEqual(bundleKind('games/tong/v9').entrypoints, ['game.js', 'game_bg.wasm']);
  for (const path of ['midi-evil/play/v1', 'midi-evil/v01', 'midi-evil/v0', 'midi-evil']) {
    assert.throws(() => parseBundlePath(path), /Invalid bundle path/);
  }
});

test('MIDI Evil’s versions have their own sequence', () => {
  const versions = new Map([version(9, 'game'), ['midi-evil/v3', digest('application')]]);
  assert.equal(addReservations(versions, new Map([['midi-evil/v4', digest('next')]])).size, 3);
  assert.throws(
    () => addReservations(versions, new Map([['midi-evil/v2', digest('older')]])),
    /below or equal to the reserved v3/,
  );
});

test('a MIDI Evil bundle needs all seven of its files and none of a game’s', (context) => {
  const root = fixture(context);
  writeMidiEvilBundle(root, 'midi-evil/v1', 'whole');
  assert.equal(readBundles(root).size, 1);
  for (const missing of ['shell.html', 'shell.json', 'worker.js', 'evil_render_worker_bg.wasm']) {
    rmSync(join(root, 'midi-evil'), { recursive: true });
    writeMidiEvilBundle(root, 'midi-evil/v1', 'short', MIDI_EVIL_FILES.filter((file) => file !== missing));
    assert.throws(() => readBundles(root), new RegExp(`Missing bundle entrypoint ${missing}`));
  }
  rmSync(join(root, 'midi-evil'), { recursive: true });
  writeBundle(root, 'midi-evil/v1', 'a game in the wrong place');
  assert.throws(() => readBundles(root), /Missing bundle entrypoint evil_web.js/);
});

test('a MIDI Evil bundle needs its live sound’s two files from v6 on, and none before', (context) => {
  const root = fixture(context);
  const liveSound = ['live-worklet.js', 'evil_live_worklet.wasm'];
  writeMidiEvilBundle(root, 'midi-evil/v5', 'before them');
  writeMidiEvilBundle(root, 'midi-evil/v6', 'whole', [...MIDI_EVIL_FILES, ...liveSound]);
  assert.equal(readBundles(root).size, 2);
  for (const missing of liveSound) {
    rmSync(join(root, 'midi-evil/v6'), { recursive: true });
    writeMidiEvilBundle(root, 'midi-evil/v6', 'short', [...MIDI_EVIL_FILES, ...liveSound].filter((file) => file !== missing));
    assert.throws(() => readBundles(root), new RegExp(`Missing bundle entrypoint ${missing}`));
  }
});

test('MIDI Evil’s files at its section’s root are refused, as a game’s are', (context) => {
  const root = fixture(context);
  writeMidiEvilBundle(root, 'midi-evil', 'unversioned');
  assert.throws(() => readBundles(root), /must be inside a versioned directory/);
});

test('a bundle’s own HTML is not a page, and a page that looks like a version still is', () => {
  assert.equal(isBundleFile('midi-evil/v1/shell.html'), true);
  assert.equal(isBundleFile('/midi-evil/v12/shell.html'), true);
  assert.equal(isBundleFile('games/tong/v9/notes.html'), true);
  assert.equal(isBundleFile('midi-evil/index.html'), false);
  assert.equal(isBundleFile('midi-evil/play/index.html'), false);
  assert.equal(isBundleFile('playground/v5/index.html'), false);
  assert.equal(isBundleFile('404.html'), false);
});
