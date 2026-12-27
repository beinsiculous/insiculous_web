// The wardrobes the games export, and what a saved look becomes when a game has changed since.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readGameWardrobes } from '../src/lib/wardrobe-files.js';
import { parseWardrobe, wornLook } from '../src/lib/wardrobe.js';

const item = (id, name = id) => ({ id, label: id.toUpperCase(), picture: `wardrobe/${name}.png` });
const manifest = () => ({
  version: 1,
  looks: [
    { ...item('plain'), gear: [item('hat', 'plain.hat')] },
    { ...item('grape'), gear: [item('hat', 'grape.hat'), item('crown', 'grape.crown')] },
  ],
});
const parse = (document) => parseWardrobe(JSON.stringify(document), 'some-game');

test('a wardrobe is read in the order the game lists it', () => {
  const looks = parse(manifest());
  assert.deepEqual(looks.map((look) => look.id), ['plain', 'grape']);
  assert.deepEqual(looks[1].gear[1], { id: 'crown', label: 'CROWN', picture: 'wardrobe/grape.crown.png' });
});

test('a wardrobe that is not what the engine writes is refused, naming the game', () => {
  const broken = [
    (document) => { document.version = 2; },
    (document) => { document.looks = []; },
    (document) => { delete document.looks[0].gear; },
    (document) => { document.looks[0].id = 'has space'; },
    (document) => { document.looks[0].label = ' '; },
    (document) => { document.looks[1].gear[0].picture = '../secret.png'; },
    (document) => { document.looks[1].id = 'plain'; },
    (document) => { document.looks[1].gear[1].id = 'hat'; },
  ];
  for (const breakIt of broken) {
    const document = manifest();
    breakIt(document);
    assert.throws(() => parse(document), /some-game/, breakIt.toString());
  }
  assert.throws(() => parseWardrobe('{', 'some-game'), /some-game/);
});

test('a saved pair is worn whole or not at all, as in the engine', () => {
  const looks = parse(manifest());
  const fallback = { base: 'plain', accessory: null, isOffered: false };
  assert.deepEqual(wornLook(looks, { base: 'grape', accessory: 'crown' }), { base: 'grape', accessory: 'crown', isOffered: true });
  assert.deepEqual(wornLook(looks, { base: 'grape', accessory: null }), { base: 'grape', accessory: null, isOffered: true });
  assert.deepEqual(wornLook(looks, { base: 'plain', accessory: 'crown' }), fallback);
  assert.deepEqual(wornLook(looks, { base: 'gone', accessory: 'hat' }), fallback);
  assert.deepEqual(wornLook(looks, undefined), fallback);
});

test('only games whose bundle has a wardrobe are listed, and a missing picture fails the build', () => {
  const directory = mkdtempSync(join(tmpdir(), 'wardrobes-'));
  try {
    const game = (id, order, wasm = `/games/${id}/v2/game.js`) => ({ id, data: { title: id, order, wasm } });
    const bundle = join(directory, 'games/dressed/v2');
    mkdirSync(join(bundle, 'wardrobe'), { recursive: true });
    writeFileSync(join(bundle, 'wardrobe.json'), JSON.stringify(manifest()));
    const games = [game('undressed', 1), game('dressed', 2), game('unbuilt', 3, undefined)];
    assert.throws(() => readGameWardrobes(games, directory), /dressed.*missing/);
    for (const name of ['plain', 'plain.hat', 'grape', 'grape.hat', 'grape.crown']) writeFileSync(join(bundle, `wardrobe/${name}.png`), '');
    const wardrobes = readGameWardrobes(games, directory);
    assert.deepEqual(wardrobes.map((wardrobe) => wardrobe.slug), ['dressed']);
    assert.equal(wardrobes[0].looks[0].gear[0].picture, '/games/dressed/v2/wardrobe/plain.hat.png');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
