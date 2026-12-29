// Deleting a profile from a device: what goes with it, what "save game progress" keeps, and what
// is left for the profiles that stay.
import assert from 'node:assert/strict';
import test from 'node:test';

const device = new Map();
globalThis.localStorage = {
  getItem: (key) => (device.has(key) ? device.get(key) : null),
  setItem: (key, value) => { device.set(key, String(value)); },
  removeItem: (key) => { device.delete(key); },
  key: (index) => [...device.keys()][index] ?? null,
  get length() { return device.size; },
};
globalThis.document = { dispatchEvent() {} };
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };

const { deleteProfileFromThisDevice } = await import('../src/lib/delete-profile.js');
const { EDITOR_PROJECTS_DATABASE } = await import('../src/lib/device-data.js');
const { GAME_PROGRESS_LOCK } = await import('../src/lib/game-progress-lock.js');
const { keepKey, savedKeepKey } = await import('../src/lib/keeps/keep-store.js');
const { savedSlabKey, slabKey } = await import('../src/lib/keeps/slab-store.js');
const { mossKey } = await import('../src/lib/moss/moss-store.js');
const { PLAYER_MIRROR_KEY } = await import('../src/lib/shared/player-mirror.js');
const { SETTINGS_SCHEMA_VERSION, loadSettings, profileIds } = await import('../src/lib/shared/user-settings.js');

const SHARED_KEYS = [
  'beinsiculous.achievements',
  'beinsiculous.achievements.profile-prompt',
  'beinsiculous.games.tong.achievements',
  'beinsiculous.games.pong.scores',
  'beinsiculous.games.tong.players',
  'beinsiculous.games.settings',
  'beinsiculous.a11y',
  'beinsiculous.party-room.touch-style',
  'beinsiculous.playground.hint',
];
const PLAYER = { code: 'RV', color: 'red', looks: {} };

/** A device with the profiles named, each with a slab, a keep, changes saved to both and a moss, and the
 *  browser's shared data beside them. */
function aDevice(...ids) {
  device.clear();
  const weightsProfiles = Object.fromEntries(ids.map((id) => [id, { id, questionnaire: { answers: {} }, player: PLAYER }]));
  device.set('fortknight.user-settings', JSON.stringify({ schemaVersion: SETTINGS_SCHEMA_VERSION, activeWeightsId: ids[0], weightsProfiles }));
  device.set('fortknight.user-settings.v2-backup', JSON.stringify({ weightsProfiles }));
  for (const id of ids) {
    for (const key of ownKeys(id)) device.set(key, '{}');
  }
  for (const key of SHARED_KEYS) device.set(key, '{}');
}

/** What the test stands in for the browser's locks and its editor database with. */
function aBrowser({ heldLocks = [], deletion = 'onsuccess' } = {}) {
  const deleted = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    locks: {
      query: async () => ({ held: heldLocks.map((name) => ({ name })) }),
      request: async (name, options, operation) => (operation ?? options)({ name }),
    },
  } });
  globalThis.indexedDB = {
    deleteDatabase(name) {
      deleted.push(name);
      const request = {};
      queueMicrotask(() => request[deletion]?.());
      return request;
    },
  };
  return deleted;
}

const ownKeys = (id) => [keepKey(id), savedKeepKey(id), slabKey(id), savedSlabKey(id), mossKey(id)];
const present = (keys) => keys.filter((key) => device.has(key));

test('deleting the only profile with nothing saved leaves nothing of the site in the browser', async () => {
  aDevice('rowan');
  const deleted = aBrowser();
  const outcome = await deleteProfileFromThisDevice('rowan', { keepGameProgress: false });
  assert.deepEqual(outcome, { status: 'deleted', carriedTo: null, editorProjects: 'deleted' });
  assert.deepEqual(deleted, [EDITOR_PROJECTS_DATABASE]);
  assert.deepEqual(profileIds(loadSettings()), []);
  assert.deepEqual([...device.keys()].filter((key) => key.startsWith('beinsiculous.')), []);
  assert.equal(device.has('fortknight.user-settings.v2-backup'), false, 'a copy of the profiles from before a migration is still the profile');
});

