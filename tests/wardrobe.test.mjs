// The wardrobes the games export, and what a saved look becomes when a game has changed since.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readGameWardrobes } from '../src/lib/wardrobe-files.js';
import { parseWardrobe, pictureOf, wornLook } from '../src/lib/wardrobe.js';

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
  const { looks, places } = parse(manifest());
  assert.deepEqual(places, [{ id: 'accessory', label: 'Gear' }]);
  assert.deepEqual(looks.map((look) => look.id), ['plain', 'grape']);
  assert.deepEqual(looks[1].gear[1], { id: 'crown', label: 'CROWN', picture: 'wardrobe/grape.crown.png', place: 'accessory', layer: null });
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
  const wardrobe = parse(manifest());
  const fallback = { base: 'plain', accessory: null, isOffered: false };
  assert.deepEqual(wornLook(wardrobe, { base: 'grape', accessory: 'crown' }), { base: 'grape', accessory: 'crown', isOffered: true });
  assert.deepEqual(wornLook(wardrobe, { base: 'grape', accessory: null }), { base: 'grape', accessory: null, isOffered: true });
  assert.deepEqual(wornLook(wardrobe, { base: 'plain', accessory: 'crown' }), fallback);
  assert.deepEqual(wornLook(wardrobe, { base: 'gone', accessory: 'hat' }), fallback);
  assert.deepEqual(wornLook(wardrobe, undefined), fallback);
});

const slotted = () => {
  const gear = (id, slot) => ({ ...item(id, `plain.${id}`), slot, layer: `wardrobe/plain.${id}.layer.png` });
  return {
    version: 1,
    slots: [{ id: 'neck', label: 'Lid' }, { id: 'head', label: 'Topping' }],
    clashes: [['gold', 'cream']],
    looks: [{ ...item('plain'), body: 'wardrobe/plain.only.body.png', gear: [gear('gold', 'neck'), gear('crown', 'head'), gear('cream', 'head')] }],
  };
};

test('gear in slots is worn together, laid over the look from the body out', () => {
  const wardrobe = parse(slotted());
  const both = { base: 'plain', accessory: null, neck: 'gold', head: 'crown' };
  assert.deepEqual(wornLook(wardrobe, both), { ...both, isOffered: true });
  assert.deepEqual(pictureOf(wardrobe, both), {
    pictures: ['wardrobe/plain.only.body.png', 'wardrobe/plain.gold.layer.png', 'wardrobe/plain.crown.layer.png'],
    label: 'PLAIN with GOLD and CROWN',
  });
  assert.deepEqual(pictureOf(wardrobe, { base: 'plain', accessory: null }), { pictures: ['wardrobe/plain.png'], label: 'PLAIN' });
});

test('a place shows its usual piece until another is worn there', () => {
  const document = slotted();
  document.looks[0].usual = [{ slot: 'neck', layer: 'wardrobe/plain.usual.neck.png' }, { slot: 'head', layer: 'wardrobe/plain.usual.head.png' }];
  const picturesOf = (worn) => pictureOf(parse(document), { base: 'plain', accessory: null, ...worn }).pictures;
  assert.deepEqual(picturesOf({}), ['wardrobe/plain.png']);
  assert.deepEqual(picturesOf({ neck: 'gold' }), ['wardrobe/plain.only.body.png', 'wardrobe/plain.gold.layer.png', 'wardrobe/plain.usual.head.png']);
  assert.deepEqual(picturesOf({ head: 'crown' }), ['wardrobe/plain.only.body.png', 'wardrobe/plain.usual.neck.png', 'wardrobe/plain.crown.layer.png']);
  for (const usual of [{}, [{ slot: 'feet', layer: 'wardrobe/a.png' }], [{ slot: 'accessory', layer: 'wardrobe/a.png' }], [{ slot: 'neck', layer: '../a.png' }], [document.looks[0].usual[0], document.looks[0].usual[0]]]) {
    document.looks[0].usual = usual;
    assert.throws(() => parse(document), /some-game/);
  }
});

test('a piece saved before there were slots goes to its slot, and what clashes is not worn', () => {
  const wardrobe = parse(slotted());
  const fallback = { base: 'plain', accessory: null, isOffered: false };
  assert.deepEqual(wornLook(wardrobe, { base: 'plain', accessory: 'crown' }), { base: 'plain', accessory: null, head: 'crown', isOffered: true });
  assert.deepEqual(wornLook(wardrobe, { base: 'plain', accessory: null, neck: 'gold', head: 'cream' }), fallback);
  assert.deepEqual(wornLook(wardrobe, { base: 'plain', accessory: null, neck: 'crown' }), fallback);
  assert.deepEqual(wornLook(wardrobe, { base: 'plain', accessory: null, body: 'apron' }), fallback);
});

test('gear with no place or no layer, and an unknown slot, are refused', () => {
  const broken = [
    (document) => { document.slots[0].id = 'feet'; },
    (document) => { document.slots[1].id = 'neck'; },
    (document) => { delete document.looks[0].gear[0].layer; },
    (document) => { delete document.looks[0].gear[0].slot; },
    (document) => { document.looks[0].body = '../secret.png'; },
    (document) => { document.clashes = [['gold']]; },
  ];
  for (const breakIt of broken) {
    const document = slotted();
    breakIt(document);
    assert.throws(() => parse(document), /some-game/, breakIt.toString());
  }
});

test('only games whose bundle has a wardrobe are listed, and a missing picture fails the build', () => {
  const directory = mkdtempSync(join(tmpdir(), 'wardrobes-'));
  try {
    const game = (id, order, wasm = `/games/${id}/v2/game.js`) => ({ id, data: { title: id, order, wasm } });
    const bundle = join(directory, 'games/dressed/v2');
    mkdirSync(join(bundle, 'wardrobe'), { recursive: true });
    writeFileSync(join(bundle, 'wardrobe.json'), JSON.stringify(manifest()));
    const slotted = join(directory, 'games/slotted/v2');
    mkdirSync(join(slotted, 'wardrobe'), { recursive: true });
    const bare = { ...item('bare'), gear: [], usual: [{ slot: 'head', layer: 'wardrobe/bare.usual.head.png' }] };
    writeFileSync(join(slotted, 'wardrobe.json'), JSON.stringify({ version: 1, slots: [{ id: 'head', label: 'Hat' }], looks: [bare] }));
    writeFileSync(join(slotted, 'wardrobe/bare.png'), '');
    assert.throws(() => readGameWardrobes([game('slotted', 1)], directory), /slotted.*missing/);
    writeFileSync(join(slotted, 'wardrobe/bare.usual.head.png'), '');
    assert.deepEqual(readGameWardrobes([game('slotted', 1)], directory)[0].looks[0].usual, { head: '/games/slotted/v2/wardrobe/bare.usual.head.png' });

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
