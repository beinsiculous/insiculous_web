// The site names none of MIDI Evil's ids by hand: its page, loader, styles and checks take them from
// the bundle's shell.json or reach the shell through a wrapper of the site's own, so a bundle that
// renames an id cannot leave the site holding the old one. Every id any synced shell carries, and
// every id its shell.json names, is looked for in every file under src/ and scripts/. Only version directories
// are read: a sync's staging directory, a candidate set aside, or any other file is not a bundle.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const ROOT = resolve(import.meta.dirname, '..');
const BUNDLES = join(ROOT, 'public', 'midi-evil');

function filesUnder(directory) {
  return readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

const VERSION = /^v[1-9][0-9]*$/;

function applicationIds(bundles = BUNDLES) {
  const ids = new Set();
  for (const entry of readdirSync(bundles, { withFileTypes: true })) {
    if (!entry.isDirectory() || !VERSION.test(entry.name)) continue;
    const version = entry.name;
    const shell = readFileSync(join(bundles, version, 'shell.html'), 'utf8');
    for (const match of shell.matchAll(/\sid="([^"]+)"/g)) ids.add(match[1]);
    const described = JSON.parse(readFileSync(join(bundles, version, 'shell.json'), 'utf8'));
    for (const id of [described.heading.id, described.canvas, described.current, described.live]) ids.add(id);
  }
  return ids;
}

test('only version directories are read: a staging directory, a candidate set aside and a stray file are not', (context) => {
  const bundles = mkdtempSync(join(tmpdir(), 'midi-evil-shells-'));
  context.after(() => rmSync(bundles, { recursive: true, force: true }));
  mkdirSync(join(bundles, 'v1'));
  writeFileSync(join(bundles, 'v1', 'shell.html'), '<canvas id="from-the-version"></canvas>');
  writeFileSync(join(bundles, 'v1', 'shell.json'), JSON.stringify({ heading: { id: 'heading' }, canvas: 'from-the-version', current: 'current', live: 'live' }));
  mkdirSync(join(bundles, '.v2.staging.abc123'));
  mkdirSync(join(bundles, '.v1.aside'));
  writeFileSync(join(bundles, 'notes.txt'), 'not a bundle');
  assert.deepEqual([...applicationIds(bundles)].sort(), ['current', 'from-the-version', 'heading', 'live']);
});

test('every synced shell carries ids for the site to keep out of its source', () => {
  assert.ok(applicationIds().size > 0, 'no MIDI Evil shell is synced under public/midi-evil/');
});

test('the site’s source and its scripts name none of MIDI Evil’s ids', () => {
  const ids = [...applicationIds()];
  const named = [];
  for (const path of ['src', 'scripts'].flatMap((directory) => filesUnder(join(ROOT, directory)))) {
    const source = readFileSync(path, 'utf8');
    for (const id of ids) {
      if (new RegExp(`(?<![\\w-])${id}(?![\\w-])`).test(source)) named.push(`${path.slice(ROOT.length + 1)}: ${id}`);
    }
  }
  assert.deepEqual(named, [], 'the site names MIDI Evil’s ids by hand; take them from shell.json');
});
