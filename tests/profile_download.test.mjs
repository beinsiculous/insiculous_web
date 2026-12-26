// The profile download: one file with the profile, its keep and what this browser recorded.
import assert from 'node:assert/strict';
import test from 'node:test';

// Its own storage, and none on globalThis: the download must read only what it is handed.
const stored = new Map();
const storage = { getItem: (key) => (stored.has(key) ? stored.get(key) : null) };
const { profileDownload } = await import('../src/lib/profile-download.js');
const { keepKey } = await import('../src/lib/keeps/keep-store.js');
const { allGameStorageKeys } = await import('../src/lib/games-saves.js');

test('the download carries the profile, its keep, the achievements and the games\' saves', () => {
  stored.clear();
  const gameKey = allGameStorageKeys()[0];
  stored.set(keepKey('rowan'), JSON.stringify({ meta: { format: 'fort-knight-keep' }, stones: {} }));
  stored.set(keepKey('juniper'), JSON.stringify({ meta: { person: 'someone else' } }));
  stored.set('beinsiculous.achievements', JSON.stringify({ unlocks: { 'moved-in': { unlocked_at: 1 } } }));
  stored.set(gameKey, 'not json');
  const download = profileDownload({ weightsProfiles: { rowan: { id: 'rowan' } } }, 'rowan', storage, new Date('2026-12-26T00:00:00Z'));
  assert.deepEqual(download.meta, { format: 'beinsiculous-profile', version: 1, downloadedAt: '2026-12-26T00:00:00.000Z' });
  assert.deepEqual(download.profile, { name: 'rowan', saved: { id: 'rowan' } });
  assert.deepEqual(download.keep, { meta: { format: 'fort-knight-keep' }, stones: {} });
  assert.deepEqual(download.achievements, { unlocks: { 'moved-in': { unlocked_at: 1 } } });
  // A save that is not JSON travels as it stands, and a game with nothing stored is left out.
  assert.deepEqual(download.games, { [gameKey]: 'not json' });
});

test('a browser that refuses storage still gets a file', () => {
  const download = profileDownload({ weightsProfiles: { rowan: { id: 'rowan' } } }, 'rowan', null);
  assert.deepEqual([download.profile.saved, download.keep, download.achievements, download.games], [{ id: 'rowan' }, null, null, {}]);
});

test('a profile with nothing stored still downloads', () => {
  stored.clear();
  const download = profileDownload({}, 'ash', storage);
  assert.deepEqual([download.profile, download.keep, download.achievements, download.games], [{ name: 'ash', saved: null }, null, null, {}]);
});