test('a keep or a moss stranded under a name no profile has goes with the last profile', async () => {
  aDevice('rowan');
  aBrowser();
  device.set(keepKey('nobody'), '{}');
  device.set(mossKey('nobody'), '{}');
  await deleteProfileFromThisDevice('rowan', { keepGameProgress: false });
  assert.deepEqual(present([keepKey('nobody'), mossKey('nobody')]), []);
});

test('deleting one of two profiles deletes the shared data and leaves the other profile its own', async () => {
  aDevice('rowan', 'juniper');
  aBrowser();
  const outcome = await deleteProfileFromThisDevice('rowan', { keepGameProgress: false });
  assert.equal(outcome.status, 'deleted');
  assert.deepEqual(profileIds(loadSettings()), ['juniper']);
  assert.deepEqual(present(ownKeys('rowan')), []);
  assert.deepEqual(present(ownKeys('juniper')), ownKeys('juniper'));
  assert.deepEqual(present(SHARED_KEYS), []);
  assert.equal(JSON.parse(device.get(PLAYER_MIRROR_KEY)).active, 'juniper', 'the games still find the profile that stays');
  assert.equal(device.has('fortknight.user-settings.v2-backup'), true);
});

test('with game progress saved, the shared data and the editor projects stay', async () => {
  aDevice('rowan', 'juniper');
  const deleted = aBrowser();
  const outcome = await deleteProfileFromThisDevice('rowan', { keepGameProgress: true });
  assert.deepEqual(outcome, { status: 'deleted', carriedTo: null, editorProjects: 'kept' });
  assert.deepEqual(deleted, []);
  assert.deepEqual(present(SHARED_KEYS), SHARED_KEYS);
  assert.deepEqual(present(ownKeys('rowan')), []);
  assert.deepEqual(profileIds(loadSettings()), ['juniper']);
});

test('with game progress saved, the last profile\'s player goes onto a new profile under another name', async () => {
  aDevice('rowan');
  aBrowser();
  const outcome = await deleteProfileFromThisDevice('rowan', { keepGameProgress: true });
  assert.equal(outcome.status, 'deleted');
  assert.notEqual(outcome.carriedTo, null);
  assert.notEqual(outcome.carriedTo, 'rowan');
  const settings = loadSettings();
  assert.deepEqual(profileIds(settings), [outcome.carriedTo]);
  assert.equal(settings.activeWeightsId, outcome.carriedTo);
  assert.deepEqual(settings.weightsProfiles[outcome.carriedTo].player, PLAYER);
  assert.deepEqual(present(ownKeys('rowan')), []);
  assert.deepEqual(present(SHARED_KEYS), SHARED_KEYS);
});

test('with game progress saved, the last profile\'s picture goes onto the new profile with its player', async () => {
  aDevice('rowan');
  aBrowser();
  const stored = JSON.parse(device.get('fortknight.user-settings'));
  stored.weightsProfiles.rowan.picture = 'tong';
  device.set('fortknight.user-settings', JSON.stringify(stored));
  const outcome = await deleteProfileFromThisDevice('rowan', { keepGameProgress: true });
  const carried = loadSettings().weightsProfiles[outcome.carriedTo];
  assert.equal(carried.picture, 'tong');
  assert.deepEqual(carried.player, PLAYER);
});

test('a last profile with a picture and no player carries the picture', async () => {
  aDevice('rowan');
  aBrowser();
  const stored = JSON.parse(device.get('fortknight.user-settings'));
  delete stored.weightsProfiles.rowan.player;
  stored.weightsProfiles.rowan.picture = 'tong';
  device.set('fortknight.user-settings', JSON.stringify(stored));
  const outcome = await deleteProfileFromThisDevice('rowan', { keepGameProgress: true });
  assert.notEqual(outcome.carriedTo, null);
  assert.equal(loadSettings().weightsProfiles[outcome.carriedTo].picture, 'tong');
});

