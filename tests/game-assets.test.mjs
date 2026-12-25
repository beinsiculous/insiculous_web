import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameAssets } from '../scripts/lib/game-assets.mjs';

test('the file check receives every image, including an inline screenshot and a separate editor still', () => {
  const assets = gameAssets(`---
screenshots: [{ src: '/images/missing.png', alt: 'A frame' }, {alt: Another, src: /images/two.png}]
editorScreenshot: { src: /images/editor.png, alt: 'In the editor' }
capsule: /images/cover.png
namePlate: '/images/name.png'
wasm: /games/tong/v1/game.js
editor: "/playground/tong/v2/game.js"
formerSlug: pong
playgroundProject: 'tong'
---
`);
  assert.deepEqual(assets, {
    wasm: '/games/tong/v1/game.js',
    editor: '/playground/tong/v2/game.js',
    formerSlug: 'pong',
    playgroundProject: 'tong',
    images: ['/images/cover.png', '/images/name.png', '/images/editor.png', '/images/missing.png', '/images/two.png'],
  });
});

test('block screenshots are independent of key order, prose and unrelated fields', () => {
  const assets = gameAssets(`---
screenshots:
  - alt: 'The first frame'
    src: /images/play.png
  - src: '/images/pose.png'
    alt: 'The second frame'
other:
  src: '/irrelevant'
---
  src: '/prose'
`);
  assert.deepEqual(assets.images, ['/images/play.png', '/images/pose.png']);
  assert.deepEqual(gameAssets('---\ntitle: No pictures\n---\n').images, []);
});