test('a last profile with no player carries nothing', async () => {
  aDevice('rowan');
  aBrowser();
  const stored = JSON.parse(device.get('fortknight.user-settings'));
  delete stored.weightsProfiles.rowan.player;
  device.set('fortknight.user-settings', JSON.stringify(stored));
  const outcome = await deleteProfileFromThisDevice('rowan', { keepGameProgress: true });
  assert.equal(outcome.carriedTo, null);
  assert.deepEqual(profileIds(loadSettings()), []);
});

for (const [what, lock] of [['a game page', GAME_PROGRESS_LOCK], ['an editor page', 'beinsiculous.playground:tong']]) {
  test(`with ${what} open, deleting everything deletes nothing`, async () => {
    aDevice('rowan');
    const deleted = aBrowser({ heldLocks: [lock] });
    const before = new Map(device);
    const outcome = await deleteProfileFromThisDevice('rowan', { keepGameProgress: false });
    assert.deepEqual(outcome, { status: 'busy' });
    assert.deepEqual(new Map(device), before);
    assert.deepEqual(deleted, []);
  });
}

test('an open game page does not stop a deletion that saves game progress', async () => {
  aDevice('rowan');
  aBrowser({ heldLocks: [GAME_PROGRESS_LOCK] });
  const outcome = await deleteProfileFromThisDevice('rowan', { keepGameProgress: true });
  assert.equal(outcome.status, 'deleted');
});

for (const [deletion, answer] of [['onblocked', 'blocked'], ['onerror', 'refused']]) {
  test(`editor projects the browser answers ${deletion} for are reported as ${answer}`, async () => {
    aDevice('rowan');
    aBrowser({ deletion });
    const outcome = await deleteProfileFromThisDevice('rowan', { keepGameProgress: false });
    assert.equal(outcome.editorProjects, answer);
  });
}

test('a profile another tab renamed is not deleted, and neither is anything else', async () => {
  aDevice('rowan-2', 'juniper');
  const deleted = aBrowser();
  const before = new Map(device);
  for (const keepGameProgress of [false, true]) {
    await assert.rejects(deleteProfileFromThisDevice('rowan', { keepGameProgress }), /no profile called rowan any more/);
  }
  assert.deepEqual(new Map(device), before);
  assert.deepEqual(deleted, []);
});

test('a last profile whose stored player is null is deleted with game progress saved', async () => {
  aDevice('rowan');
  aBrowser();
  const stored = JSON.parse(device.get('fortknight.user-settings'));
  stored.weightsProfiles.rowan.player = null;
  device.set('fortknight.user-settings', JSON.stringify(stored));
  const outcome = await deleteProfileFromThisDevice('rowan', { keepGameProgress: true });
  assert.deepEqual(outcome, { status: 'deleted', carriedTo: null, editorProjects: 'kept' });
});

test('a browser with no locks and no editor store deletes everything all the same', async () => {
  aDevice('rowan');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
  delete globalThis.indexedDB;
  const outcome = await deleteProfileFromThisDevice('rowan', { keepGameProgress: false });
  assert.deepEqual(outcome, { status: 'deleted', carriedTo: null, editorProjects: 'deleted' });
  assert.deepEqual([...device.keys()].filter((key) => key.startsWith('beinsiculous.')), []);
});

test('a browser that refuses the profiles\' write deletes nothing', async () => {
  aDevice('rowan');
  aBrowser();
  const before = new Map(device);
  const setItem = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = () => { throw new Error('quota'); };
  try {
    await assert.rejects(deleteProfileFromThisDevice('rowan', { keepGameProgress: false }), /quota/);
  } finally {
    globalThis.localStorage.setItem = setItem;
  }
  assert.deepEqual(new Map(device), before);
});
